"""Настройка подключений. Приёмники раскрывают ключ только на время обмена."""

import base64
import hashlib
import math
import os
import re
from urllib.parse import urlsplit
from cryptography.fernet import Fernet
from django.conf import settings
from django.utils.timezone import now
from rest_framework import serializers as sz, mixins
from rest_framework.exceptions import ValidationError
from rest_framework.decorators import action
from rest_framework.response import Response
from .accounts import Base
from .models import Gateway, Channel
from .monitoring import Conflict

MQTT = {"mqtt", "ble", "zigbee"}
PUSH = {"webhook", "lora"}
SCHEMES = {
    "mqtt": ["mqtt", "mqtts"],
    "ble": ["mqtt", "mqtts"],
    "zigbee": ["mqtt", "mqtts"],
    "http": ["https", "http"],
    "tcp": ["tcp"],
    "opc": ["opc.tcp"],
    "coap": ["coap"],
}


def cipher():
    return Fernet(
        base64.urlsafe_b64encode(
            hashlib.sha256(
                ("greenpulse/gateway/" + settings.SECRET_KEY).encode()
            ).digest()
        )
    )


def protect(value):
    return cipher().encrypt(value.encode()).decode()


def secret(g):
    return cipher().decrypt(g.credential.encode()).decode() if g.credential else ""


class GatewayData(sz.ModelSerializer):
    password = sz.CharField(
        write_only=True, required=False, max_length=512, trim_whitespace=False
    )
    endpoint = sz.CharField(required=False, allow_blank=True, max_length=300)
    secured = sz.SerializerMethodField()

    class Meta:
        model = Gateway
        fields = [
            "id",
            "name",
            "protocol",
            "endpoint",
            "username",
            "password",
            "secured",
            "enabled",
            "emulated",
        ]
        read_only_fields = ["emulated"]

    def get_secured(self, obj) -> bool:
        return bool(obj.credential)

    def validate(self, data):
        old = self.instance
        if old and old.emulated:
            if set(self.initial_data) - {"enabled", "name"}:
                raise ValidationError("Адрес встроенного эмулятора фиксирован")
            return data
        proto = data.get("protocol", getattr(old, "protocol", None))
        if old and proto != old.protocol:
            raise ValidationError("Создайте подключение с другим протоколом")
        url = data.get("endpoint", getattr(old, "endpoint", ""))
        if proto in PUSH:
            data["endpoint"] = "/ingest/"
            if not old and len(data.get("password", "")) < 16:
                raise ValidationError(
                    {"password": "Укажите токен длиной не менее 16 символов"}
                )
        elif proto == "rtu":
            if url not in os.getenv("GREENPULSE_SERIAL", "").split(
                ","
            ) or not url.startswith("/dev/"):
                raise ValidationError(
                    {
                        "endpoint": "Порт должен быть разрешён в GREENPULSE_SERIAL и доступен контейнеру"
                    }
                )
        else:
            try:
                parts = urlsplit(url)
                if (
                    parts.username is not None
                    or not parts.hostname
                    or parts.scheme not in SCHEMES[proto]
                    or parts.query
                    or parts.fragment
                    or parts.port == 0
                ):
                    raise ValueError()
                allowed = os.getenv("GREENPULSE_HOSTS", "").lower().split(",")
                if parts.hostname not in allowed:
                    raise ValidationError(
                        {
                            "endpoint": "Добавьте адрес оборудования в GREENPULSE_HOSTS на сервере"
                        }
                    )
            except ValueError:
                raise ValidationError({"endpoint": "Проверьте протокол, адрес и порт"})
        if "password" in data:
            data["credential"] = protect(data.pop("password"))
        return data


