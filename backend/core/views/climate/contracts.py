"""Документация составных ответов и параметров фильтрации."""

from drf_spectacular.utils import OpenApiParameter as Param, inline_serializer
from rest_framework import serializers as sz
from core.views.resources.facilities import ZoneData, SensorData


def params(names):
    return [Param(k, str) for k in names.split()]


class ZoneStatus(ZoneData):
    count = sz.IntegerField()

    class Meta(ZoneData.Meta):
        fields = ZoneData.Meta.fields + ["count"]


class CurrentSensor(SensorData):
    trend = sz.ListField(child=sz.FloatField())
    source = sz.CharField(allow_null=True)

    class Meta(SensorData.Meta):
        fields = SensorData.Meta.fields + ["trend", "source"]


def overview(events):
    return inline_serializer(
        name="Overview",
        fields=dict(
            time=sz.DateTimeField(),
            updated=sz.DateTimeField(allow_null=True),
            zones=ZoneStatus(many=True),
            sensors=CurrentSensor(many=True),
            alerts=events(many=True),
            global_alerts=events(many=True),
        ),
    )


def organization_header(result, **kwargs):
    for path, operations in result["paths"].items():
        if not path.endswith(("/csrf/", "/login/", "/logout/")):
            for op in operations.values():
                op.setdefault("parameters", []).extend(
                    [
                        dict(
                            name="X-Organization",
                            required=False,
                            description="ID доступной организации. По умолчанию первая доступная.",
                            schema={"type": "integer"},
                            **{"in": "header"},
                        )
                    ]
                )
    return result


class Sample(sz.Serializer):
    x = sz.IntegerField(allow_null=True, required=False)
    y = sz.IntegerField(allow_null=True, required=False)
    at = sz.DateTimeField()
    value = sz.FloatField(allow_null=True)
    min = sz.FloatField(required=False)
    max = sz.FloatField(required=False)
    n = sz.IntegerField(required=False)
    id = sz.IntegerField(required=False)
    zone_id = sz.IntegerField(required=False)
    low = sz.FloatField(required=False)
    high = sz.FloatField(required=False)
    source = sz.CharField(required=False)


class History(sz.Serializer):
    count = sz.IntegerField()
    min = sz.FloatField(allow_null=True)
    avg = sz.FloatField(allow_null=True)
    max = sz.FloatField(allow_null=True)
    episodes = sz.IntegerField()
    results = Sample(many=True)
