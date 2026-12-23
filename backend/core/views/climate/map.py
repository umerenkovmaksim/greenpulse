"""Динамика считается по времени одного размещения, без переноса через пропуски."""

from collections import defaultdict
from datetime import timedelta
from statistics import median
from django.utils.timezone import now
from django.db.models import OuterRef
from django.contrib.postgres.expressions import ArraySubquery
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import serializers as sz
from rest_framework.exceptions import ValidationError
from drf_spectacular.utils import extend_schema, OpenApiParameter
from core.models import Sensor, Reading, Alert, LIMITS
from core.services.geometry import route

# Минимум абсолютного изменения за минуту и отличия от соседей. Параметры учебной модели.
SENSITIVITY = {
    "temperature": (2, 1.5),
    "air": (7, 5),
    "soil": (7, 5),
    "light": (9000, 7000),
    "co2": (190, 145),
}


def warning(point, group, metric, distance=None):
    changes = point["changes"]
    if not changes or abs(changes[-1]) < SENSITIVITY[metric][0]:
        return
    if distance:
        from math import isfinite

        candidates = [
            (distance(n), n) for n in group if n is not point and n["changes"]
        ]
        neighbors = [
            n for d, n in sorted(candidates, key=lambda x: x[0]) if isfinite(d)
        ][:3]
    else:
        neighbors = sorted(
            (n for n in group if n is not point and n["changes"]),
            key=lambda n: (point["x"] - n["x"]) ** 2 + (point["y"] - n["y"]) ** 2,
        )[:3]
    if len(neighbors) < 2:
        return
    minimum, diff = SENSITIVITY[metric]
    for i, delta in enumerate(changes):
        nearby = median(n["changes"][i] for n in neighbors)
        if (
            abs(delta) < minimum
            or abs(delta - nearby) < diff
            or delta * changes[-1] <= 0
        ):
            return
    return {
        "delta": round(changes[-1], 2),
        "nearby": round(nearby, 2),
        "neighbors": len(neighbors),
    }


def sample_delta(samples, state, timeout, seconds, i=0):
    if state != "online" or len(samples) <= i:
        return
    end, current = samples[i]
    target = end - timedelta(seconds=seconds)
    prev = end
    for t, value in samples[i:]:
        if (prev - t).total_seconds() >= timeout:
            return
        if t <= target + timedelta(seconds=2):
            return (
                round(current - value, 2)
                if abs((t - target).total_seconds()) <= min(timeout, 10)
                else None
            )
        prev = t


def neighbor_distance(plan, positions, doors, point):
    def distance(n):
        if n["zone"] != point["zone"] and not doors:
            return float("inf")
        a, b = positions[point["id"]], positions[n["id"]]
        if not a or not b:
            return float("inf")
        return route(plan, a, b, doors)

    return distance


def map_data(org, house, metric, interval):
    at = now()
    since = at - timedelta(minutes=interval)
    q = (
        Sensor.objects.filter(
            organization=org,
            zone__greenhouse_id=house,
            metric=metric,
            deleted_at=None,
            enabled=True,
        )
        .select_related("channel", "threshold")
        .order_by("id")
    )
    points = Reading.objects.filter(sensor_id=OuterRef("pk")).order_by("-at")
    # Индекс sensor_id, at позволяет брать только видимый диапазон.
    readings = points.filter(at__gte=since - timedelta(seconds=100))
    q = q.annotate(
        latest=points.values("value")[:1],
        times=ArraySubquery(readings.values("at")),
        values=ArraySubquery(readings.values("value")),
    )
    outages = set(
        Alert.objects.filter(
            sensor__in=q.values("pk"), kind="offline", ended_at__gte=since
        ).values_list("sensor_id", flat=True)
    )
    from core.models import Greenhouse
    from core.views.workspace import plan_for, states
    from core.services.geometry import loc

    h = Greenhouse.objects.filter(organization=org, pk=house).first()
    if not h:
        return []
    plan = plan_for(h)
    status = states(h)
    changed = set(
        h.logentry_set.filter(
            kind="opening", at__gte=since - timedelta(seconds=15)
        ).values_list("data__key", flat=True)
    )
    doors = [
        o
        for o in plan["openings"]
        if o["kind"] == "door"
        and metric in ("temperature", "air", "co2")
        and status.get(o["id"], {}).get("value")
        and o["id"] not in changed
    ]
    positions = {}
    groups = defaultdict(list)
    for s in q:
        positions[s.id] = loc(s, plan)
        timeout = s.channel.timeout if s.channel_id else 15
        state = "online"
        if not s.last_seen or s.latest is None:
            state = "waiting"
        if (s.last_seen or s.bound_at) and (
            at - (s.last_seen or s.bound_at)
        ).total_seconds() >= timeout:
            state = "offline"
        start = max(filter(None, [s.bound_at, s.threshold.updated_at]), default=since)
        samples = [
            (t, v) for t, v in zip(s.times, s.values, strict=True) if t >= start
        ]
        changes = [sample_delta(samples, state, timeout, 60, i) for i in [2, 1, 0]]
        groups[s.zone_id].append(
            dict(
                id=s.id,
                zone=s.zone_id,
                x=s.x,
                y=s.y,
                code=s.code,
                at=s.last_seen,
                state=state,
                value=s.latest if state == "online" else None,
                delta=sample_delta(samples, state, timeout, interval * 60)
                if s.id not in outages
                else None,
                changes=changes if None not in changes else None,
            )
        )
    result = []
    for group in [sum(groups.values(), [])]:
        for point in group:
            point["warning"] = warning(
                point,
                group,
                metric,
                neighbor_distance(plan, positions, doors, point),
            )
            result.append({k: v for k, v in point.items() if k != "changes"})
    return result


class MapPoint(sz.Serializer):
    id = sz.IntegerField()
    zone = sz.IntegerField()
    x = sz.IntegerField()
    y = sz.IntegerField()
    code = sz.CharField()
    at = sz.DateTimeField(allow_null=True)
    state = sz.CharField()
    value = sz.FloatField(allow_null=True)
    delta = sz.FloatField(allow_null=True)
    warning = sz.DictField(allow_null=True)


class Map(APIView):
    serializer_class = MapPoint

    @extend_schema(
        parameters=[
            OpenApiParameter("greenhouse", int, required=True),
            OpenApiParameter("metric", str, required=True, enum=list(LIMITS)),
            OpenApiParameter("minutes", int, enum=[1, 5, 15, 60]),
        ],
        responses=MapPoint(many=True),
    )
    def get(self, request):
        p = request.query_params
        if (
            p.get("metric") not in LIMITS
            or p.get("minutes", "1") not in ("1", "5", "15", "60")
            or not p.get("greenhouse", "").isdecimal()
        ):
            raise ValidationError("Проверьте параметры карты")
        return Response(
            map_data(
                request.org,
                int(p["greenhouse"]),
                p["metric"],
                int(p.get("minutes", "1")),
            )
        )
