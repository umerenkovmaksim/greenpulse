from math import dist
from django.db import transaction
from drf_spectacular.utils import extend_schema, OpenApiParameter
from django.shortcuts import get_object_or_404
from django.utils.timezone import now
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied
from rest_framework import serializers
from .models import (
    Greenhouse,
    Zone,
    Sensor,
    Alert,
    SimulationRun,
    CropProfile,
    Opening,
    LogEntry,
    Channel,
    LIMITS,
)
from .geometry import loc, inside, check, validate, default_plan, valid_point
from .monitoring import Conflict, interrupt


def log(h, kind, title, user=None, **data):
    LogEntry.objects.create(
        greenhouse=h, kind=kind, title=title[:510], actor=user, data=data
    )


def ranges(z):
    return (
        CropProfile.objects.filter(
            organization_id=z.greenhouse.organization_id, crop=z.crop
        )
        .values_list("ranges", flat=True)
        .first()
        or {}
    )


def limits(z, m):
    return z.overrides.get(m) or ranges(z).get(m) or LIMITS[m][:2]


def inherit(s, user=None):
    if s.threshold.custom:
        return
    lo, hi = limits(s.zone, s.metric)
    t = s.threshold
    if (t.low, t.high) != (lo, hi):
        t.low, t.high, t.updated_by = lo, hi, user
        t.save()


def plan_for(h, zones=None):
    if zones is None:
        zones = list(h.zone_set.filter(archived_at=None).order_by("position"))
    if h.layout is None:
        return default_plan(zones)
    plan = {
        **h.layout,
        "zones": {
            str(z.id): h.layout["zones"][str(z.id)]
            for z in zones
            if str(z.id) in h.layout["zones"]
        },
    }
    return plan


def opening_state(op):
    c = op.channel
    at = c.last_at if c else None
    if not c:
        return dict(value=op.manual, source="manual", at=op.changed, channel=None)
    last = (bool(c.last_value) != op.inverted) if at else None
    override = op.manual is not None and (not at or op.changed > at)
    fresh = at and c.gateway.enabled and (now() - at).total_seconds() < c.timeout
    return dict(
        value=op.manual if override else last if fresh else None,
        last=last,
        source="manual" if override else "sensor",
        at=op.changed if override else at,
        channel=c.id,
        inverted=op.inverted,
        offline=not fresh,
    )


def states(h):
    return {
        o.key: opening_state(o)
        for o in Opening.objects.filter(greenhouse=h).select_related("channel__gateway")
    }


def channel_event(ch, v, at):
    if ch.metric != "contact":
        return
    op = Opening.objects.filter(channel=ch).select_related("greenhouse").first()
    if not op:
        return
    if (
        ch.last_value == v
        and ch.last_at
        and (at - ch.last_at).total_seconds() < ch.timeout
        and op.changed <= ch.last_at
    ):
        return
    name = next(
        (x["name"] for x in op.greenhouse.layout["openings"] if x["id"] == op.key),
        op.key,
    )
    value = bool(v) != op.inverted
    log(
        op.greenhouse,
        "opening",
        name + (" · открыто" if value else " · закрыто"),
        key=op.key,
        value=value,
        channel=ch.pk,
    )


def snapshot(h, zones, sensors):
    plan = plan_for(h, zones)
    return dict(plan=plan, points={str(s.pk): loc(s, plan) for s in sensors})


def conflicts(plan, points, sensors):
    return [
        s.code
        for s in sensors
        if not points.get(str(s.pk))
        or not inside(plan["zones"].get(str(s.zone_id), []), points[str(s.pk)])
    ]


def save_version(h, user, sensors, plan, points):
    h.layout = plan
    h.draft = None
    h.revision += 1
    h.save(update_fields=["layout", "draft", "revision"])
    ids = [o["id"] for o in plan["openings"]]
    Opening.objects.filter(greenhouse=h).exclude(key__in=ids).delete()
    for key in ids:
        Opening.objects.get_or_create(greenhouse=h, key=key, defaults={"manual": False})
    log(
        h,
        "layout",
        f"Опубликован план №{h.revision}",
        user,
        plan=plan,
        points=points,
        states={key: {"value": v["value"]} for key, v in states(h).items()},
        revision=h.revision,
    )


