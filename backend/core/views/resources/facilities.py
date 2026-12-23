from drf_spectacular.utils import extend_schema, extend_schema_view, OpenApiParameter
from django.db.models import Q
from django.utils.timezone import now
from rest_framework import serializers as sz, mixins, filters
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from core.views.accounts import Base
from core.models import Channel
from core.services.monitoring import Conflict, interrupt
from core.models import Greenhouse, Zone, Sensor, Threshold, LIMITS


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
            "greenhouse" in data
            and data["greenhouse"].organization_id != self.context["request"].org.id
        ):
            raise PermissionDenied()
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
        fields = ["low", "high", "updated_by", "updated_at", "custom"]
        read_only_fields = ["updated_by", "updated_at", "custom"]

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
    protocol = sz.CharField(
        source="channel.gateway.protocol", default="demo", read_only=True
    )
    emulated = sz.BooleanField(
        source="channel.gateway.emulated", default=False, read_only=True
    )
    x = sz.IntegerField(min_value=0, max_value=100, required=False)
    y = sz.IntegerField(min_value=0, max_value=100, required=False)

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
            "channel",
            "x",
            "y",
            "protocol",
            "emulated",
            "bound_at",
        ]
        read_only_fields = ["last_seen", "deleted_at", "deleted_by", "bound_at"]

    def validate(self, data):
        org = self.context["request"].org
        if data.get("zone") and data["zone"].greenhouse.organization_id != org.id:
            raise PermissionDenied()
        if data.get("channel"):
            ch = Channel.objects.select_for_update().get(id=data["channel"].id)
            if ch.gateway.organization_id != org.id:
                raise PermissionDenied()
            if ch.metric != data.get("metric", getattr(self.instance, "metric", None)):
                raise ValidationError({"channel": "Тип канала не совпадает"})
        if set(self.initial_data) - {
            "channel",
            "x",
            "y",
            "code",
            "name",
            "zone",
            "description",
            "metric",
            "enabled",
        }:
            if self.context["request"].actor_role != "admin":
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
        # Две точки одной шкалы в одном месте на карте неразличимы.
        if not self.instance or any(
            k in data and data[k] != getattr(self.instance, k)
            for k in ("zone", "x", "y")
        ):
            zone = data.get("zone") or self.instance.zone
            Zone.objects.select_for_update().get(pk=zone.pk)
            if (
                self.context["request"].query_params.get("place") == "auto"
                and not self.instance
                and not ("x" in data or "y" in data)
            ):
                from core.services.geometry import loc, inside
                from core.views.workspace import plan_for

                plan = plan_for(zone.greenhouse)
                poly = plan["zones"].get(str(zone.pk))
                if not poly:
                    raise ValidationError("Сначала нарисуйте зону в планировке")
                others = Sensor.objects.filter(
                    zone=zone, metric=data["metric"], deleted_at=None
                )
                used = {(s.x, s.y) for s in others}
                used_points = [loc(s, plan) for s in others]
                for x, y in [(50, 50)] + [
                    (x, y) for y in range(5, 100, 5) for x in range(5, 100, 5)
                ]:
                    pt = loc(Sensor(zone=zone, x=x, y=y), plan)
                    if (
                        (x, y) not in used
                        and pt not in used_points
                        and inside(poly, pt)
                    ):
                        data.update(x=x, y=y)
                        break
                else:
                    raise Conflict("Нет свободной точки в зоне")
            points = Sensor.objects.filter(
                zone=zone,
                deleted_at=None,
                metric=data.get("metric") or self.instance.metric,
                x=data.get("x", getattr(self.instance, "x", 50)),
                y=data.get("y", getattr(self.instance, "y", 50)),
            )
            if points.exclude(pk=getattr(self.instance, "pk", None)).exists():
                raise ValidationError(
                    {
                        "x": "В этой точке уже есть датчик такого типа. Укажите другие координаты."
                    }
                )
        return data

    def create(self, data):
        sensor = super().create(dict(data, bound_at=now()))
        from core.views.workspace import limits

        a, b = limits(sensor.zone, sensor.metric)
        Threshold.objects.create(sensor=sensor, low=a, high=b, custom=False)
        return sensor

    def update(self, s, data):
        if any(
            k in data and data[k] != getattr(s, k)
            for k in ("zone", "x", "y", "channel")
        ):
            s.bound_at = now()
            interrupt(s, "moved")
        elif s.enabled and data.get("enabled") is False:
            interrupt(s, "disabled")
        if not s.enabled and data.get("enabled"):
            s.bound_at = now()
        if any(k in data and data[k] != getattr(s, k) for k in ("zone", "x", "y")):
            if s.zone.greenhouse.layout:
                raise ValidationError("Используйте перенос на плане")
            s.point = None
        result = super().update(s, data)
        from core.views.workspace import inherit

        inherit(result)
        return result


def filtered(q, params, **mapping):
    for param, key in mapping.items():
        if v := params.get(param):
            try:
                q = q.filter(**{key: v})
            except (TypeError, ValueError, OverflowError):
                raise ValidationError({param: "Неверный фильтр"}) from None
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
        org = getattr(self.request, "org", None)
        q = (
            q.filter(greenhouse__organization=org)
            if q.model == Zone
            else q.filter(organization=org)
        )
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

    def perform_update(self, serializer):
        obj = serializer.save()
        if isinstance(obj, Zone):
            from core.views.workspace import inherit

            for s in Sensor.objects.filter(zone=obj, deleted_at=None).select_related(
                "threshold"
            ):
                inherit(s, self.request.user)

    def perform_create(self, serializer):
        if self.queryset.model == Zone:
            serializer.save()
        else:
            serializer.save(organization=self.request.org)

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
    queryset = Sensor.objects.select_related("threshold", "channel__gateway")
    serializer_class = SensorData
    write_role = "operator"
    admin_actions = ["threshold"]
    archive = "deleted_at"

    @action(detail=True, methods=["get", "patch"], serializer_class=Limits)
    def threshold(self, request, pk=None):
        sensor = self.get_object()
        t = sensor.threshold
        if request.method == "PATCH":
            form = Limits(t, data=request.data, partial=True)
            form.is_valid(raise_exception=True)
            form.save(updated_by=request.user, custom=True)
        return Response(Limits(t).data)
