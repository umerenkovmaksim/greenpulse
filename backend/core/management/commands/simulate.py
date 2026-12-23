from datetime import timedelta
from django.db.models import Q, Exists, OuterRef
from core.models import Alert
from django.utils.timezone import now
from time import sleep, monotonic
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from core.services.simulation import tick, Sensor


class Command(BaseCommand):
    def handle(self, **kwargs):
        with connection.cursor() as c:
            c.execute("SELECT pg_try_advisory_lock(8137005)")
            if not c.fetchone()[0]:
                raise CommandError("Генератор уже работает")
            ready = monotonic() + 15
            from core.views.workspace import scan

            next_scan = ready
            while True:
                started = monotonic()
                candidates = Q(channel=None)
                if started >= ready:
                    candidates |= (
                        Q(last_seen=None)
                        | Q(last_seen__lte=now() - timedelta(seconds=10))
                    ) & ~Exists(
                        Alert.objects.filter(
                            sensor_id=OuterRef("pk"), kind="offline", ended_at=None
                        )
                    )
                for pk in Sensor.objects.filter(
                    candidates, enabled=True, deleted_at=None
                ).values_list("pk", flat=True):
                    tick(pk)
                if started >= next_scan:
                    scan()
                    next_scan = started + 12
                sleep(max(0, 5 - monotonic() + started))
