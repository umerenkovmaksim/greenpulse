from drf_spectacular.utils import extend_schema, extend_schema_view, OpenApiParameter
from core.views.climate.contracts import History, overview, params
from datetime import timedelta
from django.utils.timezone import now
from django.db import transaction, connection
from django.db.models import OuterRef, Q
from django.contrib.postgres.expressions import ArraySubquery
from rest_framework import serializers as sz, mixins, filters
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError
from core.views.accounts import Base
from core.models import Alert, Sensor, Zone, Reading, SimulationRun
from core.views.resources.facilities import filtered, ZoneData, SensorData
from core.services.monitoring import acknowledge
from core.services.simulation import start, stop


class EventData(sz.ModelSerializer):
    author = sz.CharField(source="acknowledged_by.username", default=None)
    code = sz.CharField(source="sensor.code")
    metric = sz.CharField(source="sensor.metric")
    zone_name = sz.CharField(source="zone.name")
    crop = sz.CharField(source="zone.crop")
    house = sz.CharField(source="zone.greenhouse.name")

    class Meta:
        model = Alert
        fields = "__all__"


def events():
    return Alert.objects.select_related("sensor", "zone__greenhouse", "acknowledged_by")


def period(p):
    end = sz.DateTimeField().run_validation(p["to"]) if p.get("to") else now()
    begin = (
        sz.DateTimeField().run_validation(p["from"])
        if p.get("from")
        else end - timedelta(hours=1)
    )
    if begin > end:
        raise ValidationError("Неверный период")
    return begin, end


@extend_schema_view(
    list=extend_schema(
        parameters=params("zone sensor greenhouse kind status hours from to")
    ),
    acknowledge=extend_schema(request=None, responses=EventData),
)
class Alerts(mixins.ListModelMixin, mixins.RetrieveModelMixin, Base):
    queryset = events()
    serializer_class = EventData
    write_role = "operator"
    filter_backends = [filters.OrderingFilter]
    ordering_fields = ["started_at", "ended_at", "id"]

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        return Response(EventData(acknowledge(self.get_object().pk, request.user)).data)

    def get_queryset(self):
        q = events().filter(sensor__organization=getattr(self.request, "org", None))
        if self.action != "list":
            return q
        p = self.request.query_params
        q = filtered(
            q,
            p,
            zone="zone_id",
            sensor="sensor_id",
            greenhouse="zone__greenhouse_id",
            kind="kind",
        )
        state = p.get("status")
        if state == "closed":
            q = q.exclude(ended_at=None)
        if state in ["open", "new", "accepted"]:
            q = q.filter(ended_at=None)
        if state in ["new", "accepted"]:
            q = q.filter(acknowledged_at__isnull=state == "new")
        if p.get("hours") in ("1", "6", "24"):
            a = now() - timedelta(hours=int(p["hours"]))
            q = q.filter(Q(ended_at=None) | Q(ended_at__gte=a))
        if p.get("from") or p.get("to"):
            a, b = period(p)
            q = q.filter(started_at__lte=b).filter(
                Q(ended_at=None) | Q(ended_at__gte=a)
            )
        return q


class RunData(sz.ModelSerializer):
    code = sz.CharField(source="sensor.code", read_only=True)
    author = sz.CharField(source="created_by.username", read_only=True)

    class Meta:
        model = SimulationRun
        fields = "__all__"
        read_only_fields = ["stage", "started_at", "ended_at", "created_by"]
        validators = []


@extend_schema_view(
    list=extend_schema(parameters=params("active")),
    stop=extend_schema(request=None, responses=RunData),
)
class Runs(mixins.ListModelMixin, Base):
    queryset = SimulationRun.objects.select_related("sensor", "created_by").order_by(
        "-id"
    )
    serializer_class = RunData
    read_role = "admin"
    write_role = "admin"

    def get_queryset(self):
        q = (
            super()
            .get_queryset()
            .filter(sensor__organization=getattr(self.request, "org", None))
        )
        return q.filter(ended_at=None) if self.request.query_params.get("active") else q

    def create(self, request):
        form = RunData(data=request.data)
        form.fields["sensor"].queryset = Sensor.objects.filter(organization=request.org)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        return Response(
            RunData(start(data["sensor"].pk, data["kind"], request.user)).data,
            status=201,
        )

    @action(detail=True, methods=["post"])
    def stop(self, request, pk=None):
        return Response(RunData(stop(self.get_object().pk)).data)


