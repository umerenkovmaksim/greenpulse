"""Запуск через manage.py shell на отдельной тестовой базе. Оставляет учебные события."""

from time import sleep, monotonic
from django.db import transaction
from django.utils.timezone import now
from core.iot.ingest import accept
from core.iot.transport import packet
from core.models import Sensor, Alert, Membership, PROTOCOLS
from core.services.simulation import start, stop


def wait(condition, seconds=38):
    deadline = monotonic() + seconds
    while not condition():
        if monotonic() >= deadline:
            raise TimeoutError("Не все каналы перешли в ожидаемое состояние")
        sleep(1)


def check():
    channels = {}
    sensors = Sensor.objects.filter(
        organization__demo=True,
        channel__gateway__emulated=True,
        channel__gateway__enabled=True,
        deleted_at=None,
        enabled=True,
    ).select_related("channel__gateway")
    for s in sensors.order_by("pk"):
        channels.setdefault(s.channel.gateway.protocol, s)
    assert set(channels) == set(PROTOCOLS)
    assert sensors.count() == 125
    for kind, s in channels.items():
        c = s.channel
        assert (
            c.last_at
            and not c.error
            and (now() - c.last_at).total_seconds() < c.timeout
        )
        with transaction.atomic():
            assert not accept(c, packet(c, c.last_value, c.last_at), now())
            assert not accept(c, packet(c, "invalid", now()), now())
            transaction.set_rollback(True)
        print(kind, s.code, "OK: свежий замер, повтор и ошибка формата", flush=True)
    user = (
        Membership.objects.filter(organization__demo=True, role="admin", enabled=True)
        .first()
        .user
    )
    mqtt = channels["mqtt"].channel.gateway
    try:
        mqtt.enabled = False
        mqtt.save()
        wait(
            lambda: (
                Alert.objects.filter(
                    sensor__channel__gateway=mqtt, ended_at=None, kind="offline"
                ).count()
                == mqtt.channel_set.count()
            )
        )
        assert not Alert.objects.filter(
            sensor__in=sensors, ended_at=None, kind="offline"
        ).exists()
        print("Отключение MQTT изолировано", flush=True)
    finally:
        mqtt.enabled = True
        mqtt.save()
    wait(
        lambda: (
            not Alert.objects.filter(
                sensor__in=sensors, ended_at=None, kind="offline"
            ).exists()
        )
    )
    runs = []
    selected = [s.id for s in channels.values()]
    offline = Alert.objects.filter(
        sensor_id__in=selected, ended_at=None, kind="offline"
    )
    try:
        for sensor in channels.values():
            runs.append(start(sensor.id, "offline", user))
        wait(lambda: offline.count() == len(selected))
    finally:
        for run in runs:
            stop(run.pk)
    wait(lambda: not offline.exists())
    for name, sensor in channels.items():
        sensor.refresh_from_db()
        assert (now() - sensor.last_seen).total_seconds() < sensor.channel.timeout
        print(name, "OK: потеря и восстановление связи", flush=True)


check()