def activity(h):
    return list(
        h.logentry_set.order_by("-id").values(
            "id", "at", "title", "kind", "actor__username"
        )[:100]
    )


def placement_info(q):
    return dict(
        alerts=list(
            Alert.objects.filter(sensor__in=q, ended_at=None)
            .order_by("pk")
            .values_list("pk", flat=True)
        ),
        runs=list(
            SimulationRun.objects.filter(sensor__in=q, ended_at=None)
            .order_by("pk")
            .values_list("pk", flat=True)
        ),
    )


def validate_positions(plan, points, sensors):
    bad = conflicts(plan, points, sensors)
    check(not bad, "Вне зоны: " + ", ".join(bad[:10]))
    occupied = set()
    for s in sensors:
        k = (s.zone_id, s.metric, *points[str(s.id)])
        check(k not in occupied, "В этой точке уже есть датчик такого типа")
        occupied.add(k)


class WorkspaceCommand(serializers.Serializer):
    action = serializers.ChoiceField(
        choices=[
            "draft",
            "publish",
            "discard",
            "preview",
            "correct",
            "move",
            "bind",
            "manual",
            "profile",
            "override",
            "reset",
        ]
    )
    revision = serializers.IntegerField(required=False)
    plan = serializers.DictField(required=False)
    placements = serializers.DictField(required=False)
    ids = serializers.ListField(child=serializers.IntegerField(), required=False)
    point = serializers.ListField(child=serializers.FloatField(), required=False)
    zone = serializers.IntegerField(required=False)
    confirm = serializers.DictField(required=False)
    key = serializers.CharField(required=False)
    channel = serializers.IntegerField(required=False, allow_null=True)
    value = serializers.BooleanField(required=False)
    inverted = serializers.BooleanField(required=False)
    metric = serializers.CharField(required=False)
    sensor = serializers.IntegerField(required=False)
    range = serializers.ListField(
        child=serializers.FloatField(), required=False, allow_null=True
    )


class WorkspaceData(serializers.Serializer):
    plan = serializers.DictField()
    revision = serializers.IntegerField()
    points = serializers.DictField()
    states = serializers.DictField()
    journal = serializers.ListField(required=False)
    draft = serializers.DictField(required=False, allow_null=True)
    profiles = serializers.DictField(required=False)
    overrides = serializers.DictField(required=False)


