import os
from datetime import timedelta
from django.core.management.base import BaseCommand
from django.contrib.auth.models import User, Group
from django.db import transaction
from django.utils.timezone import now
from core.models import Greenhouse, Zone, Sensor, Reading, Threshold, LIMITS
from core.simulation import background


class Command(BaseCommand):
    @transaction.atomic
    def handle(self, **kwargs):
        if Greenhouse.objects.exists():
            return
        for role in ["admin", "operator", "observer"]:
            user = User.objects.create_user(role, password=os.environ["DEMO_PASSWORD"])
            user.groups.add(Group.objects.get_or_create(name=role)[0])
        at = now().replace(microsecond=0)
        for i, (name, crops) in enumerate(
            [
                ("Северная", ["Салат", "Томаты", "Огурцы", "Перцы"]),
                ("Южная", ["Клубника"]),
            ],
            1,
        ):
            g = Greenhouse.objects.create(
                name=name, description="Исследовательский комплекс"
            )
            for pos, crop in enumerate(crops, 1):
                zone = Zone.objects.create(
                    greenhouse=g, name=f"Зона {pos}", crop=crop, position=pos
                )
                for metric, title in zip(
                    LIMITS,
                    [
                        "Температура",
                        "Влажность воздуха",
                        "Влажность почвы",
                        "Освещённость",
                        "Углекислый газ",
                    ],
                ):
                    s = Sensor.objects.create(
                        zone=zone,
                        code=f"GH{i}-{pos}-{metric[:3].upper()}",
                        name=title,
                        metric=metric,
                        last_seen=at,
                    )
                    low, high, *_ = LIMITS[metric]
                    Threshold.objects.create(sensor=s, low=low, high=high)
                    times = [at - timedelta(minutes=n) for n in range(1439, -1, -1)]
                    Reading.objects.bulk_create(
                        [
                            Reading(
                                sensor=s,
                                zone=zone,
                                at=x,
                                value=background(s, x),
                                low=low,
                                high=high,
                                source="seed",
                            )
                            for x in times
                        ],
                        batch_size=1000,
                    )