class ChannelData(sz.ModelSerializer):
    protocol = sz.CharField(source="gateway.protocol", read_only=True)
    gateway_name = sz.CharField(source="gateway.name", read_only=True)
    emulated = sz.BooleanField(source="gateway.emulated", read_only=True)
    connected = sz.BooleanField(source="gateway.enabled", read_only=True)
    sensor = sz.SerializerMethodField()

    class Meta:
        model = Channel
        fields = [
            "id",
            "name",
            "gateway",
            "metric",
            "address",
            "field",
            "timeout",
            "scale",
            "offset",
            "last_at",
            "last_value",
            "error",
            "sensor",
            "protocol",
            "gateway_name",
            "emulated",
            "connected",
        ]
        read_only_fields = ["last_at", "last_value", "error"]
        validators = []

    def get_sensor(self, obj) -> int | None:
        return next((s.pk for s in obj.sensor_set.all() if not s.deleted_at), None)

    def get_fields(self):
        fields = super().get_fields()
        org = getattr(self.context.get("request"), "org", None)
        fields["gateway"].queryset = Gateway.objects.filter(organization=org)
        return fields

    def validate(self, data):
        old = self.instance
        g = data.get("gateway", getattr(old, "gateway", None))
        if old and old.gateway_id != g.pk:
            raise ValidationError("Нельзя менять шлюз канала")
        if old and old.metric != data.get("metric", old.metric):
            raise ValidationError("Тип измерения нельзя изменить")
        if g.emulated:
            raise ValidationError(
                "Для встроенного шлюза используйте подготовленные каналы"
            )
        addr = data.get("address", getattr(old, "address", ""))
        if g.protocol in MQTT and any(c in addr for c in "#+"):
            raise ValidationError("Укажите конкретный топик")
        if g.protocol in ("http", "coap") and not re.fullmatch(
            r"[/a-zA-Z0-9._-]+", addr
        ):
            raise ValidationError("Укажите путь к ресурсу")
        if g.protocol in ("tcp", "rtu"):
            if not re.fullmatch(r"\d{1,3}:\d{1,5}:(u16|i16|f32|i32)", addr):
                raise ValidationError("Формат адреса — 1:0:f32")
            unit, reg, _ = addr.split(":")
            if not 1 <= int(unit) <= 247 or int(reg) > 65534:
                raise ValidationError("Недопустимый регистр или номер устройства")
        if not 10 <= data.get("timeout", 20) <= 86400:
            raise ValidationError("Тайм-аут от 10 до 86400 секунд")
        if not data.get("scale", 1) or not all(
            math.isfinite(data.get(k, 1)) for k in ("scale", "offset")
        ):
            raise ValidationError("Проверьте масштаб и смещение")
        return data


class Connections(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    Base,
):
    def get_queryset(self):
        org = getattr(self.request, "org", None)
        if self.queryset.model == Gateway:
            return self.queryset.filter(organization=org)
        return self.queryset.filter(gateway__organization=org)

    def perform_create(self, serializer):
        if self.queryset.model == Gateway:
            serializer.save(organization=self.request.org)
        else:
            serializer.save()

    def perform_destroy(self, obj):
        if isinstance(obj, Gateway):
            if obj.emulated or obj.channel_set.exists():
                raise Conflict("У шлюза остались каналы или он встроенный")
        else:
            if obj.gateway.emulated or obj.sensor_set.exists():
                raise Conflict("Канал встроенный или привязан к датчику")
        obj.delete()


class Gateways(Connections):
    admin_only = True
    queryset = Gateway.objects.order_by("pk")
    serializer_class = GatewayData


class Channels(Connections):
    queryset = (
        Channel.objects.select_related("gateway")
        .prefetch_related("sensor_set")
        .order_by("pk")
    )
    serializer_class = ChannelData

    def perform_update(self, serializer):
        if serializer.instance.sensor_set.filter(deleted_at=None).exists():
            raise Conflict("Сначала отвяжите канал от датчика")
        serializer.save(last_at=None, last_value=None, error="")

    @action(detail=True, methods=["get"])
    def check(self, request, pk=None):
        c = self.get_object()
        ok = (
            c.gateway.enabled
            and not c.error
            and c.last_at
            and (now() - c.last_at).total_seconds() < c.timeout
        )
        return Response(
            dict(
                ok=bool(ok),
                at=c.last_at,
                value=c.last_value,
                error=c.error or ("" if ok else "Нет свежего измерения"),
            )
        )