class Workspace(APIView):
    serializer_class = WorkspaceData
    operator = True

    @extend_schema(
        parameters=[
            OpenApiParameter(
                "version", int, description="Номер записи журнала со снимком плана"
            )
        ]
    )
    def get(self, r, pk):
        h = get_object_or_404(Greenhouse, pk=pk, organization=r.org, archived_at=None)
        zones = list(h.zone_set.filter(archived_at=None).order_by("position"))
        sensors = list(Sensor.objects.filter(zone__in=zones, deleted_at=None))
        if r.query_params.get("version"):
            check(r.query_params["version"].isdecimal(), "Проверьте номер версии")
            version = get_object_or_404(
                LogEntry,
                greenhouse=h,
                id=r.query_params["version"],
                kind__in=["layout", "correct", "move"],
            )
            check("plan" in version.data, "Снимок недоступен")
            return Response(version.data)
        admin = r.actor_role == "admin"
        return Response(
            dict(
                **snapshot(h, zones, sensors),
                revision=h.revision,
                draft=h.draft if admin else None,
                states=states(h),
                journal=activity(h),
                profiles={
                    x.crop: x.ranges
                    for x in CropProfile.objects.filter(organization=r.org)
                },
                overrides={str(z.pk): z.overrides for z in zones},
                published=bool(h.layout),
            )
        )

    @extend_schema(request=WorkspaceCommand, responses={200: dict})
    @transaction.atomic
    def post(self, r, pk):
        payload = WorkspaceCommand(data=r.data)
        payload.is_valid(raise_exception=True)
        d = r.data
        check(type(d) is dict)
        op = d.get("action")
        if (
            op not in ["correct", "move", "preview", "manual"]
            and r.actor_role != "admin"
        ):
            raise PermissionDenied()
        h = get_object_or_404(
            Greenhouse.objects.select_for_update(),
            pk=pk,
            organization=r.org,
            archived_at=None,
        )
        zones = list(h.zone_set.filter(archived_at=None).order_by("position"))
        zone = {z.pk: z for z in zones}
        user = r.user
        if op in ["profile", "override", "reset"]:
            m = d.get("metric")
            check(isinstance(m, str) and m in LIMITS)
            target = zone.get(d.get("zone"))
            check(target is not None, "Укажите зону")
            if op == "reset":
                s = get_object_or_404(
                    Sensor.objects.select_for_update(),
                    zone=target,
                    id=d.get("sensor"),
                    metric=m,
                    deleted_at=None,
                )
                t = s.threshold
                t.custom = False
                t.save()
                inherit(s, user)
                log(h, "limits", s.code + " · возвращены нормативы зоны", user)
                return Response({})
            v = d.get("range")
            if v is not None:
                low, high = LIMITS[m][-2:]
                check(
                    type(v) is list
                    and len(v) == 2
                    and all(type(n) in (float, int) for n in v)
                    and low <= v[0] < v[1] <= high,
                    f"Укажите диапазон от {low} до {high}",
                )
            if op == "profile":
                obj, _ = CropProfile.objects.select_for_update().get_or_create(
                    organization=r.org, crop=target.crop
                )
                config = obj.ranges
                affected = Zone.objects.filter(
                    greenhouse__organization=r.org, crop=target.crop
                )
            else:
                obj = target
                config = obj.overrides
                affected = [target]
            if v is None:
                config.pop(m, None)
            else:
                config[m] = v
            obj.save()
            for s in (
                Sensor.objects.select_for_update(of=("self",))
                .filter(zone__in=affected, metric=m, deleted_at=None)
                .select_related("threshold", "zone__greenhouse")
            ):
                inherit(s, user)
            for house in Greenhouse.objects.filter(zone__in=affected).distinct():
                log(
                    house,
                    "limits",
                    ("Профиль · " + target.crop if op == "profile" else target.name)
                    + " · изменены нормативы",
                    user,
                    metric=m,
                    limits=v,
                )
            return Response({})
        if d.get("revision") != h.revision:
            raise Conflict("План изменился. Обновите редактор.")
        plan = plan_for(h, zones)
        if op == "discard":
            h.draft = None
            h.save(update_fields=["draft"])
            return Response({})
        if op in ["bind", "manual"]:
            key = d.get("key")
            name = next((o["name"] for o in plan["openings"] if o["id"] == key), None)
            check(name, "Проём отсутствует")
            obj = get_object_or_404(Opening, greenhouse=h, key=key)
            if op == "bind":
                c = d.get("channel")
                obj.channel = (
                    get_object_or_404(
                        Channel, gateway__organization=r.org, pk=c, metric="contact"
                    )
                    if c
                    else None
                )
                check(
                    not c
                    or not Opening.objects.filter(channel_id=c)
                    .exclude(pk=obj.pk)
                    .exists(),
                    "Канал уже используется",
                )
                obj.inverted = bool(d.get("inverted"))
                obj.manual = None if c else False
                title = "источник изменён"
            else:
                check(type(d.get("value")) is bool)
                check(
                    not obj.channel_id or opening_state(obj)["offline"],
                    "Данные поступают от датчика",
                )
                obj.manual = d["value"]
                title = "открыто" if obj.manual else "закрыто"
            obj.save()
            log(
                h,
                "opening",
                name + " · " + title,
                user,
                key=key,
                value=obj.manual,
                channel=obj.channel_id,
            )
            return Response({})
        sensors = list(
            Sensor.objects.select_for_update(of=("self",))
            .filter(zone__in=zones, deleted_at=None)
            .select_related("threshold")
            .order_by("id")
        )
        points = {str(s.pk): loc(s, plan) for s in sensors}
        if op in ["draft", "publish"]:
            new = d.get("plan")
            validate(new, zones, op == "publish")
            edits = d.get("placements", {})
            check(type(edits) is dict and edits.keys() <= points.keys())
            for s in sensors:
                k = str(s.pk)
                if k not in edits:
                    continue
                patch = edits[k]
                check(
                    type(patch) is dict
                    and valid_point(patch.get("point"))
                    and patch.get("zone") in zone
                )
                points[k] = patch["point"]
                s.zone = zone[patch["zone"]]
            if op == "draft":
                h.draft = dict(plan=new, placements=edits, base=h.revision)
                h.save(update_fields=["draft"])
                return Response({})
            validate_positions(new, points, sensors)
            for s in sensors:
                s.point = points[str(s.pk)]
                s.save(update_fields=["point", "zone"])
                inherit(s, user)
            save_version(h, user, sensors, new, points)
            return Response({})
        check(op in ["preview", "move", "correct"])
        ids = d.get("ids")
        check(isinstance(ids, list) and len(ids) > 0)
        selected = [s for s in sensors if s.pk in ids]
        check(len(selected) == len(ids), "Проверьте выбранные приборы")
        info = placement_info(selected)
        if op == "preview":
            return Response(info)
        check(d.get("zone") in zone and valid_point(d.get("point")))
        dest = zone[d["zone"]]
        if op == "move" and info != d.get("confirm"):
            raise Conflict("Изменились активные события. Проверьте перенос повторно.")
        old = {str(s.id): [s.zone_id, points[str(s.id)]] for s in selected}
        for s in selected:
            s.zone = dest
            points[str(s.pk)] = d["point"]
        validate_positions(plan, points, sensors)
        for s in selected:
            if op == "move":
                interrupt(s, "moved")
                s.bound_at = now()
            s.point = d["point"]
            s.save()
            inherit(s, user)
        if not h.layout:
            h.layout = plan
        h.revision += 1
        h.save(update_fields=["revision", "layout"])
        log(
            h,
            op,
            ("Перенос" if op == "move" else "Исправлено положение")
            + " · "
            + dest.name
            + " · "
            + ", ".join(s.code for s in selected),
            user,
            plan=plan,
            points=points,
            states={key: {"value": v["value"]} for key, v in states(h).items()},
            previous=old,
            point=d["point"],
            zone=dest.id,
            revision=h.revision,
            **info,
        )
        return Response({})


