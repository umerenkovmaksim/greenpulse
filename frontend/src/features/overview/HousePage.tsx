import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock3 } from "lucide-react";
import {
  type Metric,
  type Zone,
  type Sensor,
  fmt,
  metrics,
  units,
  icons,
  change,
  useApp,
  useAll,
  useGet,
  time,
} from "../../lib/api";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import {
  type Space,
  type Pt,
  type Sample,
  path,
  domain,
  displaySpace,
  measure,
  val,
  area,
  mean,
} from "../greenhouse/spatial";
import {
  Base,
  Heat,
  Legend,
  Tools,
  MapOptions,
  useMapOptions,
  stations,
  StationRows,
} from "../greenhouse/MapView";
import { Facilities, Devices } from "../management/Management";
import { Events, Plot } from "../history/History";
import { Editor } from "../greenhouse/Editor";
import { type Channel } from "../connections/Connections";
import { keys, totals, values } from "./OverviewPage";

const tabs = [
  "Мониторинг",
  "Зоны",
  "Оборудование",
  "Окна и двери",
  "Аналитика",
  "Журнал",
  "Планировка",
  "Настройки",
];

function Contacts({ w, only }: { w: Space; only?: string }) {
  const { edit, admin, house } = useApp();
  const channels = useAll<Channel>(admin ? "channels/" : "greenhouses/").filter(
    (c) => c.metric === "contact",
  );
  return (
    <div className="gp-stack">
      {!w.plan.openings.length && (
        <p className="empty">
          Добавьте окно или дверь на стене во вкладке «Планировка».
        </p>
      )}
      {w.plan.openings
        .filter((o) => !only || o.id === only)
        .map((o) => {
          const st = w.states[o.id];
          const send = (action: string, data: object) =>
            change(path(house!.id), "POST", {
              action,
              key: o.id,
              revision: w.revision,
              ...data,
            });
          return (
            <section key={o.id} className="panel gp-stack">
              <div className="row">
                <h2>{o.name}</h2>
                <span className={"pill " + (st?.value == null ? "bad" : "")}>
                  {st?.value == null
                    ? "Неизвестно"
                    : st.value
                      ? "Открыто"
                      : "Закрыто"}
                </span>
              </div>
              <small>
                {st?.source === "sensor" ? "Датчик открытия" : "Вручную"} ·{" "}
                {time(st?.at, true)}
              </small>
              {st?.offline && (
                <p className="gp-alert">
                  Нет связи ·{" "}
                  {st.last == null
                    ? "нет показаний"
                    : st.last
                      ? "было открыто"
                      : "было закрыто"}
                </p>
              )}
              <div className="tools">
                {edit &&
                  (!st?.channel || st.offline) &&
                  [true, false].map((v) => (
                    <Button
                      variant="outline"
                      key={String(v)}
                      onClick={() => send("manual", { value: v })}
                      disabled={v === st?.value}
                    >
                      {v ? "Отметить открытым" : "Отметить закрытым"}
                    </Button>
                  ))}
                {admin && (
                  <>
                    <select
                      aria-label="Источник состояния"
                      value={st?.channel || 0}
                      onChange={(e) =>
                        send("bind", { channel: +e.target.value })
                      }
                    >
                      <option value={0}>Вручную</option>
                      {channels.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.gateway_name} · {c.name}
                        </option>
                      ))}
                    </select>
                    {st?.channel && (
                      <label>
                        <input
                          type="checkbox"
                          checked={!!st.inverted}
                          onChange={(e) =>
                            send("bind", {
                              channel: st.channel,
                              inverted: e.target.checked,
                            })
                          }
                        />{" "}
                        Инверсия 0/1
                      </label>
                    )}
                  </>
                )}
              </div>
            </section>
          );
        })}
      {!only && <Journal w={w} contacts />}
    </div>
  );
}
function Journal({ w, contacts = false }: { w: Space; contacts?: boolean }) {
  const { house } = useApp();
  const [version, view] = useState(0);
  const { data: rawArchive } = useGet<Space>(
    version ? path(house!.id) + "?version=" + version : "",
  );
  const archive = rawArchive && displaySpace(rawArchive);
  const rows = w.journal.filter((x) => !contacts || x.kind === "opening");
  return (
    <>
      <section className="panel gp-stack">
        <h2>
          <Clock3 />
          {contacts ? "Изменения состояния" : "Действия и предупреждения"}
        </h2>
        {archive && (
          <>
            <div className="row">
              <b>План на момент события · версия {archive.revision}</b>
              <button className="link" onClick={() => view(0)}>
                Закрыть
              </button>
            </div>
            <svg className="gp-map" viewBox="0 0 1000 600">
              <Base plan={archive.plan} states={archive.states || {}} grid>
                {Object.entries(archive.points)
                  .filter(([id, p]) => !!p)
                  .map(([id, [x, y]]) => (
                    <circle
                      key={id}
                      cx={x}
                      cy={y}
                      r={13}
                      fill="var(--green)"
                      stroke="white"
                      strokeWidth="3"
                    >
                      <title>№ {id}</title>
                    </circle>
                  ))}
              </Base>
            </svg>
          </>
        )}
        {!rows.length && <small>Событий пока нет</small>}
        {rows.map((x) => (
          <div className="gp-line" key={x.id}>
            <small>{time(x.at, true)}</small>
            {x.title}
            {["layout", "move", "correct"].includes(x.kind) && (
              <button className="link" onClick={() => view(x.id)}>
                План
              </button>
            )}
            <b>{x.actor__username || "Система"}</b>
          </div>
        ))}
      </section>
      {!contacts && <Events filter={"greenhouse=" + house!.id} />}
    </>
  );
}
function Norms({ w, z }: { w: Space; z: Zone }) {
  const { admin, live } = useApp(),
    [metric, m] = useState<Metric>("temperature");
  const sensors = live.sensors.filter(
    (s) => s.zone === z.id && s.metric === metric,
  );
  const base: Record<Metric, Pt> = {
    temperature: [18, 30],
    air: [45, 85],
    soil: [35, 80],
    light: [0, 60000],
    co2: [350, 1500],
  };
  const profile = w.profiles[z.crop]?.[metric] || base[metric],
    override = w.overrides[z.id]?.[metric];
  const save = (action: string, data: object) =>
    change(path(z.greenhouse), "POST", { action, zone: z.id, metric, ...data });
  return (
    <section className="panel gp-stack">
      <div className="row">
        <h2>Нормативы · {z.crop}</h2>
        <select value={metric} onChange={(e) => m(e.target.value as Metric)}>
          {keys.map((k) => (
            <option value={k} key={k}>
              {metrics[k]}
            </option>
          ))}
        </select>
      </div>
      {(["profile", "override"] as const).map((a) => {
        const r = a === "profile" ? profile : override || profile;
        return (
          <form
            className="gp-line"
            key={[a, z.id, metric, r].join()}
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              save(a, { range: [Number(d.get("min")), Number(d.get("max"))] });
            }}
          >
            <span>
              {a === "profile"
                ? "Профиль культуры · вся организация"
                : z.name + (override ? " · свои пороги" : " · из профиля")}
            </span>
            <Input
              required
              type="number"
              step="any"
              name="min"
              aria-label="Минимум"
              defaultValue={r[0]}
              disabled={!admin}
            />
            <Input
              required
              type="number"
              step="any"
              name="max"
              aria-label="Максимум"
              defaultValue={r[1]}
              disabled={!admin}
            />
            {units[metric]}
            {admin && (
              <>
                <Button size="sm">Сохранить</Button>
                {a === "override" && override && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => save(a, { range: null })}
                  >
                    Сбросить
                  </Button>
                )}
              </>
            )}
          </form>
        );
      })}
      {sensors
        .filter((s) => s.threshold.custom)
        .map((s) => (
          <div className="gp-line" key={s.id}>
            {s.code} · индивидуально
            <b>
              {s.threshold.low} – {s.threshold.high} {units[metric]}
            </b>
            {admin && (
              <button
                className="link"
                onClick={() => save("reset", { sensor: s.id })}
              >
                Наследовать
              </button>
            )}
          </div>
        ))}
    </section>
  );
}

