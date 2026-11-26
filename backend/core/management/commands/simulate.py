from time import sleep, monotonic
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from core.simulation import tick, Sensor


class Command(BaseCommand):
    def handle(self, **kwargs):
        with connection.cursor() as c:
            c.execute("SELECT pg_try_advisory_lock(8137005)")
            if not c.fetchone()[0]:
                raise CommandError("Генератор уже работает")
            while True:
                started = monotonic()
                for pk in Sensor.objects.filter(
                    enabled=True, deleted_at=None
                ).values_list("pk", flat=True):
                    tick(pk)
                sleep(max(0, 5 - monotonic() + started))