def ventilation(sid=None):
    from .geometry import mid, sight

    result = {}
    for h in Greenhouse.objects.filter(
        archived_at=None, opening__isnull=False
    ).distinct():
        status = states(h)
        windows = [
            mid(o["a"], o["b"])
            for o in h.layout["openings"]
            if o["kind"] == "window" and status.get(o["id"], {}).get("value")
        ]
        doors = [
            o
            for o in h.layout["openings"]
            if o["kind"] == "door" and status.get(o["id"], {}).get("value")
        ]
        if not windows and not doors:
            continue
        sensors = Sensor.objects.filter(zone__greenhouse=h, deleted_at=None)
        if sid:
            sensors = sensors.filter(id=sid)
        for s in sensors:
            p = loc(s, h.layout)
            if p:
                vents = [(w, 1.0, 290) for w in windows] + [
                    (mid(o["a"], o["b"]), 0.4, 195) for o in doors
                ]
                result[s.pk] = max(
                    [0]
                    + [
                        strength * (1 - dist(p, w) / radius)
                        for w, strength, radius in vents
                        if sight(h.layout, p, w, doors)
                    ]
                )
    return result


def scan():
    from .map import map_data
    from datetime import timedelta
    import logging

    for h in Greenhouse.objects.filter(archived_at=None):
        try:
            for m in LIMITS:
                for p in map_data(h.organization, h.pk, m, 1):
                    if p["warning"]:
                        key = f"warning-{p['id']}"
                        if not h.logentry_set.filter(
                            kind=key, at__gte=now() - timedelta(minutes=3)
                        ).exists():
                            log(
                                h,
                                key,
                                f"Локальное отклонение · {p['code']} · {p['warning']['delta']:+} за минуту",
                                sensor=p["id"],
                                warning=p["warning"],
                            )
        except Exception:
            logging.exception("Ошибка расчёта локальных предупреждений")
