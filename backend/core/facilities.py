from drf_spectacular.utils import extend_schema, extend_schema_view, OpenApiParameter
from django.db.models import Q
from django.utils.timezone import now
from rest_framework import serializers as sz, mixins, filters
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from .accounts import Base, role
from .monitoring import Conflict, interrupt
from .models import Greenhouse, Zone, Sensor, Threshold, LIMITS


class HouseData(sz.ModelSerializer):
    class Meta:
        model = Greenhouse
        fields = ["id", "name", "description", "archived_at"]
        read_only_fields = ["archived_at"]


class ZoneData(sz.ModelSerializer):
    class Meta:
        model = Zone
        fields = ["id", "greenhouse", "name", "crop", "position", "archived_at"]
        read_only_fields = ["archived_at"]

    def validate(self, data):
        if (
            self.instance
            and "greenhouse" in data
            and self.instance.greenhouse_id != data["greenhouse"].pk
        ):
            raise ValidationError("Нельзя перенести зону с историей")
        if (
            "greenhouse" in data
            and Greenhouse.objects.select_for_update()
            .get(pk=data["greenhouse"].pk)
            .archived_at
        ):
            raise Conflict("Теплица в архиве")
        if data.get("position", 1) < 1:
            raise ValidationError({"position": "Номер начинается с 1"})
        return data


class Limits(sz.ModelSerializer):
    class Meta:
        model = Threshold
        fields = ["low", "high", "updated_by", "updated_at"]
        read_only_fields = ["updated_by", "updated_at"]

    def validate(self, data):
        lo, hi = (
            data.get("low", self.instance.low),
            data.get("high", self.instance.high),
        )
        _, _, a, b = LIMITS[self.instance.sensor.metric]
        if not a <= lo < hi <= b:
            raise ValidationError(
                {"low": f"Проверьте границы. Нужно {a} ≤ минимум < максимум ≤ {b}"}
            )
        return data


class SensorData(sz.ModelSerializer):
    threshold = Limits(read_only=True)

    class Meta:
        model = Sensor
        fields = [
            "id",
            "code",
            "name",
            "zone",
            "description",
            "metric",
            "enabled",
            "last_seen",
            "deleted_at",
            "deleted_by",
            "threshold",
        ]
        read_only_fields = ["last_seen", "deleted_at", "deleted_by"]

    def validate(self, data):
        if set(self.initial_data) - {
            "code",
            "name",
            "zone",
            "description",
            "metric",
            "enabled",
        }:
            if role(self.context["request"].user) != "admin":
                raise PermissionDenied("Порог меняет администратор")
            raise ValidationError("Используйте отдельную форму порога")
        if (
            self.instance
            and data.get("metric", self.instance.metric) != self.instance.metric
        ):
            raise ValidationError("Для другой шкалы создайте новый датчик")
        if (
            "zone" in data
            and Zone.objects.select_for_update().get(pk=data["zone"].pk).archived_at
        ):
            raise Conflict("Зона в архиве")
        return data

    def create(self, data):
        sensor = super().create(data)
        a, b, *_ = LIMITS[sensor.metric]
        Threshold.objects.create(sensor=sensor, low=a, high=b)
        return sensor

    def update(self, s, data):
        if data.get("zone", s.zone) != s.zone:
            interrupt(s, "moved")
        elif s.enabled and data.get("enabled") is False:
            interrupt(s, "disabled")
        return super().update(s, data)


def filtered(q, params, **mapping):
    for param, key in mapping.items():
        if v := params.get(param):
            try:
                q = q.filter(**{key: v})
            except (TypeError, ValueError, OverflowError):
                raise ValidationError({param: "Неверный фильтр"})
    return q


class Resource(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    Base,
):
    archive = "archived_at"
    filter_backends = [filters.OrderingFilter]
    ordering_fields = ["id", "name"]
    ordering = ["id"]

    def get_queryset(self):
        q = super().get_queryset()
        if self.request.method not in ("HEAD", "GET", "OPTIONS"):
            q = q.select_for_update(of=("self",))
        if self.action != "list":
            return q
        p = self.request.query_params
        if p.get("archive") != "all":
            q = q.filter(**{self.archive + "__isnull": p.get("archive") != "only"})
        if q.model == Zone:
            q = filtered(q, p, greenhouse="greenhouse_id")
        if q.model == Sensor:
            q = filtered(
                q, p, zone="zone_id", greenhouse="zone__greenhouse_id", metric="metric"
            )
            if v := p.get("search"):
                q = q.filter(Q(name__icontains=v) | Q(code__icontains=v))
            state = p.get("status")
            if state in ["enabled", "disabled"]:
                q = q.filter(enabled=state == "enabled")
            if state in ["alert", "offline"]:
                condition = Q(alert__ended_at=None, alert__id__isnull=False)
                if state == "offline":
                    condition &= Q(alert__kind="offline")
                q = q.filter(condition).distinct()
        return q

    def get_object(self):
        obj = super().get_object()
        if self.request.method not in ("GET", "HEAD") and getattr(obj, self.archive):
            raise Conflict("Объект уже в архиве")
        return obj

    def perform_destroy(self, obj):
        deps = []
        if isinstance(obj, Greenhouse):
            deps = obj.zone_set.filter(archived_at=None).values_list("name", flat=True)
        elif isinstance(obj, Zone):
            deps = obj.sensor_set.filter(deleted_at=None).values_list("code", flat=True)
        else:
            interrupt(obj, "retired")
            obj.enabled = False
            obj.deleted_by = self.request.user
        if deps:
            raise Conflict("Сначала освободите объект. Остались " + ", ".join(deps))
        setattr(obj, self.archive, now())
        obj.save()


@extend_schema_view(
    list=extend_schema(parameters=[OpenApiParameter(k, str) for k in "archive".split()])
)
class Houses(Resource):
    queryset = Greenhouse.objects.all()
    serializer_class = HouseData


@extend_schema_view(
    list=extend_schema(
        parameters=[OpenApiParameter(k, str) for k in "archive greenhouse".split()]
    )
)
class Zones(Resource):
    queryset = Zone.objects.all()
    serializer_class = ZoneData


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter(k, str)
            for k in "archive greenhouse zone metric search status".split()
        ]
    )
)
class Sensors(Resource):
    queryset = Sensor.objects.select_related("threshold")
    serializer_class = SensorData
    operator = True
    archive = "deleted_at"

    @action(detail=True, methods=["get", "patch"], serializer_class=Limits)
    def threshold(self, request, pk=None):
        sensor = self.get_object()
        t = sensor.threshold
        if request.method == "PATCH":
            form = Limits(t, data=request.data, partial=True)
            form.is_valid(raise_exception=True)
            form.save(updated_by=request.user)
        return Response(Limits(t).data)