class Overview(APIView):
    serializer_class = SensorData

    @extend_schema(parameters=params("greenhouse zone"), responses=overview(EventData))
    @transaction.atomic
    def get(self, request):
        with connection.cursor() as c:
            c.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        p = request.query_params
        zones = filtered(
            Zone.objects.filter(
                archived_at=None, greenhouse__organization=request.org
            ).order_by("position"),
            p,
            greenhouse="greenhouse_id",
        )
        sensors = filtered(
            Sensor.objects.select_related("threshold", "channel__gateway")
            .filter(deleted_at=None, zone__in=zones)
            .order_by("pk"),
            p,
            zone="zone_id",
        )
        from django.db.models.functions import Coalesce
        from django.db.models import Value
        from datetime import datetime, timezone

        latest = Reading.objects.filter(
            sensor_id=OuterRef("id"),
            at__gte=Coalesce(
                OuterRef("bound_at"), Value(datetime(1970, 1, 1, tzinfo=timezone.utc))
            ),
        ).order_by("-at")
        sensors = sensors.annotate(
            trend=ArraySubquery(latest.values("value")[:24]),
            source=latest.values("source")[:1],
        )
        active = list(events().filter(ended_at=None, sensor__organization=request.org))
        scoped = [a for a in active if a.zone_id in {z.id for z in zones}]
        return Response(
            dict(
                time=now(),
                updated=max(
                    (s.last_seen for s in sensors if s.last_seen), default=None
                ),
                zones=[
                    {
                        **ZoneData(z).data,
                        "count": sum(e.zone_id == z.id for e in scoped),
                    }
                    for z in zones
                ],
                sensors=[
                    {
                        **SensorData(s).data,
                        "trend": s.trend[::-1] if s.last_seen else [],
                        "source": s.source,
                    }
                    for s in sensors
                ],
                alerts=EventData(scoped, many=True).data,
                global_alerts=EventData(active, many=True).data,
            )
        )


class Point(sz.ModelSerializer):
    class Meta:
        model = Reading
        fields = "__all__"


class Readings(APIView):
    serializer_class = History

    @extend_schema(
        parameters=[
            OpenApiParameter("sensor", int, required=True),
            *params("zone from to after raw"),
        ]
    )
    def get(self, request):
        p = request.query_params
        a, b = period(p)
        if not p.get("sensor") or b - a > timedelta(days=7):
            raise ValidationError("Выберите датчик и период до 7 дней")
        q = filtered(
            Reading.objects.filter(at__range=(a, b), sensor__organization=request.org),
            p,
            sensor="sensor_id",
            zone="zone_id",
            after="id__gt",
        ).order_by("at", "id")
        rows = list(
            q.values(
                "at",
                "id",
                "zone_id",
                "low",
                "high",
                "value",
                "source",
                "x",
                "y",
                "placement",
            )
        )
        values = [r["value"] for r in rows]
        incidents = filtered(
            Alert.objects.filter(
                started_at__lte=b, sensor__organization=request.org
            ).filter(Q(ended_at=None) | Q(ended_at__gte=a)),
            p,
            sensor="sensor_id",
            zone="zone_id",
        )
        bucket = (
            0
            if p.get("raw") or p.get("after") or b - a <= timedelta(hours=1)
            else (b - a).total_seconds() / 360
        )
        groups = []
        prev = None
        for row in rows:
            at = row["at"]
            gap = prev and (
                (at - prev["at"]).total_seconds()
                > (90 if prev["source"] == "seed" else 14)
                or (
                    row["placement"] != prev["placement"]
                    and row["placement"]
                    and row["placement"] > prev["at"]
                )
                or any(row[k] != prev[k] for k in ("x", "y"))
            )
            if gap:
                groups.append({"at": prev["at"] + (at - prev["at"]) / 2, "value": None})
            if (
                not prev
                or gap
                or not bucket
                or (at - groups[-1]["at"]).total_seconds() >= bucket
                or (prev["low"], prev["high"]) != (row["low"], row["high"])
            ):
                groups.append(dict(row, min=row["value"], max=row["value"], n=1))
            else:
                g = groups[-1]
                g["min"] = min(g["min"], row["value"])
                g["max"] = max(g["max"], row["value"])
                g["value"] = (g["value"] * g["n"] + row["value"]) / (g["n"] + 1)
                g["n"] += 1
                g["id"] = row["id"]
            prev = row
        if (
            prev
            and incidents.filter(kind="offline", started_at__gt=prev["at"]).exists()
        ):
            groups.append({"at": b, "value": None})
        return Response(
            dict(
                results=groups,
                count=len(rows),
                min=min(values, default=None),
                max=max(values, default=None),
                avg=sum(values) / len(values) if values else None,
                episodes=incidents.count(),
            )
        )
