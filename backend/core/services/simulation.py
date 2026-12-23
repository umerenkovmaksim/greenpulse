from math import exp, sin
from django.db import transaction
from django.utils.timezone import now
from core.models import LIMITS, Sensor, SimulationRun
from core.services.monitoring import record, check_signal, Conflict


def climate_fraction(s, seconds, plan=None):
    """Непрерывное синтетическое поле. Координаты привязаны к текущему опубликованному плану."""
    from core.services.geometry import loc, edges

    x, y = s.x / 100, s.y / 100
    poly = plan and plan["zones"].get(str(s.zone_id))
    if poly:
        px, py = loc(s, plan)
        xx, yy = zip(*poly, strict=True)
        x = (px - min(xx)) / max(1, max(xx) - min(xx))
        y = (py - min(yy)) / max(1, max(yy) - min(yy))

        # Расстояние до настоящих стен, в том числе на непрямоугольных участках.
        def distance(a, b):
            dx, dy = b[0] - a[0], b[1] - a[1]
            u = max(
                0,
                min(
                    1,
                    ((px - a[0]) * dx + (py - a[1]) * dy)
                    / max(dx * dx + dy * dy, 1e-8),
                ),
            )
            return ((px - a[0] - u * dx) ** 2 + (py - a[1] - u * dy) ** 2) ** 0.5

        margin = min(distance(a, b) for a, b in [*edges(poly), *plan["walls"]]) / max(
            1, min(max(xx) - min(xx), max(yy) - min(yy))
        )
    else:
        margin = min(x, y, 1 - x, 1 - y)
    wall = exp(-6 * max(0, margin))
    phase = s.zone_id * 1.17
    # Движущееся пятно света, фронт полива и более медленная циркуляция воздуха.
    sun = sin(3.2 * x + 1.9 * y + seconds / 345 + phase)
    wet = sin(4.1 * y - 1.5 * x + seconds / 475 - phase)
    flow = sin(3 * x - 3.8 * y + seconds / 240 + phase)
    cycle = sin(seconds / 950 + phase)
    drift = 0.031 * sin(seconds / 73 + s.pk * 2.39) + 0.012 * sin(seconds / 33 + s.pk)
    breeze = getattr(s, "breeze", 0)
    fraction = {
        "temperature": 0.59
        + 0.13 * sun
        - 0.22 * wall
        + 0.055 * flow
        - 0.045 * wet
        - 0.42 * breeze,
        "air": 0.52
        + 0.12 * wet
        - 0.12 * sun
        + 0.09 * wall
        - 0.05 * flow
        - 0.35 * breeze,
        "soil": 0.54 + 0.19 * wet - 0.08 * sun - 0.08 * wall,
        "light": 0.6 + 0.23 * sun - 0.26 * wall + 0.08 * flow,
        "co2": 0.39 + 0.13 * flow - 0.07 * sun + 0.05 * wet - 0.3 * breeze,
    }[s.metric]
    return fraction + drift + 0.055 * cycle


def background(s, at):
    t = s.threshold
    if (
        not hasattr(s, "breeze")
        and not s.channel_id
        and s.pk
        and s.metric in ("temperature", "air", "co2")
    ):
        from core.views.workspace import ventilation

        s.breeze = ventilation(s.id).get(s.id, 0)
    fraction = climate_fraction(s, at.timestamp(), s.zone.greenhouse.layout)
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
        Sensor.objects.select_for_update(of=("self",))
        .select_related("zone__greenhouse", "threshold")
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
