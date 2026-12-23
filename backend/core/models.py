from django.db import models as m
from django.contrib.auth.models import User

# Рабочие границы и физически допустимый интервал в учебной модели.
LIMITS = {
    "temperature": (18, 30, -80, 100),
    "air": (45, 85, 0, 100),
    "soil": (35, 80, 0, 100),
    "light": (0, 60000, 0, 200000),
    "co2": (350, 1500, 0, 1000000),
}


def date():
    return m.DateTimeField(null=True)


def ref(model, **kwargs):
    return m.ForeignKey(model, on_delete=m.PROTECT, **kwargs)


class Organization(m.Model):
    name = m.CharField(max_length=90, unique=True)
    demo = m.BooleanField(default=False)
    initialized = m.BooleanField(default=False)


class Membership(m.Model):
    user = ref(User)
    organization = ref(Organization)
    role = m.CharField(
        max_length=12, choices=[(v, v) for v in ("admin", "operator", "observer")]
    )
    enabled = m.BooleanField(default=True)

    class Meta:
        constraints = [
            m.UniqueConstraint(fields=["user", "organization"], name="org_member")
        ]


PROTOCOLS = {
    "mqtt": "MQTT",
    "http": "HTTP / REST",
    "webhook": "Webhook",
    "tcp": "Modbus TCP",
    "rtu": "Modbus RTU",
    "opc": "OPC UA",
    "coap": "CoAP",
    "zigbee": "Zigbee2MQTT",
    "lora": "LoRaWAN",
    "ble": "Bluetooth LE",
}


class Gateway(m.Model):
    organization = ref(Organization)
    name = m.CharField(max_length=90)
    protocol = m.CharField(max_length=12, choices=PROTOCOLS)
    endpoint = m.CharField(max_length=300)
    username = m.CharField(max_length=100, blank=True)
    credential = m.TextField(blank=True)
    emulated = m.BooleanField(default=False)
    enabled = m.BooleanField(default=True)
    updated_at = m.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            m.UniqueConstraint(fields=["organization", "name"], name="org_gateway")
        ]


class Channel(m.Model):
    gateway = ref(Gateway)
    name = m.CharField(max_length=90)
    metric = m.CharField(max_length=20, choices=[(v, v) for v in [*LIMITS, "contact"]])
    address = m.CharField(max_length=180)
    field = m.CharField(max_length=120, blank=True, default="value")
    scale = m.FloatField(default=1)
    offset = m.FloatField(default=0)
    timeout = m.PositiveIntegerField(default=20)
    last_at = date()
    last_value = m.FloatField(null=True)
    error = m.CharField(max_length=180, blank=True)
    updated_at = m.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            m.UniqueConstraint(
                fields=["gateway", "address", "field"], name="unique_signal"
            )
        ]


class Greenhouse(m.Model):
    revision = m.PositiveIntegerField(default=0, db_default=0)
    layout = m.JSONField(null=True)
    draft = m.JSONField(null=True)

    organization = ref(Organization, default=1)
    name = m.CharField(max_length=80)
    description = m.TextField(blank=True)
    archived_at = date()

    class Meta:
        constraints = [
            m.UniqueConstraint(
                fields=["organization", "name"],
                condition=m.Q(archived_at=None),
                name="active_name",
            )
        ]


class Zone(m.Model):
    overrides = m.JSONField(default=dict, db_default={})

    greenhouse = ref(Greenhouse)
    name = m.CharField(max_length=80)
    crop = m.CharField(max_length=80)
    position = m.PositiveSmallIntegerField()
    archived_at = date()

    class Meta:
        constraints = [
            m.UniqueConstraint(
                fields=["greenhouse", field],
                condition=m.Q(archived_at=None),
                name="zone_" + field,
            )
            for field in ("name", "position")
        ] + [
            m.CheckConstraint(condition=m.Q(position__gte=1), name="positive_position")
        ]


