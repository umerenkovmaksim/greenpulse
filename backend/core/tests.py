from datetime import timedelta
from django.test import TransactionTestCase
from django.contrib.auth.models import User, Group
from django.utils.timezone import now
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError
from .models import Sensor, Greenhouse, Zone, Threshold, Reading, Alert
from .monitoring import record, check_signal
from .simulation import tick


class GreenhouseTest(TransactionTestCase):
    def setUp(self):
        from .models import Organization, Membership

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
        self.login("operator")
        self.call(self.path + "/threshold", {"low": 12}, 403, "patch")
        self.call(self.path, {"threshold": {"low": 12}}, 403, "patch")
        self.call("simulation/runs", {}, 403)
        self.call("users", status=403, method="get")
        self.call(
            "sensors", dict(metric="soil", zone=self.z.pk, name="Почва", code="S"), 201
        )
        self.login("admin")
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
        from .monitoring import acknowledge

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
