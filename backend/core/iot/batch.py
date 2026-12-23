"""Пакетная запись одновременных показаний эмуляторов в одной короткой транзакции."""

import asyncio
import logging
from datetime import timedelta

from asgiref.sync import sync_to_async
from django.db import transaction
from django.utils.timezone import now

from core.models import Alert, Channel, Reading, Sensor, SimulationRun
from .ingest import accept, parse

log = logging.getLogger(__name__)


@transaction.atomic
def store_batch(packets):
    # Блокируем в постоянном порядке и перепроверяем привязки после сетевого обмена.
    channels = {
        c.pk: c
        for c in Channel.objects.filter(
            pk__in=[c.pk for c, _, _ in packets],
            gateway__emulated=True,
            gateway__enabled=True,
        )
        .select_related("gateway")
        .order_by("pk")
        .select_for_update(of=("self",))
    }
    sensors = {
        s.channel_id: s
        for s in Sensor.objects.filter(
            channel_id__in=channels, enabled=True, deleted_at=None
        )
        .select_related("threshold")
        .order_by("pk")
        .select_for_update(of=("self",))
    }
    ids = [s.id for s in sensors.values()]
    runs = {
        r.sensor_id: r
        for r in SimulationRun.objects.filter(sensor_id__in=ids)
        .order_by("sensor_id", "-id")
        .distinct("sensor_id")
    }
    readings = []
    changed = []
    updated = []
    decisions = []
    current = now()
    for ch, payload, received in packets:
        c = channels.get(ch.id)
        if not c or (ch.updated_at, ch.gateway.updated_at) != (
            c.updated_at,
            c.gateway.updated_at,
        ):
            decisions.append(False)
            continue
        try:
            v, at = parse(payload, c, received)
        except (ValueError, TypeError, KeyError, OverflowError):
            decisions.append(accept(ch, payload, received))
            continue
        if (c.last_at and at <= c.last_at) or not current - timedelta(
            seconds=c.timeout
        ) <= at <= current + timedelta(seconds=1):
            decisions.append(False)
            continue
        if c.metric == "contact":
            decisions.append(accept(ch, payload, received))
            continue
        s = sensors.get(c.pk)
        if s:
            if (
                s.organization_id != c.gateway.organization_id
                or s.metric != c.metric
                or (s.last_seen and at <= s.last_seen)
                or (s.bound_at and min(at, received) < s.bound_at)
            ):
                decisions.append(False)
                continue
            run = runs.get(s.pk)
            if run and (
                at < run.started_at
                or (run.ended_at and at < run.ended_at)
                or (run.kind == "offline" and not run.ended_at)
            ):
                decisions.append(False)
                continue
            t = s.threshold
            if not t.low <= v <= t.high:
                # Штатный путь обновляет экстремум и переходы во время тревоги.
                decisions.append(accept(ch, payload, received))
                continue
            readings.append(
                Reading(
                    sensor_id=s.id,
                    zone_id=s.zone_id,
                    at=at,
                    value=v,
                    low=t.low,
                    high=t.high,
                    x=s.x,
                    placement=s.bound_at,
                    y=s.y,
                    source=c.gateway.protocol,
                )
            )
            s.last_seen = at
            changed.append(s)
        c.last_at = at
        c.last_value = v
        c.error = ""
        updated.append(c)
        decisions.append(True)
    if readings:
        Reading.objects.bulk_create(readings)
        Sensor.objects.bulk_update(changed, ["last_seen"])
        times = {s.pk: s.last_seen for s in changed}
        events = list(
            Alert.objects.filter(sensor_id__in=times, ended_at=None).select_for_update()
        )
        for event in events:
            event.ended_at = times[event.sensor_id]
            event.reason = "connected" if event.kind == "offline" else "normal"
        if events:
            Alert.objects.bulk_update(events, ["reason", "ended_at"])
    if updated:
        Channel.objects.bulk_update(updated, ["last_at", "last_value", "error"])
    return decisions


class Collector:
    def __init__(self):
        self.pending = {}

    async def deliver(self, ch, payload, at, *, confirm=False):
        if not ch.gateway.emulated:
            return await sync_to_async(accept)(ch, payload, at)
        if ch.pk in self.pending:
            return False
        future = asyncio.get_running_loop().create_future()
        if not self.pending:
            self.task = asyncio.create_task(self.flush())
        self.pending[ch.pk] = ((ch, payload, at), future)
        if confirm:
            return await future

    async def flush(self):
        await asyncio.sleep(0.55)
        packets, futures = zip(*self.pending.values(), strict=True)
        self.pending.clear()
        try:
            results = await sync_to_async(store_batch)(packets)
        except Exception as exc:
            log.error("Ошибка записи пакета: %s", type(exc).__name__)
            results = [False] * len(packets)
        for future, result in zip(futures, results, strict=True):
            if not future.done():
                future.set_result(result)