class Sensor(m.Model):
    point = m.JSONField(null=True)

    zone = ref(Zone)
    code = m.CharField(max_length=40)
    organization = ref(Organization, default=1)
    channel = ref(Channel, null=True, blank=True)
    x = m.PositiveSmallIntegerField(default=50)
    y = m.PositiveSmallIntegerField(default=50)
    bound_at = m.DateTimeField(null=True)

    class Meta:
        constraints = [
            m.UniqueConstraint(fields=["organization", "code"], name="org_sensor"),
            m.UniqueConstraint(
                fields=["channel"],
                condition=m.Q(deleted_at=None),
                name="exclusive_sensor_channel",
            ),
        ]

    name = m.CharField(max_length=80)
    description = m.TextField(blank=True)
    metric = m.CharField(max_length=20, choices=[(v, v) for v in LIMITS])
    enabled = m.BooleanField(default=True)
    last_seen = date()
    deleted_at = date()
    deleted_by = ref(User, null=True)


class Threshold(m.Model):
    custom = m.BooleanField(default=True, db_default=True)

    sensor = m.OneToOneField(Sensor, on_delete=m.PROTECT)
    low = m.FloatField()
    high = m.FloatField()
    updated_by = ref(User, null=True)
    updated_at = m.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            m.CheckConstraint(condition=m.Q(high__gt=m.F("low")), name="ordered_limits")
        ]


class Reading(m.Model):
    placement = date()
    sensor = ref(Sensor)
    zone = ref(Zone)
    at = m.DateTimeField()
    value = m.FloatField()
    low = m.FloatField()
    high = m.FloatField()
    x = m.PositiveSmallIntegerField(null=True)
    y = m.PositiveSmallIntegerField(null=True)
    source = m.CharField(max_length=16, default="auto")

    class Meta:
        constraints = [m.UniqueConstraint(fields=["sensor", "at"], name="one_sample")]
        indexes = [m.Index(fields=["zone", "at"])]


class Alert(m.Model):
    sensor = ref(Sensor)
    zone = ref(Zone)
    kind = m.CharField(
        max_length=12, choices=[(v, v) for v in ("low", "high", "offline")]
    )
    started_at = m.DateTimeField()
    limit = m.FloatField(null=True)
    extreme = m.FloatField(null=True)
    acknowledged_at = date()
    acknowledged_by = ref(User, null=True)
    ended_at = date()
    reason = m.CharField(max_length=24, blank=True)

    class Meta:
        ordering = ["-started_at", "-id"]
        constraints = [
            m.UniqueConstraint(
                fields=["sensor", "kind"],
                condition=m.Q(ended_at=None),
                name="one_alert",
            )
        ]


class SimulationRun(m.Model):
    sensor = ref(Sensor)
    kind = m.CharField(
        max_length=12, choices=[(v, v) for v in ("heat", "dry", "offline", "draft")]
    )
    created_by = ref(User)
    stage = m.PositiveIntegerField(default=0)
    started_at = m.DateTimeField()
    ended_at = date()

    class Meta:
        constraints = [
            m.UniqueConstraint(
                fields=["sensor"], condition=m.Q(ended_at=None), name="one_run"
            )
        ]


class CropProfile(m.Model):
    organization = ref(Organization)
    crop = m.CharField(max_length=80)
    ranges = m.JSONField(default=dict)

    class Meta:
        unique_together = [("organization", "crop")]


class LogEntry(m.Model):
    greenhouse = ref(Greenhouse)
    at = m.DateTimeField(auto_now_add=True)
    actor = ref(User, null=True)
    title = m.CharField(max_length=512)
    data = m.JSONField(default=dict)
    kind = m.CharField(max_length=64)

    class Meta:
        indexes = [m.Index(fields=["greenhouse", "kind", "-at"])]


class Opening(m.Model):
    greenhouse = ref(Greenhouse)
    key = m.CharField(max_length=64)
    channel = m.OneToOneField(Channel, null=True, on_delete=m.PROTECT)
    inverted = m.BooleanField(default=False)
    manual = m.BooleanField(null=True)
    changed = m.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("greenhouse", "key")]
