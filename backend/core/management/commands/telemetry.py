import asyncio
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from core.iot.transport import Stand


class Command(BaseCommand):
    def handle(self, **kwargs):
        with connection.cursor() as c:
            c.execute("SELECT pg_try_advisory_lock(8137010)")
            if not c.fetchone()[0]:
                raise CommandError("Приёмник уже работает")
            asyncio.run(Stand().run())
