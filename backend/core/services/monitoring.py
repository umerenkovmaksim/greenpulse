from math import isfinite
from datetime import timedelta
from django.db import transaction
from django.utils.timezone import now
from rest_framework.exceptions import APIException, ValidationError
from core.models import Sensor, Alert, Reading, SimulationRun, LIMITS


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"
    default_detail = "Состояние уже изменилось. Обновите данные."


def interrupt(sensor, reason):
    at = now()
    SimulationRun.objects.filter(sensor=sensor, ended_at=None).update(ended_at=at)
    Alert.objects.filter(sensor=sensor, ended_at=None).update(
        ended_at=at, reason=reason
    )
    sensor.last_seen = None


def check_signal(sensor, at):
    start = sensor.last_seen or sensor.bound_at
    timeout = timedelta(seconds=sensor.channel.timeout if sensor.channel_id else 15)
    if start and at - start >= timeout:
        Alert.objects.get_or_create(
            sensor=sensor,
            ended_at=None,
            kind="offline",
            defaults=dict(
                zone_id=sensor.zone_id,
                started_at=start + timeout,
            ),
        )


@transaction.atomic
def record(sensor_id, value, at, source="auto"):
    s = Sensor.objects.select_for_update().get(pk=sensor_id)
    if not s.enabled or s.deleted_at:
        raise Conflict("Датчик недоступен")
    _, _, minimum, maximum = LIMITS[s.metric]
    if not isfinite(value) or not minimum <= value <= maximum:
        raise ValidationError({"value": "За пределами шкалы датчика"})
    if s.bound_at and at < s.bound_at:
        return
    if s.last_seen and at <= s.last_seen:
        return
    if not s.last_seen and Reading.objects.filter(sensor=s, at__gte=at).exists():
        return
    t = s.threshold
    Reading.objects.create(
        sensor=s,
        zone_id=s.zone_id,
        at=at,
        value=value,
        source=source,
        x=s.x,
        placement=s.bound_at,
        y=s.y,
        low=t.low,
        high=t.high,
    )
    s.last_seen = at
    s.save(update_fields=["last_seen"])
    kind = "high" if value > t.high else "low" if value < t.low else None
    opened = Alert.objects.filter(sensor=s, ended_at=None)
    opened.filter(kind="offline").update(ended_at=at, reason="connected")
    if not kind:
        opened.update(ended_at=at, reason="normal")
        return
    opened.exclude(kind=kind).update(ended_at=at, reason="opposite")
    event, created = opened.get_or_create(
        sensor=s,
        kind=kind,
        ended_at=None,
        defaults=dict(
            zone_id=s.zone_id,
            started_at=at,
            limit=t.high if kind == "high" else t.low,
            extreme=value,
        ),
    )
    if not created:
        event.extreme = (max if kind == "high" else min)(event.extreme, value)
        event.save(update_fields=["extreme"])


@transaction.atomic
def acknowledge(pk, user):
    from django.shortcuts import get_object_or_404

    event = get_object_or_404(Alert.objects.select_for_update(), pk=pk)
    if event.ended_at:
        raise Conflict("Тревога уже завершена")
    if not event.acknowledged_at:
        event.acknowledged_by = user
        event.acknowledged_at = now()
        event.save()
    return event
