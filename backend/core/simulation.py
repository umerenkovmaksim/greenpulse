from math import sin
from django.db import transaction
from django.utils.timezone import now
from .models import LIMITS, Sensor, SimulationRun
from .monitoring import record, check_signal, Conflict


def background(s, at):
    t = s.threshold
    x = at.timestamp()
    phase = s.zone_id * 1.17
    wave = (
        0.11 * sin(x / 210 + phase)
        + 0.055 * sin(x / 68 + phase)
        + 0.015 * sin(x / 21 + s.pk)
        + (s.x - 50) * 0.0004
        + (s.y - 50) * 0.0003
        + 0.09 * sin(x / 2300 + phase)
    )
    fraction = {
        "temperature": 0.52,
        "air": 0.56,
        "soil": 0.49,
        "light": 0.49,
        "co2": 0.33,
    }[s.metric] + wave * (0.65 if s.metric == "temperature" else 1)
    return max(
        t.low,
        min(
            t.high,
            round(
                t.low + (t.high - t.low) * fraction,
                2 if s.metric in ["temperature", "air", "soil"] else 0,
            ),
        ),
    )


def scenario(s, kind, stage):
    low, high = s.threshold.low, s.threshold.high
    if kind == "draft":
        return max(low, background(s, now()) - [0, 1.6, 3.2, 4.5][min(stage, 3)])
    if kind == "heat":
        return [max(low, high - 6), high, min(100, high + 2), min(100, high + 4)][
            min(stage, 3)
        ]
    if kind == "dry":
        return [
            min(high, low + 19),
            min(high, low + 3),
            max(0, low - 7),
            max(0, low - 12),
        ][min(stage, 3)]
    return None


@transaction.atomic
def start(sid, kind, user):
    from django.shortcuts import get_object_or_404
    from rest_framework.exceptions import ValidationError

    s = get_object_or_404(Sensor.objects.select_for_update(), pk=sid)
    if (
        not s.enabled
        or s.deleted_at
        or SimulationRun.objects.filter(sensor=s, ended_at=None).exists()
    ):
        raise Conflict("Датчик недоступен или сценарий уже запущен")
    if (
        kind != "offline"
        and {"heat": "temperature", "dry": "soil", "draft": "temperature"}.get(kind)
        != s.metric
    ):
        raise ValidationError("Выберите совместимый датчик")
    if (kind == "heat" and s.threshold.high >= LIMITS[s.metric][3]) or (
        kind == "dry" and s.threshold.low <= 0
    ):
        raise Conflict("Порог совпадает с краем шкалы")
    at = now()
    if s.channel_id and not s.channel.gateway.emulated:
        raise Conflict("Сценарии разрешены только для демонстрационных устройств")
    if s.channel_id and not s.channel.gateway.enabled:
        raise Conflict("Шлюз отключён")
    if not s.channel_id and kind != "offline":
        record(s.pk, scenario(s, kind, 0), at, kind)
    elif not s.channel_id and not s.last_seen:
        record(s.pk, background(s, at), at)
    return SimulationRun.objects.create(
        sensor=s, kind=kind, stage=0, started_at=at, created_by=user
    )


@transaction.atomic
def stop(pk):
    from django.shortcuts import get_object_or_404

    s = Sensor.objects.select_for_update().get(
        pk=get_object_or_404(SimulationRun, pk=pk).sensor_id
    )
    run = SimulationRun.objects.get(pk=pk)
    if run.ended_at:
        raise Conflict("Сценарий уже завершён")
    run.ended_at = now()
    run.save()
    t = s.threshold
    value = {"heat": max(t.low, t.high - 3), "dry": min(t.high, t.low + 11)}.get(
        run.kind, background(s, run.ended_at)
    )
    if not s.channel_id:
        record(s.pk, value, run.ended_at, "restore")
    return run


@transaction.atomic
def tick(pk):
    s = (
        Sensor.objects.select_for_update()
        .filter(pk=pk, enabled=True, deleted_at=None)
        .first()
    )
    if not s:
        return
    at = now()
    if s.channel_id:
        check_signal(s, at)
        return
    run = SimulationRun.objects.filter(sensor=s, ended_at=None).first()
    if not run:
        record(pk, background(s, at), at)
        return
    run.stage = min(3, run.stage + 1)
    run.save(update_fields=["stage"])
    if run.kind == "offline":
        check_signal(s, at)
    else:
        record(pk, scenario(s, run.kind, run.stage), at, run.kind)
