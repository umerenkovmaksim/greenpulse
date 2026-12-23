"""Приём пакетов и опрос подключений. Имитаторы используют отдельные сетевые сокеты."""

import asyncio
import json
import ssl
import hmac
import logging
from collections import defaultdict
from urllib.parse import urlsplit
from functools import partial
import aiomqtt
import aiocoap
import aiohttp
from aiohttp import web
from aiocoap import resource
from asyncua import Server, Client, ua
from django.utils.timezone import now
from core.views.resources.connections import secret, MQTT, PUSH
from .ingest import snapshot, emit_values, fault
from .batch import Collector
from . import modbus

log = logging.getLogger(__name__)


class CoapPoint(resource.Resource):
    def __init__(self, store, key):
        super().__init__()
        self.store, self.key = store, key

    async def render_get(self, request):
        if self.key not in self.store:
            return aiocoap.Message(code=aiocoap.NOT_FOUND)
        return aiocoap.Message(payload=json.dumps(self.store[self.key]).encode())


def packet(c, v, at):
    value = v
    for part in reversed(c.field.split(".")):
        value = {part: value}
    from .ingest import UNITS

    return dict(value, at=at.isoformat(), metric=c.metric, unit=UNITS[c.metric])


def mqtt_client(g):
    u = urlsplit(g.endpoint)
    tls = u.scheme == "mqtts"
    return aiomqtt.Client(
        hostname=u.hostname,
        port=u.port or (8883 if tls else 1883),
        username=g.username or None,
        password=secret(g) or None,
        tls_context=ssl.create_default_context() if tls else None,
        timeout=4,
    )


async def subscribe(channels, deliver):
    topics = defaultdict(list)
    for c in channels:
        topics[c.address].append(c)
    while True:
        try:
            async with mqtt_client(channels[0].gateway) as client:
                for topic in topics:
                    await client.subscribe(topic, qos=1)
                async for message in client.messages:
                    if message.retain:
                        continue
                    for c in topics[str(message.topic)]:
                        try:
                            raw = message.payload
                            if len(raw) > 65536:
                                raise ValueError()
                            await deliver(c, json.loads(raw), now())
                        except (TypeError, ValueError, UnicodeError):
                            await fault(c, "Некорректный MQTT-пакет")
        except Exception as e:
            log.warning("MQTT %s: %s", channels[0].gateway_id, type(e).__name__)
            for c in channels:
                await fault(c, "Нет связи с брокером")
            await asyncio.sleep(3)


