import { useSearchParams } from "react-router-dom";
import { useState, useRef, useEffect, type ReactNode } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  Play,
  Square,
  Power,
  House as Home,
  SlidersHorizontal,
  Radio,
  Flame,
  Wind,
  Droplets,
  WifiOff,
  ArrowRight,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "./ui/sheet";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
  TableCell,
} from "./ui/table";
import {
  api,
  change,
  client,
  useApp,
  useAll,
  useGet,
  roles,
  metrics,
  units,
  fmt,
  time,
  scenarios,
  kinds,
  type User,
  type Zone,
  type House,
  type Page,
  type Sensor,
  type Run,
} from "./api";
import { Events, Plot, Pager } from "./History";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
type Choices = Record<string, string>;
const options = (items: { id: number; name: string }[]) =>
  Object.fromEntries(items.map((x) => [x.id, x.name]));
function Filter({
  title,
  data,
  value,
  onChange,
}: {
  title: string;
  data: Choices;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label={title}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{title}</option>
      {Object.entries(data).map(([v, k]) => (
        <option key={v} value={v}>
          {k}
        </option>
      ))}
    </select>
  );
}
export type Field = [
  string,
  string,
  string | number | undefined,
  (Choices | string)?,
];
type FormSpec = {
  title: string;
  path: string;
  method?: string;
  fields?: Field[];
  note?: string;
  channelTypes?: Record<string, string>;
  after?: () => void;
};
export function useEditor() {
  const [metric, filterChannels] = useState("");
  const [spec, open] = useState<FormSpec>();
  const [error, setError] = useState(""),
    [bad, mark] = useState(""),
    [busy, setBusy] = useState(false);
  const focus = useRef<HTMLElement | null>(null);
  function edit(s: FormSpec) {
    focus.current = document.activeElement as HTMLElement;
    setError("");
    mark("");
    filterChannels(
      String(s.fields?.find(([key]) => key === "metric")?.[2] || "temperature"),
    );
    open(s);
  }
  function close() {
    open(undefined);
    setTimeout(() => focus.current?.focus(), 80);
  }
  const dialog = spec && (
    <Dialog open onOpenChange={close}>
      <DialogContent className="overflow-auto max-h-[92dvh]">
        <DialogTitle>{spec.title}</DialogTitle>
        <DialogDescription>
          {spec.note || "Заполните поля и сохраните изменения."}
        </DialogDescription>
        <form
          className="editor"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data: Record<string, unknown> = Object.fromEntries(
              new FormData(form),
            );
            for (const k of ["enabled", "is_active"])
              if (k in data) data[k] = data[k] === "true";
            if (data.channel === "demo") data.channel = null;
            setBusy(true);
            try {
              await api(spec.path, spec.method || "POST", data);
              await client.invalidateQueries();
              close();
              spec.after?.();
              toast.success("Изменения сохранены");
            } catch (err) {
              const ex = err as Error & { fields?: Choices };
              const key = Object.keys(ex.fields || {})[0];
              mark(key);
              setError(ex.message);
              (form.elements.namedItem(key) as HTMLElement)?.focus();
            } finally {
              setBusy(false);
            }
          }}
        >
          {spec.fields?.map(([key, title, value, type]) => (
            <label key={key}>
              {title}
              {typeof type === "object" ? (
                <select
                  name={key}
                  required
                  key={key === "channel" ? metric : key}
                  onChange={
                    key === "metric"
                      ? (e) => filterChannels(e.target.value)
                      : undefined
                  }
                  defaultValue={value}
                  aria-invalid={bad === key}
                >
                  {Object.entries(type)
                    .filter(
                      ([id]) =>
                        key !== "channel" ||
                        id === "demo" ||
                        spec.channelTypes?.[id] === metric,
                    )
                    .map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                </select>
              ) : (
                <Input
                  aria-invalid={bad === key}
                  autoComplete={type === "password" ? "new-password" : "off"}
                  required={key !== "description"}
                  step={key === "position" ? 1 : "any"}
                  type={type || "text"}
                  name={key}
                  defaultValue={value}
                />
              )}
            </label>
          ))}
          {error && <p role="alert">{error}</p>}
          <div className="tools">
            <Button type="button" variant="outline" onClick={close}>
              Отмена
            </Button>
            <Button
              disabled={busy}
              variant={spec.method === "DELETE" ? "destructive" : "default"}
            >
              {spec.fields ? "Сохранить" : "Подтвердить"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
  return { edit, dialog };
}
function Head({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="row heading">
      <h1>{title}</h1>
      {children}
    </div>
  );
}
export function Facilities() {
  const { admin, houses, zones, select, choose, house: current } = useApp();
  const sensors = useAll<Sensor>("sensors/");
  const { edit, dialog } = useEditor(),
    nav = useNavigate();
  function house(h?: House) {
    edit({
      title: h ? "Изменить теплицу" : "Новая теплица",
      path: "greenhouses/" + (h ? h.id + "/" : ""),
      method: h ? "PATCH" : "POST",
      fields: [
        ["name", "Название", h?.name],
        ["description", "Описание", h?.description],
      ],
    });
  }
  function zone(h: House, z?: Zone) {
    edit({
      title: z ? "Изменить зону" : "Новая зона",
      path: "zones/" + (z ? z.id + "/" : ""),
      method: z ? "PATCH" : "POST",
      fields: [
        ["greenhouse", "Теплица", h.id, options([h])],
        ["name", "Название", z?.name],
        ["crop", "Культура", z?.crop],
        [
          "position",
          "Порядок в списке",
          z?.position ??
            Math.max(
              0,
              ...zones
                .filter((v) => v.greenhouse === h.id)
                .map((v) => v.position),
            ) + 1,
          "number",
        ],
      ],
    });
  }
  function archive(path: string, x: Zone | House) {
    edit({
      path: path + "/" + x.id + "/",
      method: "DELETE",
      title: "В архив · " + x.name,
      note: "История сохранится. Архивировать можно только пустой объект.",
    });
  }
  const all = useGet<ReturnType<typeof useApp>["live"]>("overview/", 3000).data;
  return (
    <>
      <Head title="Теплицы">
        {admin && (
          <Button onClick={() => house()}>
            <Plus />
            Теплица
          </Button>
        )}
      </Head>
      {houses
        .filter((h) => h.id === current?.id)
        .map((h) => (
          <section className="panel list" key={h.id}>
            <div className="row">
              <h2>
                <Home />
                {h.name}
              </h2>
              {admin && (
                <div className="tools">
                  <Button variant="outline" onClick={() => zone(h)}>
                    <Plus />
                    Зона
                  </Button>
                  <button
                    className="icon"
                    aria-label="Изменить теплицу"
                    onClick={() => house(h)}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon"
                    aria-label="Архивировать теплицу"
                    onClick={() => archive("greenhouses", h)}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </div>
            <p>{h.description}</p>
            {!zones.some((z) => z.greenhouse === h.id) && (
              <p className="empty">
                {admin ? "Добавьте первую зону" : "Зон пока нет"}
              </p>
            )}
            {zones
              .filter((z) => z.greenhouse === h.id)
              .sort((a, b) => a.position - b.position)
              .map((z) => {
                const n = all?.zones.find((v) => v.id === z.id)?.count;
                return (
                  <div key={z.id} className="row item">
                    <button
                      className="link"
                      onClick={() => {
                        choose(h.id);
                        select(z.id);
                        nav("/greenhouses?house=" + h.id + "&zone=" + z.id);
                      }}
                    >
                      {z.name} · {z.crop}
                      <ArrowRight />
                    </button>
                    <small>
                      Позиция {z.position} · датчиков{" "}
                      {sensors.filter((s) => s.zone === z.id).length}
                    </small>
                    <span className={"pill " + (n ? "bad" : "")}>
                      {n ? "Тревог " + n : "Без тревог"}
                    </span>
                    {admin && (
                      <div className="tools">
                        <button
                          className="icon"
                          aria-label="Изменить зону"
                          onClick={() => zone(h, z)}
                        >
                          <Pencil />
                        </button>
                        <button
                          className="icon"
                          aria-label="Архивировать зону"
                          onClick={() => archive("zones", z)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </section>
        ))}
      {dialog}
    </>
  );
}
const interrupt =
  "При отключении, переносе или снятии датчика сценарий остановится, а тревоги завершатся с указанием причины. История сохранится в прежней зоне.";
export function Devices({ local = false }: { local?: boolean }) {
  const {
    edit: manage,
    admin,
    house: chosen,
    zones: allZones,
    houses,
    all: live,
    zone,
  } = useApp();
  const house = local ? chosen : undefined;
  const zones = allZones.filter((z) => !local || z.greenhouse === house?.id);
  const navigate = useNavigate();
  const { edit, dialog } = useEditor();
  const [selected, set] = useState(0),
    [page, paginate] = useState(1),
    [hours, period] = useState(1);
  const [q, filter] = useState({
    search: "",
    zone: "",
    metric: "",
    status: "",
    archive: "",
  });
  useEffect(() => {
    filter((v) => ({ ...v, zone: "" }));
    paginate(1);
    set(0);
  }, [house?.id]);
  const list = useGet<Page<Sensor>>(
    "sensors/?" +
      new URLSearchParams({
        ...q,
        greenhouse: String(house?.id || ""),
        page: String(page),
      }),
    3000,
  ).data;
  const device = useGet<Sensor>(
    selected ? "sensors/" + selected + "/" : "",
    3000,
  ).data;
  const historyZones = useAll<Zone>("zones/?archive=all");
  function update(key: string, value: string) {
    paginate(1);
    filter({ ...q, [key]: value });
  }
  const channels = useAll<import("./Connections").Channel>("channels/");
  function form(s?: Sensor) {
    edit({
      title: s ? "Изменить датчик" : "Новый датчик",
      path: "sensors/" + (s ? s.id + "/" : "?place=auto"),
      method: s ? "PATCH" : "POST",
      channelTypes: Object.fromEntries(channels.map((c) => [c.id, c.metric])),
      note: s
        ? interrupt
        : "Датчик появится в свободной точке. Перетащите его в нужное место во вкладке «Планировка».",
      fields: [
        ["code", "Код", s?.code],
        ["name", "Название", s?.name],
        [
          "zone",
          "Зона",
          s?.zone || zone?.id,
          Object.fromEntries(
            zones
              .filter((z) => !s || z.id === s.zone)
              .map((z) => [
                z.id,
                houses.find((h) => h.id === z.greenhouse)?.name +
                  " · " +
                  z.name +
                  " · " +
                  z.crop,
              ]),
          ),
        ],
        [
          "metric",
          "Тип",
          s?.metric,
          s ? { [s.metric]: metrics[s.metric] } : metrics,
        ],
        [
          "channel",
          "Источник измерений",
          s?.channel || "demo",
          {
            demo: "Демодатчик · автоматический фон",
            ...Object.fromEntries(
              channels
                .filter(
                  (c) =>
                    c.metric !== "contact" && (!c.sensor || c.sensor === s?.id),
                )
                .map((c) => [
                  c.id,
                  c.gateway_name +
                    " / " +
                    c.name +
                    " · " +
                    (c.metric === "contact" ? "Открытие" : metrics[c.metric]),
                ]),
            ),
          },
        ],

        ["description", "Описание", s?.description],
      ],
      after: () => set(0),
    });
  }
  function actions(s: Sensor) {
    const path = "sensors/" + s.id + "/";
    return !s.deleted_at && manage ? (
      <div className="tools">
        <Button size="sm" variant="outline" onClick={() => form(s)}>
          <Pencil /> Изменить
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            edit({
              title: s.enabled ? "Отключить датчик" : "Включить датчик",
              path,
              method: "PATCH",
              note: s.enabled ? interrupt : "Возобновить измерения",
              fields: [
                [
                  "enabled",
                  "Состояние",
                  String(!s.enabled),
                  { [String(!s.enabled)]: s.enabled ? "Отключён" : "Включён" },
                ],
              ],
            })
          }
        >
          <Power />
          {s.enabled ? "Отключить" : "Включить"}
        </Button>
        {admin && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              edit({
                title: "Настроить порог",
                path: path + "threshold/",
                method: "PATCH",
                note: "Новые границы применятся к следующему измерению.",
                fields: [
                  ["low", "Минимум", s.threshold.low, "number"],
                  ["high", "Максимум", s.threshold.high, "number"],
                ],
              })
            }
          >
            <SlidersHorizontal />
            Пороги
          </Button>
        )}
        <Button
          size="sm"
          variant="destructive"
          onClick={() =>
            edit({
              title: "Снять с эксплуатации?",
              path,
              method: "DELETE",
              note: interrupt,
              after: () => set(0),
            })
          }
        >
          <Trash2 />
          Снять
        </Button>
      </div>
    ) : null;
  }
  return (
    <>
      <Head title="Датчики">
        {manage && (
          <Button onClick={() => form()} disabled={!zones.length}>
            <Plus />
            Новый датчик
          </Button>
        )}
      </Head>
      <div className="tools filters">
        <Input
          placeholder="Название или код"
          value={q.search}
          onChange={(e) => update("search", e.target.value)}
        />
        <Filter
          title="Все зоны"
          data={options(
            historyZones.filter((z) => !house || z.greenhouse === house.id),
          )}
          value={q.zone}
          onChange={(v) => update("zone", v)}
        />
        <Filter
          title="Все типы"
          data={metrics}
          value={q.metric}
          onChange={(v) => update("metric", v)}
        />
        <Filter
          title="Все состояния"
          data={{
            enabled: "Включены",
            disabled: "Отключены",
            alert: "Тревога",
            offline: "Нет связи",
          }}
          value={q.status}
          onChange={(v) => update("status", v)}
        />
        <Filter
          title="Рабочие"
          data={{ only: "Архив", all: "С архивом" }}
          value={q.archive}
          onChange={(v) => update("archive", v)}
        />
      </div>
      <section className="panel">
        <Table>
          <TableHeader>
            <TableRow>
              {[
                "Датчик",
                "Тип",
                "Зона",
                "Значение",
                "Время, МСК",
                "Состояние",
              ].map((k) => (
                <TableHead key={k}>{k}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list?.results.map((s) => {
              const latest = live.sensors.find((x) => x.id === s.id),
                alarm =
                  live.alerts.find(
                    (e) => e.sensor === s.id && e.kind === "offline",
                  ) || live.alerts.find((e) => e.sensor === s.id);
              return (
                <TableRow
                  key={s.id}
                  onClick={() => set(s.id)}
                  className="cursor-pointer"
                >
                  <TableCell>
                    <button className="link">{s.code}</button>
                    <small>{s.name}</small>
                  </TableCell>
                  <TableCell>{metrics[s.metric]}</TableCell>
                  <TableCell>
                    {historyZones.find((z) => z.id === s.zone)?.name}
                  </TableCell>
                  <TableCell>
                    {fmt(latest?.trend.at(-1))} {units[s.metric]}
                  </TableCell>
                  <TableCell>{time(latest?.last_seen)}</TableCell>
                  <TableCell>
                    <span className={"pill " + (alarm ? "bad" : "")}>
                      {s.deleted_at
                        ? "Архив"
                        : !s.enabled
                          ? "Отключён"
                          : alarm
                            ? kinds[alarm.kind]
                            : "Включён"}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!list?.results.length && (
          <p className="empty">{list ? "Датчики не найдены" : "Загрузка…"}</p>
        )}
        <Pager page={page} count={list?.count || 0} onPage={paginate} />
      </section>
      {device && (
        <Sheet open onOpenChange={() => set(0)}>
          <SheetContent className="p-5 overflow-auto w-[96%] sm:max-w-xl">
            <SheetTitle>
              {device.code} · {device.name}
            </SheetTitle>
            <SheetDescription>
              {device.description || metrics[device.metric]} ·{" "}
              {device.deleted_at
                ? "В архиве"
                : device.enabled
                  ? "Включён"
                  : "Отключён"}
            </SheetDescription>
            <p>
              Порог {fmt(device.threshold.low)} – {fmt(device.threshold.high)}{" "}
              {units[device.metric]}
            </p>
            <p>
              Источник ·{" "}
              {device.channel
                ? channels.find((c) => c.id === device.channel)?.gateway_name ||
                  device.protocol
                : "Демодатчик"}{" "}
              · X {device.x}% · Y {device.y}%
            </p>
            {!device.deleted_at && (
              <Button
                variant="outline"
                onClick={() => {
                  set(0);
                  navigate(
                    "/greenhouses?house=" +
                      zones.find((z) => z.id === device.zone)?.greenhouse +
                      "&zone=" +
                      device.zone +
                      "&metric=" +
                      device.metric +
                      "&sensor=" +
                      device.id +
                      "&tab=" +
                      (manage ? 6 : 0),
                  );
                }}
              >
                На план
              </Button>
            )}
            {actions(device)}
            <Plot sensor={device} hours={hours} setHours={period} />
            <Events short filter={"sensor=" + device.id} />
          </SheetContent>
        </Sheet>
      )}
      {dialog}
    </>
  );
}
export function Alerts() {
  const { houses } = useApp();
  const zones = useAll<Zone>("zones/?archive=all"),
    sensors = useAll<Sensor>("sensors/?archive=all");
  const [search] = useSearchParams();
  const [q, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(search),
  );
  const filters: Record<string, [string, Choices]> = {
    greenhouse: ["Все теплицы", options(houses)],
    zone: [
      "Все зоны",
      Object.fromEntries(
        zones.map((z) => [
          z.id,
          z.name + " · " + z.crop + (z.archived_at ? " (архив)" : ""),
        ]),
      ),
    ],
    sensor: [
      "Все датчики",
      Object.fromEntries(sensors.map((s) => [s.id, s.code])),
    ],
    kind: ["Все причины", kinds],
    status: [
      "Все состояния",
      {
        new: "Новые",
        open: "Открытые",
        accepted: "В работе",
        closed: "Завершённые",
      },
    ],
  };
  const params = new URLSearchParams(q).toString();
  return (
    <>
      <Head title="Тревоги" />
      <div className="tools filters">
        {Object.entries(filters).map(([field, [title, data]]) => (
          <Filter
            key={field}
            title={title}
            data={data}
            value={q[field] || ""}
            onChange={(v) => set({ ...q, [field]: v })}
          />
        ))}
        <Filter
          title="Вся история"
          value={q.hours || ""}
          data={{ 1: "1 ч", 6: "6 ч", 24: "24 ч" }}
          onChange={(hours) => set({ ...q, hours })}
        />
        <Button variant="outline" onClick={() => set({})}>
          Сбросить
        </Button>
      </div>
      <Events key={params} filter={params} />
    </>
  );
}
export function Simulator() {
  const { zone, select, live } = useApp();
  const runs = useAll<Run>("simulation/runs/?active=1", 2300);
  const history = useGet<Page<Run>>("simulation/runs/", 3000).data;
  const [ids, set] = useState<Record<string, number>>({});
  const nav = useNavigate();
  return (
    <>
      <Head title="Симуляция">
        <select
          aria-label="Зона"
          value={zone?.id || ""}
          onChange={(e) => select(+e.target.value)}
        >
          {live.zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name} · {z.crop}
            </option>
          ))}
        </select>
      </Head>
      <div className="scenarios">
        {(Object.keys(scenarios) as Run["kind"][]).map((k, i) => {
          const sensors = live.sensors.filter(
            (s) =>
              s.enabled &&
              (!s.channel || s.emulated) &&
              s.zone === zone?.id &&
              (k === "offline" ||
                s.metric === (k === "dry" ? "soil" : "temperature")),
          );
          const s =
              sensors.find((s) => s.id === ids[k]) ||
              (k === "draft"
                ? sensors.find((s) => s.x === 10 && s.y === 88)
                : undefined) ||
              sensors[0],
            Icon = [Flame, Droplets, Wind, WifiOff][i];
          const busy = runs.find((r) => r.sensor === s?.id);
          return (
            <section className="panel" key={k}>
              <h2>
                <Icon />
                {scenarios[k]}
              </h2>
              <p>
                {
                  [
                    "Температура поднимется выше верхней границы.",
                    "Влажность опустится ниже допустимого минимума.",
                    "Температура снизится у выбранного датчика. Сравните с соседними за минуту.",
                    "Передача остановится. Через 15 секунд без данных появится тревога.",
                  ][i]
                }
              </p>
              <select
                aria-label={scenarios[k]}
                value={s?.id || ""}
                onChange={(e) => set({ ...ids, [k]: +e.target.value })}
              >
                {sensors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} · {fmt(v.trend.at(-1))} {units[v.metric]}
                  </option>
                ))}
              </select>
              <Button
                disabled={!s || !!busy}
                onClick={() =>
                  change(
                    "simulation/runs/",
                    "POST",
                    { sensor: s.id, kind: k },
                    "Сценарий запущен",
                  )
                }
              >
                <Play />
                {!s ? "Нет датчика" : busy ? "Датчик занят" : "Запустить"}
              </Button>
            </section>
          );
        })}
      </div>
      <section className="panel list">
        <div className="row">
          <h2>Активные сценарии</h2>
          <button className="link" onClick={() => nav("/")}>
            К обзору <ArrowRight />
          </button>
        </div>
        {!runs.length && (
          <div className="empty">
            <Radio /> Работает фоновая симуляция
          </div>
        )}
        {runs.map((r) => (
          <div key={r.id} className="row item">
            <b>
              {scenarios[r.kind]} · {r.code}
            </b>
            <small>
              Шаг {r.stage + 1} / 4 · {time(r.started_at)}
            </small>
            <Button
              onClick={() =>
                change(
                  "simulation/runs/" + r.id + "/stop/",
                  "POST",
                  {},
                  "Измерения восстановлены",
                )
              }
            >
              <Square />
              {r.kind === "offline" ? "Восстановить связь" : "Вернуть в норму"}
            </Button>
          </div>
        ))}
      </section>
      <section className="panel list">
        <h2>Последние запуски</h2>
        {history?.results.slice(0, 8).map((r) => (
          <div className="row item" key={r.id}>
            <b>
              {scenarios[r.kind]} · {r.code}
            </b>
            <small>
              {r.author} · {time(r.started_at, true)}
            </small>
            {r.ended_at ? "Завершён " + time(r.ended_at) : "Активен"}
          </div>
        ))}
      </section>
    </>
  );
}
export function Accounts() {
  const users = useAll<User>("users/");
  const { user } = useApp();
  const { edit, dialog } = useEditor();
  function form(u?: User) {
    const fields: Field[] = u
      ? []
      : [
          ["username", "Логин", ""],
          ["password", "Пароль · от 8 символов", "", "password"],
        ];
    fields.push(
      ["role", "Роль", u?.role || "observer", roles],
      [
        "is_active",
        "Доступ",
        String(u?.is_active ?? true),
        { true: "Разрешён", false: "Отключён" },
      ],
    );
    edit({
      title: u ? "Доступ · " + u.username : "Новый пользователь",
      fields,
      path: "users/" + (u ? u.id + "/" : ""),
      method: u ? "PATCH" : "POST",
      after: () => {
        if (u?.id === user.id) location.reload();
      },
    });
  }
  return (
    <>
      <Head title="Пользователи">
        {user.organizations.filter((o) => o.role === "admin").length > 1 && (
          <Button
            variant="outline"
            onClick={() =>
              edit({
                title: "Дать доступ сотруднику",
                note: "Укажите логин сотрудника из другой организации, которой вы управляете. Роль действует только здесь.",
                path: "users/link/",
                fields: [
                  ["username", "Логин", ""],
                  ["role", "Роль", "observer", roles],
                ],
              })
            }
          >
            Дать доступ
          </Button>
        )}
        <Button onClick={() => form()}>
          <Plus />
          Добавить
        </Button>
      </Head>
      <section className="panel list">
        {users.map((u) => (
          <div className="row item" key={u.id}>
            <b>{u.username}</b>
            <span>{roles[u.role]}</span>
            <span className={"pill " + (!u.is_active ? "bad" : "")}>
              {u.is_active ? "Активен" : "Отключён"}
            </span>
            <Button variant="outline" onClick={() => form(u)}>
              <Pencil /> Изменить
            </Button>
          </div>
        ))}
      </section>
      {dialog}
    </>
  );
}
