import os
from datetime import timedelta
from django.core.management.base import BaseCommand
from django.contrib.auth.models import User, Group
from django.db import transaction
from django.utils.timezone import now
from core.models import Greenhouse, Zone, Sensor, Reading, Threshold, LIMITS
from core.services.simulation import background
from core.views.resources.connections import protect, ENDPOINTS
from core.models import Organization, Membership, Gateway, Channel, PROTOCOLS
import secrets


class Command(BaseCommand):
    @transaction.atomic
    def handle(self, **kwargs):
        demo = Organization.objects.select_for_update().get(demo=True)
        if demo.initialized:
            self.prepare(demo)
            return
        if not Greenhouse.objects.filter(organization=demo).exists():
            self.initial(demo)
        self.connect(demo)
        demo.initialized = True
        demo.save()
        self.prepare(demo)

    def prepare(self, demo):
        from core.views.workspace import save_version, snapshot

        for h in Greenhouse.objects.filter(
            organization=demo,
            layout__isnull=True,
            archived_at=None,
            name__in=["Северная", "Южная"],
        ):
            zones = list(h.zone_set.filter(archived_at=None).order_by("position"))
            if not zones:
                continue
            sensors = list(Sensor.objects.filter(zone__in=zones, deleted_at=None))
            data = snapshot(h, zones, sensors)
            plan = data["plan"]
            plan["openings"] = [
                dict(
                    id="north",
                    kind="window",
                    name="Северное окно",
                    a=[735, 30],
                    b=[821, 30],
                ),
                dict(id="entry", kind="door", name="Вход", a=[220, 570], b=[300, 570]),
            ]
            if len(zones) == 4:
                plan["openings"] += [
                    dict(
                        id="middle",
                        kind="door",
                        name="Между зонами 1 и 2",
                        a=[500, 130],
                        b=[500, 200],
                    )
                ]
            save_version(h, None, sensors, plan, data["points"])

    def initial(self, demo):
        for role in ["admin", "operator", "observer"]:
            user = User.objects.create_user(role, password=os.environ["DEMO_PASSWORD"])
            user.groups.add(Group.objects.get_or_create(name=role)[0])
            Membership.objects.create(user=user, organization=demo, role=role)
            if role == "admin":
                Membership.objects.create(
                    user=user,
                    organization=Organization.objects.get(demo=False),
                    role=role,
                )
        at = now().replace(microsecond=0)
        for i, (name, crops) in enumerate(
            [
                ("Северная", ["Салат", "Томаты", "Огурцы", "Перцы"]),
                ("Южная", ["Клубника"]),
            ],
            1,
        ):
            g = Greenhouse.objects.create(
                organization=demo, name=name, description="Исследовательский комплекс"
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
                    strict=True,
                ):
                    s = Sensor.objects.create(
                        organization=demo,
                        zone=zone,
                        code=f"GH{i}-{pos}-{metric[:3].upper()}",
                        name=title,
                        metric=metric,
                        last_seen=at,
                    )
                    low, high, *_ = LIMITS[metric]
                    Threshold.objects.create(sensor=s, low=low, high=high)
                    s.breeze = 0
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

    def connect(self, demo):
        gateways = [
            Gateway.objects.create(
                organization=demo,
                protocol=k,
                name=name + " · Стенд",
                endpoint=ENDPOINTS[k],
                emulated=True,
                credential=protect(secrets.token_urlsafe(24))
                if k in ["webhook", "lora"]
                else "",
            )
            for k, name in PROTOCOLS.items()
        ]
        at = now()
        # Добавляем приборы только для известных исходных кодов. Пользовательские датчики остаются без изменений.
        i = 0
        for orig in list(
            Sensor.objects.filter(
                organization=demo,
                deleted_at=None,
                code__regex=r"^GH[12]-[1-4]-(TEM|AIR|SOI|LIG|CO2)$",
            )
            .select_related("threshold")
            .order_by("pk")
        ):
            for j, (x, y) in enumerate(
                [(50, 50), (10, 12), (90, 12), (10, 88), (90, 88)]
            ):
                g = gateways[(i // 5 + i % 5) % len(gateways)]
                i += 1
                code = orig.code if not j else f"{orig.code}-{j}"
                if j and Sensor.objects.filter(organization=demo, code=code).exists():
                    continue
                addr = str(i)
                field = "value"
                if g.protocol in ["tcp", "rtu"]:
                    addr = f"1:{i * 2}:f32"
                if g.protocol == "mqtt":
                    addr = "greenpulse/" + code
                if g.protocol == "zigbee":
                    addr = "zigbee2mqtt/" + code
                    field = orig.metric
                if g.protocol == "ble":
                    addr = "ble/" + code
                    field = "measurements." + orig.metric
                if g.protocol == "lora":
                    field = "uplink_message.decoded_payload." + orig.metric
                if g.protocol == "opc":
                    addr = f"ns=2;s={code}"
                ch = Channel.objects.create(
                    gateway=g,
                    name=code,
                    metric=orig.metric,
                    address=addr,
                    field=field,
                    timeout=15,
                )
                if j:
                    s = Sensor.objects.create(
                        organization=demo,
                        zone_id=orig.zone_id,
                        name=orig.name,
                        code=code,
                        metric=orig.metric,
                        channel=ch,
                        x=x,
                        y=y,
                        bound_at=at,
                    )
                    Threshold.objects.create(
                        sensor=s, low=orig.threshold.low, high=orig.threshold.high
                    )
                else:
                    orig.channel = ch
                    orig.bound_at = at
                    orig.save()
