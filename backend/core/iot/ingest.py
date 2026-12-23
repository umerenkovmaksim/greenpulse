from datetime import timedelta
import math
from asgiref.sync import sync_to_async
from django.db import transaction
from django.utils.timezone import now, is_aware
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError
from core.models import Channel, Sensor, SimulationRun
from core.services.monitoring import record, Conflict
from core.services.simulation import background, scenario


UNITS = {
    "contact": "",
    "temperature": "°C",
    "air": "%",
    "soil": "%",
    "light": "лк",
    "co2": "ppm",
}


def parse(payload, ch, at):
    if isinstance(payload, dict):
        if "at" in payload:
            at = parse_datetime(str(payload["at"]))
            if not at or not is_aware(at):
                raise ValueError()
        if "unit" in payload and payload["unit"] not in (
            UNITS[ch.metric],
            {"temperature": "C", "light": "lux"}.get(ch.metric, UNITS[ch.metric]),
        ):
            raise ValueError()
        if payload.get("metric", ch.metric) != ch.metric:
            raise ValueError()
        for part in ch.field.split("."):
            payload = payload[part]
    if ch.metric == "contact":
        v = float(payload) * ch.scale + ch.offset
        if v not in (0, 1):
            raise ValueError()
        return v, at
    if isinstance(payload, bool):
        raise ValueError()
    v = round(float(payload) * ch.scale + ch.offset, 5)
    from core.models import LIMITS

    lo, hi = LIMITS[ch.metric][-2:]
    if not math.isfinite(v) or not lo <= v <= hi:
        raise ValueError()
    return v, at


@transaction.atomic
def accept(ch, payload, received):
    # Повторно проверяем конфигурацию после сетевого обмена.
    current = (
        Channel.objects.select_for_update(of=("self",))
        .filter(
            pk=ch.id,
            updated_at=ch.updated_at,
            gateway__enabled=True,
            gateway__updated_at=ch.gateway.updated_at,
        )
        .first()
    )
    if not current:
        return False
    try:
        v, at = parse(payload, current, received)
    except (ValueError, TypeError, KeyError, OverflowError):
        Channel.objects.filter(pk=current.id).update(
            error="Проверьте поле, метку времени и шкалу"
        )
        return False
    if current.last_at and at <= current.last_at:
        return False
    if at > now() + timedelta(seconds=1) or at < now() - timedelta(
        seconds=current.timeout
    ):
        return False
    sensor = (
        Sensor.objects.select_for_update()
        .filter(
            channel=current,
            organization_id=ch.gateway.organization_id,
            enabled=True,
            deleted_at=None,
            metric=current.metric,
        )
        .first()
    )
    if sensor:
        if sensor.bound_at and min(received, at) < sensor.bound_at:
            return False
        if sensor.last_seen and at <= sensor.last_seen:
            return False
        if ch.gateway.emulated:
            run = SimulationRun.objects.filter(sensor=sensor).order_by("-id").first()
            if run and (
                at < run.started_at
                or (run.ended_at and at < run.ended_at)
                or (run.kind == "offline" and not run.ended_at)
            ):
                return False
        try:
            record(sensor.id, v, at, ch.gateway.protocol)
        except (Conflict, ValidationError):
            return False
    from core.views.workspace import channel_event

    channel_event(current, v, at)
    current.last_at = at
    current.last_value = v
    current.error = ""
    current.save(update_fields=["last_at", "last_value", "error"])
    return True


@sync_to_async
def fault(ch, msg):
    Channel.objects.filter(pk=ch.pk, updated_at=ch.updated_at).exclude(
        error=msg
    ).update(error=msg)


@sync_to_async
def snapshot():
    return list(
        Channel.objects.filter(gateway__enabled=True)
        .select_related("gateway")
        .order_by("id")
    )


@sync_to_async
def emit_values(at):
    sensors = Sensor.objects.filter(
        enabled=True,
        deleted_at=None,
        channel__gateway__enabled=True,
        channel__gateway__emulated=True,
    ).select_related("threshold", "zone__greenhouse")
    runs = {
        r.sensor_id: r
        for r in SimulationRun.objects.order_by("sensor_id", "-id").distinct(
            "sensor_id"
        )
    }
    from core.models import LIMITS

    result = {
        c.id: int(at.timestamp() // 45) % 2
        if c.metric == "contact"
        else sum(LIMITS[c.metric][:2]) / 2
        for c in Channel.objects.filter(gateway__emulated=True, sensor__isnull=True)
    }
    from core.views.workspace import ventilation

    breeze = ventilation()
    for s in sensors:
        s.breeze = breeze.get(s.id, 0)
        run = runs.get(s.id)
        value = background(s, at)
        if run and not run.ended_at:
            if run.kind == "offline":
                continue
            stage = (
                min(3, run.stage + 1)
                if s.last_seen and s.last_seen >= run.started_at
                else 0
            )
            if run.stage != stage:
                SimulationRun.objects.filter(pk=run.pk, ended_at=None).update(
                    stage=stage
                )
            value = scenario(s, run.kind, stage)
        elif run and run.ended_at and (not s.last_seen or run.ended_at > s.last_seen):
            t = s.threshold
            value = {
                "heat": max(t.low, t.high - 3),
                "dry": min(t.high, t.low + 11),
            }.get(run.kind, value)
        result[s.channel_id] = value
    return result
