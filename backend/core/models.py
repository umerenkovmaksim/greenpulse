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


class Greenhouse(m.Model):
    name = m.CharField(max_length=80)
    description = m.TextField(blank=True)
    archived_at = date()

    class Meta:
        constraints = [
            m.UniqueConstraint(
                fields=["name"], condition=m.Q(archived_at=None), name="active_name"
            )
        ]


class Zone(m.Model):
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
    zone = ref(Zone)
    code = m.CharField(max_length=40, unique=True)
    name = m.CharField(max_length=80)
    description = m.TextField(blank=True)
    metric = m.CharField(max_length=20, choices=[(v, v) for v in LIMITS])
    enabled = m.BooleanField(default=True)
    last_seen = date()
    deleted_at = date()
    deleted_by = ref(User, null=True)


class Threshold(m.Model):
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
    sensor = ref(Sensor)
    zone = ref(Zone)
    at = m.DateTimeField()
    value = m.FloatField()
    low = m.FloatField()
    high = m.FloatField()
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
        max_length=12, choices=[(v, v) for v in ("heat", "dry", "offline")]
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