class Stand:
    def __init__(self):
        self.collector = Collector()
        self.payloads = {}
        self.registers = {}
        self.nodes = {}
        self.hooks = {}
        self.listeners = {}
        self.wire = resource.Site()
        self.routes = set()

    async def http_get(self, request):
        data = self.payloads.get(request.match_info["key"])
        if not data:
            raise web.HTTPNotFound()
        return web.json_response(data)

    async def webhook(self, request):
        channels = self.hooks.get(
            (request.match_info["gateway"], request.match_info["key"]), []
        )
        if not channels:
            raise web.HTTPNotFound()
        expected = secret(channels[0].gateway)
        if not expected or not hmac.compare_digest(
            request.headers.get("Authorization", "").encode(),
            ("Bearer " + expected).encode(),
        ):
            raise web.HTTPUnauthorized()
        try:
            data = await request.json()
        except ValueError:
            raise web.HTTPBadRequest() from None
        valid = [
            await self.collector.deliver(c, data, now(), confirm=True) for c in channels
        ]
        return web.json_response(
            {"accepted": sum(valid)}, status=202 if any(valid) else 422
        )

    async def serve(self):
        app = web.Application(client_max_size=65536)
        app.router.add_get("/{key}", self.http_get)
        app.router.add_post("/ingest/{gateway}/{key}", self.webhook)
        self.runner = web.AppRunner(app, access_log=None)
        await self.runner.setup()
        await web.TCPSite(self.runner, "0.0.0.0", 9080).start()
        self.tcp = await asyncio.start_server(
            partial(modbus.server, values=self.registers), "127.0.0.1", 1502
        )
        self.serial = modbus.virtual_port(self.registers)
        self.coap = await aiocoap.Context.create_server_context(
            self.wire, bind=("127.0.0.1", 5683), transports=["udp6"]
        )
        self.coap_client = await aiocoap.Context.create_client_context(
            transports=["udp6"]
        )
        self.opc = Server()
        await self.opc.init()
        self.opc.set_endpoint("opc.tcp://127.0.0.1:4840/greenpulse/")
        self.opc.set_security_policy([ua.SecurityPolicyType.NoSecurity])
        await self.opc.register_namespace("urn:greenpulse:stand")
        await self.opc.start()
        self.http = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8))

    def refresh(self, groups):
        hooks = defaultdict(list)
        listeners = {}
        for gid, items in groups.items():
            g = items[0].gateway
            if g.protocol in PUSH:
                for c in items:
                    hooks[str(gid), c.address].append(c)
            if g.protocol in MQTT:
                key = gid, g.updated_at, tuple((c.id, c.updated_at) for c in items)
                listeners[key] = self.listeners.get(key) or asyncio.create_task(
                    subscribe(items, self.collector.deliver)
                )
        self.hooks = hooks
        for key, task in self.listeners.items():
            if key not in listeners:
                task.cancel()
        self.listeners = listeners

    async def simulate(self, items, at):
        values = await emit_values(at)
        self.payloads.clear()
        self.registers.clear()
        pushes = []
        mqtt = {}
        for c in items:
            if not c.gateway.emulated:
                continue
            k = c.gateway.protocol
            v = values.get(c.id)
            if k == "opc":
                if c.id not in self.nodes:
                    self.nodes[
                        c.id
                    ] = await self.opc.nodes.objects.add_variable_with_id(
                        ua.NodeId.from_string(c.address),
                        ua.QualifiedName(c.name, 2),
                        ua.Variant(float("nan"), ua.VariantType.Double),
                    )
                await self.nodes[c.id].write_value(
                    float(v) if v is not None else float("nan")
                )
            if v is None:
                continue
            data = packet(c, v, at)
            if k in MQTT:
                mqtt[c.address] = json.dumps(data)
            elif k in PUSH:
                pushes.append(self.send(c, data))
            elif k in ["tcp", "rtu"]:
                self.registers[int(c.address.split(":")[1])] = v
            elif k in ["coap", "http"]:
                self.payloads[c.address] = data
                if k == "coap" and c.address not in self.routes:
                    self.wire.add_resource(
                        [c.address], CoapPoint(self.payloads, c.address)
                    )
                    self.routes.add(c.address)
        if mqtt:
            pushes.append(self.publish(mqtt))
        return pushes

    async def publish(self, packets):
        async with aiomqtt.Client(hostname="broker", timeout=3) as client:
            for topic, packet_data in packets.items():
                await client.publish(topic, packet_data, qos=1)

    async def send(self, c, data):
        async with self.http.post(
            f"http://127.0.0.1:9080/ingest/{c.gateway_id}/{c.address}",
            json=data,
            headers={"Authorization": "Bearer " + secret(c.gateway)},
        ) as response:
            response.raise_for_status()

    async def read(self, c):
        g = c.gateway
        u = urlsplit(g.endpoint)
        path = g.endpoint.rstrip("/") + "/" + c.address.lstrip("/")
        if g.protocol == "http":
            auth = {}
            if g.username:
                auth["auth"] = aiohttp.BasicAuth(g.username, secret(g))
            elif g.credential:
                auth["headers"] = {"Authorization": "Bearer " + secret(g)}
            async with self.http.get(path, allow_redirects=False, **auth) as r:
                if r.status != 200:
                    raise ValueError()
                raw = bytearray()
                async for chunk in r.content.iter_chunked(8192):
                    raw.extend(chunk)
                    if len(raw) > 65536:
                        raise ValueError()
                return json.loads(raw)
        if g.protocol == "tcp":
            return await modbus.tcp(u.hostname, u.port or 502, c.address)
        if g.protocol == "rtu":
            return await asyncio.to_thread(
                modbus.rtu, self.serial if g.emulated else g.endpoint, c.address
            )
        if g.protocol == "coap":
            req = aiocoap.Message(code=aiocoap.GET, uri=path)
            res = await self.coap_client.request(req).response
            if not res.code.is_successful():
                raise ValueError()
            return json.loads(res.payload)
        raise ValueError()

    async def sample(self, c, at, opc=None):
        try:
            async with asyncio.timeout(3):
                value = (
                    await opc.get_node(ua.NodeId.from_string(c.address)).read_value()
                    if opc
                    else await self.read(c)
                )
            await self.collector.deliver(c, value, at)
        except Exception as e:
            await fault(c, "Ошибка чтения · " + type(e).__name__[:45])

    async def poll(self, items, at):
        g = items[0].gateway
        try:
            if g.protocol == "opc":
                client = Client(g.endpoint, timeout=3)
                if g.username:
                    client.set_user(g.username)
                    client.set_password(secret(g))
                async with client:
                    for c in items:
                        await self.sample(c, at, client)
            elif g.protocol == "rtu":
                for c in items:
                    await self.sample(c, at)
            else:
                await asyncio.gather(*(self.sample(c, at) for c in items))
        except Exception as e:
            for c in items:
                await fault(c, "Подключение недоступно · " + type(e).__name__[:45])

    async def run(self):
        logging.getLogger("asyncua").setLevel(logging.ERROR)
        await self.serve()
        polls = {}
        while True:
            started = asyncio.get_running_loop().time()
            items = await snapshot()
            groups = defaultdict(list)
            for c in items:
                groups[c.gateway_id].append(c)
            self.refresh(groups)
            at = now()
            pushes = await self.simulate(items, at)
            # Не задерживаем другие источники из-за медленной линии или OPC-сервера.
            for gid, task in list(polls.items()):
                if task.done():
                    if not task.cancelled() and task.exception():
                        log.warning("Ошибка опроса шлюза %s", gid)
                    del polls[gid]
            for gid, channels in groups.items():
                if gid not in polls and channels[0].gateway.protocol not in MQTT | PUSH:
                    polls[gid] = asyncio.create_task(self.poll(channels, at))
            results = await asyncio.gather(*pushes, return_exceptions=True)
            for r in results:
                if isinstance(r, Exception):
                    log.warning("Ошибка отправки: %s", type(r).__name__)
            await asyncio.sleep(
                max(0.1, 5 - (asyncio.get_running_loop().time() - started))
            )
