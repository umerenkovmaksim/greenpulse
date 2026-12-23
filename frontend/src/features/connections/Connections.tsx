import { useState, type FormEvent } from "react";
import {
  Cable,
  Network,
  Plus,
  RefreshCw,
  Power,
  Trash2,
  Pencil,
  Radio,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import {
  api,
  client,
  change,
  useApp,
  useAll,
  metrics as baseMetrics,
  fmt,
  time,
  units as baseUnits,
  type Metric,
} from "../../lib/api";
import { useEditor, type Field } from "../management/Management";
const metrics = { ...baseMetrics, contact: "Открытие · 0 / 1" };
const units = { ...baseUnits, contact: "" };
const protocols = {
  mqtt: "MQTT",
  http: "HTTP / REST",
  webhook: "Webhook",
  tcp: "Modbus TCP",
  rtu: "Modbus RTU",
  opc: "OPC UA",
  coap: "CoAP",
  zigbee: "Zigbee2MQTT",
  lora: "LoRaWAN",
  ble: "Bluetooth LE",
};
type Proto = keyof typeof protocols;
type Gateway = {
  id: number;
  name: string;
  protocol: Proto;
  endpoint: string;
  username: string;
  emulated: boolean;
  enabled: boolean;
  secured: boolean;
};
export type Channel = {
  id: number;
  name: string;
  protocol: Proto;
  gateway: number;
  gateway_name: string;
  emulated: boolean;
  sensor: number | null;
  address: string;
  metric: Metric | "contact";
  field: string;
  scale: number;
  offset: number;
  timeout: number;
  connected: boolean;
  last_value: number | null;
  last_at: string;
  error: string;
};
const examples: Record<Proto, string> = {
  mqtt: "mqtts://host:8883",
  http: "https://host",
  tcp: "tcp://host:502",
  rtu: "/dev/ttyUSB0",
  opc: "opc.tcp://host:4840",
  coap: "coap://host:5683",
  zigbee: "mqtt://host:1883",
  ble: "mqtt://host:1883",
  webhook: "",
  lora: "",
};
const addressName: Record<Proto, string> = {
  mqtt: "Топик · greenhouse/temperature",
  http: "Путь · /api/temperature",
  tcp: "Устройство:регистр:тип · 1:0:f32",
  rtu: "Устройство:регистр:тип · 1:0:f32",
  opc: "NodeId · ns=2;s=Temperature",
  coap: "Путь · /temp",
  zigbee: "Топик · zigbee2mqtt/device",
  ble: "Топик · ble/device",
  webhook: "Код отправителя",
  lora: "ID устройства",
};
function Setup({
  gateway,
  close,
  saved,
}: {
  gateway?: Gateway;
  close: () => void;
  saved: (id: number) => void;
}) {
  const [proto, setProto] = useState<Proto>(gateway?.protocol || "mqtt");
  const [virtual, simulate] = useState(gateway?.emulated ?? true);
  const [error, setError] = useState(""),
    [busy, lock] = useState(false);
  const push = proto === "lora" || proto === "webhook";
  const credentials = ["mqtt", "http", "zigbee", "ble", "opc"].includes(proto);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data: Record<string, unknown> = Object.fromEntries(
      new FormData(e.currentTarget),
    );
    if (!gateway) {
      data.protocol = proto;
      data.emulated = virtual;
    }
    if (!data.password) delete data.password;
    lock(true);
    try {
      const result = await api<Gateway>(
        "gateways/" + (gateway ? gateway.id + "/" : ""),
        gateway ? "PATCH" : "POST",
        data,
      );
      await client.invalidateQueries();
      saved(result.id);
      close();
      toast.success("Настройки подключения сохранены");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="overflow-auto max-h-[92dvh]">
        <DialogTitle>
          {gateway ? "Настройки подключения" : "Новое подключение"}
        </DialogTitle>
        <DialogDescription>
          Одно подключение может обслуживать несколько датчиков.
        </DialogDescription>
        <form onSubmit={submit} className="editor">
          <label>
            Название
            <Input
              name="name"
              autoFocus
              defaultValue={gateway?.name}
              placeholder="Например, северный корпус"
              required
            />
          </label>
          <label>
            Протокол
            <select
              disabled={!!gateway}
              value={proto}
              onChange={(e) => setProto(e.target.value as Proto)}
            >
              {Object.entries(protocols).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Оборудование
            <select
              disabled={!!gateway}
              value={virtual ? "virtual" : "outside"}
              onChange={(e) => simulate(e.target.value === "virtual")}
            >
              <option value="virtual">Эмулятор стенда</option>
              <option value="outside">Внешний источник</option>
            </select>
          </label>
          {virtual ? (
            <p className="helper">
              Стенд автоматически назначит адрес. После сохранения создайте
              канал и проверьте первое измерение.
            </p>
          ) : (
            <>
              {push ? (
                <p className="helper">
                  Отправляйте JSON через POST на адрес канала с заголовком
                  Authorization: Bearer и вашим токеном.
                </p>
              ) : (
                <label>
                  {proto === "rtu" ? "Порт · 9600 8N1" : "Адрес сервера"}
                  <Input
                    name="endpoint"
                    required
                    placeholder={examples[proto]}
                    defaultValue={gateway?.endpoint}
                  />
                  <small>
                    Сервер или порт должен быть разрешён в настройках стенда.
                  </small>
                </label>
              )}
              {credentials && (
                <label>
                  Пользователь
                  <Input name="username" defaultValue={gateway?.username} />
                </label>
              )}
              {(credentials || push) && (
                <label>
                  {push ? "Токен от 16 символов" : "Пароль или токен"}
                  <Input
                    type="password"
                    autoComplete="new-password"
                    name="password"
                    minLength={push ? 16 : 1}
                    required={push && !gateway}
                    placeholder={
                      gateway?.secured ? "Оставьте пустым для сохранения" : ""
                    }
                  />
                </label>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <Button disabled={busy}>Сохранить</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function state(c: Channel) {
  if (!c.connected) return "Отключено";
  if (c.error) return c.error;
  if (!c.last_at) return "Ожидание данных";
  if (Date.now() - Date.parse(c.last_at) >= c.timeout * 1000)
    return "Нет связи";
  return "На связи";
}
export function Connections() {
  const { admin } = useApp();
  const [selected, select] = useState(0),
    [form, open] = useState<Gateway | null | undefined>();
  const [query, filter] = useState("");
  const { edit, dialog } = useEditor();
  const channels = useAll<Channel>("channels/", 5000);
  const gateways = useAll<Gateway>(admin ? "gateways/" : "channels/", 10000);
  const list = admin
    ? gateways
    : Array.from(
        new Map(
          channels.map((c) => [
            c.gateway,
            {
              id: c.gateway,
              name: c.gateway_name,
              protocol: c.protocol,
              enabled: c.connected,
              emulated: c.emulated,
              endpoint: "",
            } as Gateway,
          ]),
        ).values(),
      );
  const g = list.find((v) => v.id === selected) || list[0];
  const subset = channels.filter(
    (c) =>
      c.gateway === g?.id &&
      [c.name, c.address, metrics[c.metric]]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  function channel(c?: Channel) {
    const fields: Field[] = [
      ["name", "Название канала", c?.name],
      ["gateway", "Подключение", g.id, { [g.id]: g.name }],
      [
        "metric",
        "Показатель",
        c?.metric,
        c ? { [c.metric]: metrics[c.metric] } : metrics,
      ],
    ];
    if (!g.emulated) {
      fields.push(["address", addressName[g.protocol], c?.address]);
      if (!["tcp", "rtu", "opc"].includes(g.protocol))
        fields.push([
          "field",
          "Поле JSON · вложенность через точку",
          c?.field ||
            (g.protocol === "lora"
              ? "uplink_message.decoded_payload.temperature"
              : "value"),
        ]);
      fields.push(
        ["scale", "Множитель", c?.scale ?? 1, "number"],
        ["offset", "Смещение", c?.offset ?? 0, "number"],
      );
    } else if (!c)
      fields.push([
        "address",
        "Адрес",
        "auto",
        { auto: "Назначить автоматически" },
      ]);
    fields.push(["timeout", "Тайм-аут, с", c?.timeout || 15, "number"]);
    edit({
      path: "channels/" + (c ? c.id + "/" : ""),
      title: c ? "Настроить канал" : "Новый канал",
      method: c ? "PATCH" : "POST",
      fields,
      note: "После сохранения стенд начнёт принимать показания. Проверьте значение и привяжите канал в разделе «Датчики».",
    });
  }
  async function check(c: Channel) {
    try {
      const r = await api<{
        ok: boolean;
        value: number;
        error: string;
        at: string;
      }>("channels/" + c.id + "/check/");
      if (r.ok)
        toast.success(
          c.name +
            " · " +
            fmt(r.value) +
            " " +
            units[c.metric] +
            " · " +
            time(r.at),
        );
      else toast.error(r.error);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return (
    <>
      <div className="row heading">
        <div>
          <h1>Подключения</h1>
          <p>Источники измерений и состояние каналов</p>
        </div>
        {admin && (
          <Button onClick={() => open(null)}>
            <Plus />
            Новое подключение
          </Button>
        )}
      </div>
      {!g ? (
        <section className="panel start-panel">
          <Network />
          <h2>Пока нет подключений</h2>
          <p>
            {admin
              ? "Добавьте виртуальный шлюз или укажите адрес оборудования."
              : "Доступные каналы появятся здесь после настройки администратором."}
          </p>
        </section>
      ) : (
        <div className="gateway-layout">
          <section className="panel gateway-menu">
            {list.map((item) => (
              <button
                key={item.id}
                aria-pressed={g.id === item.id}
                onClick={() => {
                  select(item.id);
                  filter("");
                }}
              >
                <Network />
                <span>
                  <b>{item.name}</b>
                  <small>
                    {item.enabled ? protocols[item.protocol] : "Приостановлено"}{" "}
                    · {channels.filter((c) => c.gateway === item.id).length}{" "}
                    кан.
                  </small>
                </span>
              </button>
            ))}
          </section>
          <section className="panel list">
            <div className="row">
              <h2>
                <Cable />
                {g.name}
              </h2>
              <span className="pill">
                {g.emulated ? "Эмулятор" : "Внешний источник"}
              </span>
            </div>
            <p>
              {protocols[g.protocol]} {g.endpoint && " · " + g.endpoint}
            </p>
            {admin && (
              <div className="tools">
                <Button onClick={() => channel()}>
                  <Plus />
                  Канал
                </Button>
                <Button variant="outline" onClick={() => open(g)}>
                  <Pencil />
                  Настроить
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    change("gateways/" + g.id + "/", "PATCH", {
                      enabled: !g.enabled,
                    })
                  }
                >
                  <Power />
                  {g.enabled ? "Приостановить" : "Включить"}
                </Button>
                {admin && !g.emulated && (
                  <button
                    className="icon"
                    aria-label="Удалить подключение"
                    onClick={() =>
                      edit({
                        title: "Удалить подключение?",
                        note: "Сначала удалите каналы.",
                        path: "gateways/" + g.id + "/",
                        method: "DELETE",
                      })
                    }
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            )}
            <div className="row channel-title">
              <h2>Каналы</h2>
              <Input
                value={query}
                onChange={(e) => filter(e.target.value)}
                placeholder="Поиск по каналам"
              />
            </div>
            {subset.map((c) => (
              <div key={c.id} className="item channel">
                <div>
                  <b>{c.name}</b>
                  <small>
                    {metrics[c.metric]} ·{" "}
                    {c.sensor ? "Датчик №" + c.sensor : "Свободен"}
                  </small>
                  <small>
                    {["webhook", "lora"].includes(c.protocol)
                      ? "/ingest/" + c.gateway + "/" + c.address
                      : c.address}
                  </small>
                </div>
                <div>
                  <b>
                    {fmt(c.last_value)} {units[c.metric]}
                  </b>
                  <small>{time(c.last_at)}</small>
                </div>
                <span
                  className={"pill " + (state(c) === "На связи" ? "" : "amber")}
                >
                  {state(c)}
                </span>
                <div className="tools">
                  <button
                    className="icon"
                    title="Проверить приём"
                    aria-label="Проверить приём"
                    onClick={() => check(c)}
                  >
                    <RefreshCw />
                  </button>
                  {admin && !c.sensor && (
                    <>
                      <button
                        className="icon"
                        aria-label="Изменить канал"
                        onClick={() => channel(c)}
                      >
                        <Pencil />
                      </button>
                      {!c.emulated && (
                        <button
                          className="icon"
                          aria-label="Удалить канал"
                          onClick={() =>
                            edit({
                              title: "Удалить канал?",
                              path: "channels/" + c.id + "/",
                              method: "DELETE",
                              note: c.name,
                            })
                          }
                        >
                          <Trash2 />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
            {!subset.length && (
              <div className="empty">
                <Radio />
                {query ? "Нет совпадений" : "Нет каналов"}
              </div>
            )}
            <Link className="link" to="/sensors">
              Перейти к датчикам <ArrowRight />
            </Link>
          </section>
        </div>
      )}
      {form !== undefined && (
        <Setup
          gateway={form || undefined}
          close={() => open(undefined)}
          saved={(id) => {
            select(id);
            filter("");
          }}
        />
      )}
      {dialog}
    </>
  );
}