function Analytics({ initial }: { initial: Metric }) {
  const { live } = useApp();
  const [m, metric] = useState(initial),
    [hours, set] = useState(1),
    [picks, choose] = useState<Record<number, number>>({});
  return (
    <div className="gp-stack">
      <div className="row">
        <h2>Сравнение зон</h2>
        <select value={m} onChange={(e) => metric(e.target.value as Metric)}>
          {keys.map((k) => (
            <option key={k} value={k}>
              {metrics[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="gp-cards">
        {live.zones.map((z) => {
          const list = live.sensors.filter(
            (s) => s.zone === z.id && s.metric === m && s.enabled,
          );
          const s = list.find((x) => x.id === picks[z.id]) || list[0];
          return (
            <div key={z.id} className="gp-stack">
              <div className="row">
                <h2>
                  {z.crop} · {z.name}
                </h2>
                <select
                  aria-label="Источник"
                  value={s?.id}
                  onChange={(e) =>
                    choose({ ...picks, [z.id]: +e.target.value })
                  }
                >
                  {list.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.code}
                    </option>
                  ))}
                </select>
              </div>
              <Plot sensor={s} zone={z.id} hours={hours} setHours={set} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function HousePage() {
  const { live, all, house, edit, inspect, zone, select } = useApp();
  const [query, update] = useSearchParams();
  const settings = useMapOptions("fixed");
  const tab = Number(query.get("tab")) || 0;
  const [m, metric] = useState<Metric>("temperature"),
    [mode, set] = useState(0),
    [minutes, interval] = useState(5),
    [sid, pick] = useState(0),
    [door, hole] = useState(""),
    [hours, period] = useState(1);
  const { data: w, error } = useGet<Space>(house ? path(house.id) : "", 4000);
  const samples =
    useGet<Sample[]>(
      house && tab === 0
        ? "map/?greenhouse=" + house.id + "&metric=" + m + "&minutes=" + minutes
        : "",
      4500,
    ).data || [];
  useEffect(() => {
    const k = query.get("metric") as Metric;
    if (keys.includes(k)) metric(k);
    set(
      [1, 2].includes(Number(query.get("mode")))
        ? Number(query.get("mode"))
        : 0,
    );
    if (Number(query.get("zone"))) select(Number(query.get("zone")));
    pick(Number(query.get("sensor")));
    hole("");
  }, [query]);
  const go = (i: number, z = zone?.id, s = sid) =>
    update({
      house: String(house?.id),
      tab: String(i),
      metric: m,
      mode: String(mode),
      zone: String(z || 0),
      sensor: String(s),
    });
  if (!house) return <Facilities />;
  if (!w)
    return (
      <div className="empty">
        {error ? "Не удалось открыть теплицу" : "Загружаем план…"}
      </div>
    );
  const offline = new Set(
    all.alerts.filter((a) => a.kind === "offline").map((a) => a.sensor),
  );
  const range = domain(
    m,
    mode,
    values(
      live.sensors.filter((s) => w.points[s.id] && !offline.has(s.id)),
      m,
      mode,
      samples,
    ),
    settings.fixed,
  );
  const selected = live.sensors.find(
    (s) => s.id === sid && s.metric === m && s.zone === zone?.id,
  );
  const group = selected
    ? stations(w, live.sensors).find((g) => g.some((s) => s.id === selected.id))
    : undefined;
  const chooseMetric = (k: Metric) => {
    metric(k);
    pick(group?.find((s) => s.metric === k)?.id ?? 0);
  };
  const warnings = samples.filter((s) => s.warning);
  const poly = zone && w.plan.zones[zone.id];
  return (
    <div className="gp-stack">
      <div className="row">
        <div>
          <h1>{house.name}</h1>
          <p className="gp-sub">
            {totals(live.zones.length, live.sensors.length)}{" "}
            {w.plan.scale
              ? " · " + fmt(area(w.plan.outline) * w.plan.scale ** 2) + " м²"
              : ""}
          </p>
        </div>
        <div className="tools">
          {live.alerts.length > 0 && (
            <button className="pill bad" onClick={() => go(5)}>
              Тревоги · {live.alerts.length}
            </button>
          )}
          {edit && tab === 0 && (
            <Button variant="outline" onClick={() => go(6)}>
              Разместить датчики
            </Button>
          )}
        </div>
      </div>
      <div className="gp-tabs">
        {tabs.map((x, i) => (
          <button key={x} aria-pressed={i === tab} onClick={() => go(i)}>
            {x}
          </button>
        ))}
      </div>
      {tab === 0 && zone && !live.sensors.length && edit && (
        <div className="notice">
          В этой теплице пока нет оборудования.
          <Button onClick={() => go(2)}>Добавить первый датчик</Button>
        </div>
      )}
      {!zone && tab !== 7 ? (
        <Facilities />
      ) : tab === 0 ? (
        <>
          <div className="gp-detail">
            <section className="panel gp-stack">
              <Tools
                metric={m}
                onMetric={chooseMetric}
                mode={mode}
                onMode={set}
                minutes={minutes}
                setMinutes={interval}
              />
              <MapOptions settings={settings} />
              <Heat
                w={w}
                lines={settings.lines}
                labels={settings.labels}
                metric={m}
                mode={mode}
                range={range}
                sensors={live.sensors}
                samples={samples}
                current={sid}
                pick={(z, id, key) => {
                  if (key) metric(key);
                  hole("");
                  select(z);
                  pick(id);
                }}
                hole={hole}
              />
              <Legend
                metric={m}
                mode={mode}
                range={range}
                fixed={settings.fixed}
                lines={settings.lines}
              />
              <small>
                Нажмите на точку, чтобы увидеть все её датчики. Цвет между
                точками рассчитан по соседним показаниям.{" "}
                {mode === 1 ? "Ноль означает, что показатель в норме. " : ""}
                {mode === 2 ? "Для динамики нужна непрерывная история." : ""}
              </small>
            </section>
            <div className="gp-stack">
              {door ? (
                <>
                  <Contacts w={w} only={door} />
                  <Button variant="outline" onClick={() => hole("")}>
                    К показаниям
                  </Button>
                </>
              ) : (
                zone && (
                  <section className="panel gp-stack">
                    <div className="row">
                      <h2>{zone.crop}</h2>
                      <select
                        aria-label="Зона"
                        value={zone.id}
                        onChange={(e) => {
                          select(+e.target.value);
                          pick(0);
                        }}
                      >
                        {live.zones.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <small>
                      {poly && w.plan.scale
                        ? fmt(area(poly) * w.plan.scale ** 2) + " м² · "
                        : ""}
                      {group
                        ? "Показания в точке · сейчас"
                        : "Средние показания"}
                    </small>
                    {group ? (
                      <>
                        <StationRows
                          group={group}
                          metric={m}
                          offline={offline}
                          samples={samples}
                          onSelect={(s) => {
                            metric(s.metric);
                            pick(s.id);
                          }}
                        />
                        <button className="link" onClick={() => pick(0)}>
                          К средним по зоне
                        </button>
                      </>
                    ) : (
                      keys.map((k) => {
                        const Icon = icons[k],
                          list = live.sensors.filter(
                            (s) =>
                              s.zone === zone.id &&
                              !live.alerts.some(
                                (a) =>
                                  a.kind === "offline" && a.sensor === s.id,
                              ),
                          );
                        return (
                          <button
                            key={k}
                            className="gp-line"
                            aria-pressed={k === m}
                            onClick={() => {
                              metric(k);
                              pick(0);
                            }}
                          >
                            <Icon />
                            {metrics[k]}
                            <b>{measure(mean(values(list, k, 0)), 0, k)}</b>
                          </button>
                        );
                      })
                    )}
                    <select
                      aria-label="Датчик на плане"
                      value={sid}
                      onChange={(e) => pick(+e.target.value)}
                    >
                      <option value={0}>Выбрать датчик</option>
                      {live.sensors
                        .filter((s) => s.zone === zone.id && s.metric === m)
                        .map((s) => (
                          <option value={s.id} key={s.id}>
                            {s.code}
                          </option>
                        ))}
                    </select>
                    {selected && (
                      <>
                        <h2>
                          {measure(
                            offline.has(selected.id)
                              ? null
                              : val(selected, mode, samples),
                            mode,
                            m,
                          )}
                        </h2>
                        <small>
                          {mode === 2
                            ? "Изменение за " + minutes + " мин · "
                            : mode === 1
                              ? "Отклонение · "
                              : ""}
                          {selected.name} · {selected.protocol.toUpperCase()} ·{" "}
                          {time(selected.last_seen)}
                        </small>
                        <small>
                          Норма {selected.threshold.low} –{" "}
                          {selected.threshold.high} {units[m]}
                        </small>
                      </>
                    )}
                    {live.alerts
                      .filter((a) => a.zone === zone.id)
                      .map((a) => (
                        <button
                          key={a.id}
                          onClick={() => inspect(a.id)}
                          className="gp-alert"
                        >
                          {a.code} · Открыть тревогу
                        </button>
                      ))}
                  </section>
                )
              )}
            </div>
          </div>
          {warnings.map((s) => (
            <button
              key={s.id}
              className="notice"
              onClick={() => {
                select(live.sensors.find((x) => x.id === s.id)!.zone);
                pick(s.id);
              }}
            >
              Локальное отклонение ·{" "}
              {live.sensors.find((x) => x.id === s.id)?.code} ·{" "}
              {measure(s.warning!.delta, 2, m)} за минуту · рядом{" "}
              {measure(s.warning!.nearby, 2, m)}
            </button>
          ))}
          {selected && (
            <Plot sensor={selected} hours={hours} setHours={period} />
          )}
        </>
      ) : tab === 1 && zone ? (
        <>
          <div className="gp-cards">
            {live.zones.map((z) => (
              <button
                className="panel gp-title"
                aria-pressed={zone.id === z.id}
                key={z.id}
                onClick={() => {
                  select(z.id);
                  pick(0);
                }}
              >
                <h2>
                  {z.crop} · {z.name}
                </h2>
                <small>
                  {w.plan.scale && w.plan.zones[z.id]
                    ? fmt(area(w.plan.zones[z.id]) * w.plan.scale ** 2) + " м²"
                    : "Без масштаба"}{" "}
                  · {live.sensors.filter((s) => s.zone === z.id).length}{" "}
                  датчиков · {z.count} тревог
                </small>
                <p>
                  {keys
                    .map((k) =>
                      measure(
                        mean(
                          values(
                            live.sensors.filter((s) => s.zone === z.id),
                            k,
                            0,
                          ),
                        ),
                        0,
                        k,
                      ),
                    )
                    .join("  ·  ")}
                </p>
              </button>
            ))}
          </div>
          <Norms w={w} z={zone} />
        </>
      ) : tab === 2 ? (
        <Devices local />
      ) : tab === 3 ? (
        <Contacts w={w} />
      ) : tab === 4 ? (
        <Analytics initial={m} />
      ) : tab === 5 ? (
        <Journal w={w} />
      ) : tab === 6 ? (
        <Editor key={house.id} w={w} selected={sid} />
      ) : (
        <Facilities />
      )}
    </div>
  );
}
