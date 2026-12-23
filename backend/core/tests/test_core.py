from datetime import timedelta
from django.test import TransactionTestCase
from django.contrib.auth.models import User, Group
from django.utils.timezone import now
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError
from core.models import Sensor, Greenhouse, Zone, Threshold, Reading, Alert
from core.services.monitoring import record, check_signal
from core.services.simulation import tick


class GreenhouseTest(TransactionTestCase):
    def setUp(self):
        from core.models import Organization, Membership

        Organization.objects.get_or_create(
            id=1, defaults={"name": "Test", "demo": True}
        )
        self.client = APIClient()
        self.users = {}
        for r in ["admin", "operator", "observer"]:
            user = User.objects.create_user(r, password="test-only")
            user.groups.add(Group.objects.create(name=r))
            Membership.objects.create(user=user, organization_id=1, role=r)
            self.users[r] = user
        self.login("admin")
        g = Greenhouse.objects.create(name="Северная")
        self.z = Zone.objects.create(name="А", crop="Томаты", position=1, greenhouse=g)
        self.s = Sensor.objects.create(
            code="T", metric="temperature", name="Температура", zone=self.z
        )
        Threshold.objects.create(sensor=self.s, low=18, high=30)
        self.path = f"sensors/{self.s.pk}"

    def login(self, r):
        self.client.force_authenticate(self.users[r])

    def call(self, path, data=None, status=200, method="post"):
        res = getattr(self.client, method)("/api/v1/" + path + "/", data, format="json")
        self.assertEqual(res.status_code, status, res.content[:300])
        return res.data

    def run_heat(self):
        run = self.call("simulation/runs", dict(sensor=self.s.id, kind="heat"), 201)
        tick(self.s.id)
        self.assertFalse(Alert.objects.filter(ended_at=None).exists())
        tick(self.s.id)
        tick(self.s.id)
        return run["id"]

    def test_episode(self):
        pk = self.run_heat()
        e = Alert.objects.get()
        self.assertEqual(e.extreme, 34)
        self.assertEqual(self.call("overview", method="get")["zones"][0]["count"], 1)
        self.login("operator")
        path = f"alerts/{e.pk}/acknowledge"
        self.call(path)
        self.login("admin")
        self.assertEqual(self.call(path)["author"], "operator")
        self.call(f"simulation/runs/{pk}/stop")
        self.call(path, status=409)
        self.assertEqual(Alert.objects.get().reason, "normal")
        self.assertEqual(
            list(Reading.objects.order_by("at").values_list("value", flat=True)),
            [24, 30, 32, 34, 27],
        )

    def test_roles(self):
        self.login("observer")
        self.call(self.path, {"enabled": False}, 403, "patch")
        self.call("users", status=403, method="get")
        self.call("gateways", status=403, method="get")
        self.login("operator")
        self.call(self.path + "/threshold", {"low": 12}, 403, "patch")
        self.call(self.path, {"threshold": {"low": 12}}, 403, "patch")
        self.call("simulation/runs", {}, 403)
        self.call("users", status=403, method="get")
        self.call(
            "sensors", dict(metric="soil", zone=self.z.pk, name="Почва", code="S"), 201
        )
        self.login("admin")
        self.call("users", method="get")
        self.call("gateways", method="get")
        self.call(self.path + "/threshold", {"low": 50}, 400, "patch")
        self.call(
            "users/" + str(self.users["admin"].pk), {"role": "observer"}, 409, "patch"
        )
        self.assertTrue(User.objects.filter(groups__name="admin").exists())

    def test_connection(self):
        t = now()
        record(self.s.id, 33, t)
        self.s.refresh_from_db()
        check_signal(self.s, t + timedelta(seconds=14))
        self.assertEqual(Alert.objects.count(), 1)
        check_signal(self.s, t + timedelta(seconds=15))
        self.assertEqual(Alert.objects.filter(ended_at=None).count(), 2)
        record(self.s.id, 34, t + timedelta(seconds=17))
        self.assertEqual(Alert.objects.get(ended_at=None).kind, "high")

    def test_archive(self):
        self.run_heat()
        self.call("zones/" + str(self.z.pk), status=409, method="delete")
        other = Zone.objects.create(
            name="Б", crop="Салат", position=2, greenhouse=self.z.greenhouse
        )
        self.call(self.path, {"zone": other.pk}, method="patch")
        self.assertEqual(Alert.objects.get().reason, "moved")
        self.assertEqual(Reading.objects.filter(zone=self.z).count(), 4)
        self.run_heat()
        self.call(self.path, status=204, method="delete")
        tick(self.s.id)
        self.assertEqual(Reading.objects.count(), 8)
        self.assertEqual(Alert.objects.first().reason, "retired")
        self.call(self.path, {}, 409, "patch")

    def test_dry(self):
        self.call("simulation/runs", dict(sensor=self.s.pk, kind="dry"), 400)
        self.s.metric = "soil"
        self.s.save()
        Threshold.objects.update(low=35, high=80)
        with self.assertRaises(ValidationError):
            record(self.s.id, 110, now())
        data = dict(sensor=self.s.id, kind="dry")
        pk = self.call("simulation/runs", data, 201)["id"]
        self.call("simulation/runs", data, 409)
        for _ in range(3):
            tick(self.s.id)
        self.call(f"simulation/runs/{pk}/stop")
        e = Alert.objects.get()
        self.assertEqual((e.extreme, e.reason, e.acknowledged_at), (23, "normal", None))

    def test_replay(self):
        t = now()
        record(self.s.id, 26, t)
        record(self.s.id, 36, t)
        record(self.s.id, 36, t - timedelta(seconds=5))
        self.assertFalse(Alert.objects.filter(ended_at=None).exists())
        self.call(self.path + "/threshold", {"high": 25}, method="patch")
        record(self.s.id, 26, t + timedelta(seconds=1))
        self.assertEqual(Alert.objects.get().limit, 25)
        self.assertEqual(Reading.objects.first().high, 30)

    def test_csrf(self):
        c = APIClient(enforce_csrf_checks=True)
        self.assertEqual(c.post("/api/v1/auth/login/", {}).status_code, 403)
        c.get("/api/v1/auth/csrf/")
        self.assertEqual(
            c.post(
                "/api/v1/auth/login/",
                dict(username="admin", password="test-only"),
                HTTP_X_CSRFTOKEN=c.cookies["csrftoken"].value,
            ).status_code,
            200,
        )

    def test_competing_acknowledgements(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from django.db import connections
        from core.services.monitoring import acknowledge

        self.run_heat()
        pk = Alert.objects.get().pk
        ready = Barrier(2)

        def worker(name):
            try:
                ready.wait(timeout=5)
                e = acknowledge(pk, self.users[name])
                return e.acknowledged_by_id, e.acknowledged_at
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            a, b = pool.map(worker, ["admin", "operator"])
        self.assertEqual(a, b)
        self.assertEqual(a[0], Alert.objects.get().acknowledged_by_id)

    def test_gap_and_aggregates(self):
        t = now() - timedelta(seconds=30)
        record(self.s.pk, 22, t)
        record(self.s.pk, 28, t + timedelta(seconds=20))
        r = self.client.get(
            "/api/v1/readings/",
            {"sensor": self.s.id, "from": (t - timedelta(hours=6)).isoformat()},
        ).data
        self.assertEqual([x["value"] for x in r["results"]], [22, None, 28])
        self.assertEqual((r["avg"], r["min"], r["max"]), (25, 22, 28))

    def test_facilities(self):
        g = self.call("greenhouses", {"name": "Южная"}, 201)
        z = self.call(
            "zones",
            {"greenhouse": g["id"], "crop": "Перец", "name": "В", "position": 1},
            201,
        )
        self.call("greenhouses/" + str(g["id"]), status=409, method="delete")
        self.call("zones/" + str(z["id"]), {"position": 2}, method="patch")
        self.call("zones/" + str(z["id"]), status=204, method="delete")
        self.call("greenhouses/" + str(g["id"]), status=204, method="delete")

    def test_isolation(self):
        from core.models import Organization, Membership

        mine = Organization.objects.create(id=42, name="Изолированная")
        Membership.objects.create(
            user=self.users["admin"], role="admin", organization=mine
        )
        self.run_heat()
        self.client.credentials(HTTP_X_ORGANIZATION="42")
        self.assertFalse(self.call("overview", method="get")["global_alerts"])
        self.assertEqual(self.call("sensors", method="get")["count"], 0)
        self.call(self.path, status=404, method="get")
        self.call("simulation/runs", dict(sensor=self.s.id, kind="heat"), 400)
        self.call(
            "sensors", dict(zone=self.z.pk, metric="soil", code="XX", name="Почва"), 403
        )
        self.assertEqual(
            self.client.get("/api/v1/readings/", {"sensor": self.s.id}).data["count"], 0
        )
        self.call("alerts/" + str(Alert.objects.get().pk) + "/acknowledge", status=404)
        g = self.call("greenhouses", dict(name="Северная"), 201)
        z = self.call(
            "zones", dict(greenhouse=g["id"], name="А", crop="Перец", position=1), 201
        )
        self.call(
            "sensors",
            dict(zone=z["id"], metric="soil", code="T", name="Влажность"),
            201,
        )
        self.login("operator")
        self.client.credentials(HTTP_X_ORGANIZATION="42")
        self.call("overview", method="get", status=403)

    def test_position(self):
        body = dict(metric="temperature", zone=self.z.pk, name="Ещё один", code="T2")
        self.call("sensors", body, 400)
        self.call("sensors", dict(body, x=101), 400)
        self.call("sensors", dict(body, x=10), 201)
        self.call(self.path, dict(x=10), 400, "patch")

    def test_share_user(self):
        from core.models import Organization, Membership

        org = Organization.objects.create(name="Вторая")
        Membership.objects.create(
            organization=org, user=self.users["admin"], role="admin"
        )
        self.client.credentials(HTTP_X_ORGANIZATION=str(org.id))
        data = dict(username="operator", role="observer")
        self.call("users/link", data, 201)
        self.call("users/link", data, 409)
        self.login("operator")
        self.assertEqual(self.call("auth/me", method="get")["role"], "observer")
        self.call("users/link", dict(username="observer", role="admin"), 403)
        self.client.credentials(HTTP_X_ORGANIZATION="1")
        self.assertEqual(self.call("auth/me", method="get")["role"], "operator")

    def test_channels(self):
        from core.models import Channel
        from core.iot.ingest import accept

        g = self.call(
            "gateways", dict(protocol="mqtt", name="Шлюз", emulated=True), 201
        )
        body = dict(
            name="Термометр", gateway=g["id"], metric="temperature", address="auto"
        )
        cid = self.call("channels", body, 201)["id"]
        self.login("operator")
        self.call("gateways", status=403, method="get")
        self.call("channels", body, 403)
        self.call("channels/" + str(cid), dict(name="X"), 403, "patch")
        self.call(self.path, dict(channel=cid, x=5, y=12), method="patch")
        c = Channel.objects.get(pk=cid)
        t = now()
        data = {"value": 24, "at": t.isoformat()}
        self.assertFalse(accept(c, dict(data, unit="ppm"), t))
        self.assertTrue(accept(c, dict(data, unit="°C"), t))
        self.assertFalse(accept(c, data, t))
        self.call(self.path, dict(x=12), method="patch")
        self.assertFalse(accept(c, dict(value=26), t))
        self.assertEqual(Reading.objects.get().x, 5)
        tick(self.s.id)
        self.assertEqual(Reading.objects.count(), 1)

    def test_emulated_batch(self):
        from core.models import Channel
        from core.iot.batch import store_batch

        g = self.call("gateways", dict(protocol="mqtt", name="A", emulated=True), 201)
        cid = self.call(
            "channels",
            dict(gateway=g["id"], metric="temperature", name="A", address="auto"),
            201,
        )["id"]
        self.call(self.path, dict(channel=cid), method="patch")
        c = Channel.objects.get(pk=cid)

        def batch(v, at):
            return store_batch([(c, {"value": v}, at)])

        t = now()
        self.assertEqual(batch(25, t), [True])
        self.assertEqual(batch(25, t), [False])
        self.assertEqual(batch(34, now()), [True])
        self.assertEqual(Alert.objects.get().extreme, 34)
        self.assertEqual(batch(23, now()), [True])
        self.assertEqual(Alert.objects.get().reason, "normal")
        t = now()
        self.call(self.path, dict(x=12), method="patch")
        self.assertEqual(batch(24, t), [False])
        self.assertEqual(Reading.objects.count(), 3)

    def test_webhook_secret(self):
        from core.models import Gateway
        from core.views.resources.connections import secret

        key = "test-only-credential"
        g = self.call(
            "gateways", dict(name="Входящий", protocol="webhook", password=key), 201
        )
        self.assertNotIn(key, str(g))
        stored = Gateway.objects.get(pk=g["id"])
        self.assertNotIn(key, stored.credential)
        self.assertEqual(secret(stored), key)

    def test_local_warning(self):
        t = now()
        for i in range(3):
            s = Sensor.objects.create(
                organization_id=1,
                code=f"pt{i}",
                metric="temperature",
                zone=self.z,
                name="Датчик",
                x=i * 40,
                y=10,
            )
            Threshold.objects.create(sensor=s, low=18, high=30)
            Threshold.objects.filter(sensor=s).update(
                updated_at=t - timedelta(minutes=2)
            )
            for n in range(15):
                record(
                    s.pk,
                    20 if i == 0 and n >= 12 else 24,
                    t - timedelta(seconds=5 * (14 - n)),
                )
        url = "/api/v1/map/"
        params = {"greenhouse": self.z.greenhouse_id, "metric": "temperature"}
        pts = self.client.get(url, params).data
        self.assertEqual([p["code"] for p in pts if p["warning"]], ["pt0"])
        self.assertEqual(next(p for p in pts if p["code"] == "pt0")["delta"], -4)
        self.assertFalse(Alert.objects.exists())
        Reading.objects.filter(at__gte=t - timedelta(seconds=11)).update(value=20)
        self.assertFalse(any(p["warning"] for p in self.client.get(url, params).data))

    def test_workspace(self):
        path = f"workspace/{self.z.greenhouse_id}"
        plan = self.call(path, method="get")["plan"]
        plan["openings"] = [
            dict(id="d", kind="window", name="Окно", a=[100, 30], b=[180, 30])
        ]
        body = dict(action="publish", plan=plan, revision=0)
        self.login("operator")
        self.call(path, body, 403)
        self.login("admin")
        self.call(path, body)
        self.call(path, body, 409)
        self.run_heat()
        self.login("operator")
        self.call(path, dict(action="manual", key="d", value=True, revision=1))
        self.assertTrue(self.call(path, method="get")["states"]["d"]["value"])
        move = dict(
            ids=[self.s.id],
            point=[200, 200],
            zone=self.z.id,
            revision=1,
            action="correct",
        )
        self.call(path, dict(move, point=[0, 0]), 400)
        self.call(path, move)
        self.assertTrue(Alert.objects.filter(ended_at=None).exists())
        move.update(action="move", revision=2, point=[300, 300])
        self.call(path, move, 409)
        self.call(
            path, dict(move, confirm=self.call(path, dict(move, action="preview")))
        )
        self.assertEqual(Alert.objects.get().reason, "moved")
        self.login("observer")
        self.call(path, move, 403)
        self.login("admin")
        self.call(
            path,
            dict(
                action="profile", metric="temperature", zone=self.z.id, range=[19, 29]
            ),
        )
        self.assertEqual(Threshold.objects.get().low, 18)
        self.call(
            path,
            dict(
                action="reset", metric="temperature", zone=self.z.id, sensor=self.s.id
            ),
        )
        self.assertEqual(Threshold.objects.get().low, 19)
        self.call(
            path,
            dict(
                action="override", metric="temperature", zone=self.z.id, range=[21, 29]
            ),
        )
        self.assertEqual(Threshold.objects.get().low, 21)

    def test_barrier(self):
        from core.services.geometry import default_plan, route
        from math import isinf

        plan = default_plan([self.z])
        plan["walls"] = [[[400, 30], [400, 570]]]
        self.assertTrue(isinf(route(plan, [100, 100], [600, 100], [])))
        self.assertEqual(
            route(plan, [100, 100], [600, 100], [dict(a=[400, 70], b=[400, 130])]), 500
        )

    def test_contact_and_geometry(self):
        from core.models import Gateway, Channel
        from core.iot.ingest import accept
        from core.views.workspace import states
        from core.services.geometry import default_plan

        h = self.z.greenhouse
        path = f"workspace/{h.id}"
        plan = default_plan([self.z])
        plan["openings"] = [
            dict(id="abc", name="Фрамуга", kind="window", a=[52, 30], b=[100, 30])
        ]
        self.call(path, dict(action="publish", revision=0, plan=plan))
        g = Gateway.objects.create(
            organization_id=1,
            name="Шлюз",
            protocol="mqtt",
            endpoint="mqtt://broker:1883",
        )
        ch = Channel.objects.create(
            gateway=g, metric="contact", name="Дверь", address="window"
        )
        self.call(path, dict(action="bind", key="abc", channel=ch.id, revision=1))
        self.assertIsNone(states(h)["abc"]["value"])
        self.assertTrue(accept(ch, {"value": True}, now()))
        self.assertTrue(states(h)["abc"]["value"])
        self.call(path, dict(action="manual", key="abc", value=False, revision=1), 400)
        Channel.objects.filter(id=ch.id).update(last_at=now() - timedelta(minutes=5))
        self.assertIsNone(states(h)["abc"]["value"])
        self.call(path, dict(action="manual", key="abc", value=False, revision=1))
        self.assertFalse(states(h)["abc"]["value"])
        self.assertTrue(accept(ch, {"value": 1}, now()))
        self.assertTrue(states(h)["abc"]["value"])
        self.assertFalse(accept(ch, {"value": 2}, now()))
        plan["zones"][str(self.z.pk)] = [[50, 30], [160, 30], [160, 90]]
        self.call(path, dict(action="draft", revision=1, plan=plan))
        self.call(path, dict(action="publish", revision=1, plan=plan), 400)
        self.call(path, dict(action="discard", revision=1))
        self.assertFalse(self.call(path, method="get")["draft"])

    def test_microclimate_by_location(self):
        from core.services.simulation import climate_fraction
        from core.services.geometry import default_plan
        from core.models import LIMITS

        plan = default_plan([self.z])
        s = self.s
        for metric in LIMITS:
            s.metric = metric
            field = []
            for p in ([140, 95], [860, 95], [500, 300], [140, 505], [860, 505]):
                s.point = p
                a = climate_fraction(s, 7000, plan)
                field.append(a)
                self.assertEqual(a, climate_fraction(s, 7000, plan))
                self.assertLess(abs(a - climate_fraction(s, 7005, plan)), 0.02)
            self.assertGreater(max(field) - min(field), 0.1)
            s.breeze = 1
            changed = climate_fraction(s, 7000, plan)
            if metric in ("temperature", "air", "co2"):
                self.assertLess(changed, field[-1])
            else:
                self.assertEqual(changed, field[-1])
            s.breeze = 0

    def test_expanded_canvas(self):
        from core.services.geometry import rectangle, valid_point

        path = f"workspace/{self.z.greenhouse_id}"
        plan = self.call(path, method="get")["plan"]
        plan["outline"] = rectangle(-1600, -900, 4200, 3000)
        plan["zones"][str(self.z.id)] = plan["outline"]
        plan["walls"] = [[[-1100, 100], [-1000, 700]]]
        plan["openings"] = [
            dict(id="w", name="Окно", kind="window", a=[1600, -900], b=[1700, -900])
        ]
        data = dict(
            plan=plan,
            revision=0,
            placements={str(self.s.id): dict(point=[-800, 1200], zone=self.z.id)},
        )
        self.call(path, dict(data, action="draft"))
        self.assertEqual(self.call(path, method="get")["draft"]["plan"], plan)
        self.call(path, dict(data, action="publish"))
        result = self.call(path, method="get")
        self.assertEqual(result["points"][str(self.s.id)], [-800, 1200])
        self.assertEqual(result["plan"], plan)
        move = dict(ids=[self.s.id], zone=self.z.id, revision=1, action="correct")
        self.call(path, dict(move, point=[-1700, 0]), 400)
        self.call(path, dict(move, point=[1800, -220]))
        for bad in (float("nan"), float("inf"), True, 10**400):
            self.assertFalse(valid_point([bad, 0]))
