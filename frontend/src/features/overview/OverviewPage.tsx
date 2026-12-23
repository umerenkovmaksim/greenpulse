import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  House,
  TriangleAlert,
  Radio,
  Layers,
  ArrowUpRight,
  WifiOff,
  Plus,
} from "lucide-react";
import {
  type Metric,
  type House as Site,
  type Sensor,
  fmt,
  metrics,
  units,
  icons,
  useApp,
  useGet,
} from "../../lib/api";
import { Button } from "../../ui/button";
import {
  type Space,
  type Pt,
  type Sample,
  path,
  domain,
  measure,
  val,
  mean,
} from "../greenhouse/spatial";
import {
  Heat,
  Legend,
  Tools,
  MapOptions,
  useMapOptions,
} from "../greenhouse/MapView";
import "../../styles/workspace.css";

const countText = (n: number, forms: string[]) =>
  n +
  " " +
  forms[
    n % 100 >= 11 && n % 100 <= 14
      ? 2
      : n % 10 === 1
        ? 0
        : n % 10 >= 2 && n % 10 <= 4
          ? 1
          : 2
  ];
export const totals = (n: number, s: number) =>
  countText(n, ["зона", "зоны", "зон"]) +
  " · " +
  countText(s, ["датчик", "датчика", "датчиков"]);
export const keys = Object.keys(metrics) as Metric[];
export function values(
  sensors: Sensor[],
  m: Metric,
  mode: number,
  samples: Sample[] = [],
) {
  return sensors.flatMap((s) => {
    const x = s.metric === m ? val(s, mode, samples) : null;
    return x == null ? [] : [x];
  });
}
function Card({
  h,
  m,
  mode,
  range,
  compare,
  lines,
}: {
  h: Site;
  m: Metric;
  mode: number;
  range: Pt;
  compare: boolean;
  lines: boolean;
}) {
  const { all } = useApp(),
    nav = useNavigate();
  const { data: w, error } = useGet<Space>(path(h.id), 8000);
  const zones = all.zones.filter((z) => z.greenhouse === h.id),
    ids = new Set(zones.map((z) => z.id));
  const sensors = all.sensors.filter((s) => ids.has(s.zone)),
    alarms = all.alerts.filter((a) => ids.has(a.zone));
  const offline = alarms.filter((a) => a.kind === "offline");
  const readings = values(
    sensors.filter((s) => !offline.some((a) => a.sensor === s.id)),
    m,
    mode,
  );
  const a = alarms.find((a) => a.metric === m) || alarms[0];
  const open = (z = 0, id = 0, metric = m) =>
    nav(
      "/greenhouses?house=" +
        h.id +
        "&metric=" +
        metric +
        "&mode=" +
        mode +
        "&zone=" +
        z +
        "&sensor=" +
        id,
    );
  const first = zones[0],
    warning = alarms.length > 0;
  return (
    <section className="panel gp-house">
      <div className="row">
        <button onClick={() => open()} className="gp-title">
          <h2>
            {h.name}
            <ArrowUpRight />
          </h2>
          <small>{totals(zones.length, sensors.length)}</small>
        </button>
        <span className={"pill " + (warning ? "bad" : "")}>
          {warning ? (
            <>
              <TriangleAlert /> Тревоги · {alarms.length}
            </>
          ) : readings.length ? (
            "В норме"
          ) : (
            "Нет показаний"
          )}
        </span>
      </div>
      {compare ? (
        <div className="gp-stack">
          {keys.map((k) => {
            const v = values(
                sensors.filter((s) => !offline.some((a) => a.sensor === s.id)),
                k,
                mode,
              ),
              Icon = icons[k];
            return (
              <button key={k} className="gp-line" onClick={() => open(0, 0, k)}>
                <Icon />
                {metrics[k]}
                <b>{measure(mean(v), mode, k)}</b>
              </button>
            );
          })}
        </div>
      ) : !first ? (
        <p className="empty">Добавьте первую зону</p>
      ) : w ? (
        <Heat
          w={w}
          metric={m}
          mode={mode}
          range={range}
          sensors={sensors}
          pick={open}
          lines={lines}
          mini
        />
      ) : (
        <p className="empty">{error ? "План недоступен" : "Загрузка плана…"}</p>
      )}
      <div className="row gp-foot">
        {a ? (
          <button
            className="gp-alert"
            onClick={() => open(a.zone, a.sensor, a.metric)}
          >
            {a.crop} ·{" "}
            {a.kind === "offline"
              ? "нет связи"
              : metrics[a.metric] +
                " " +
                fmt(a.extreme) +
                " " +
                units[a.metric]}
          </button>
        ) : (
          <small>
            {readings.length
              ? measure(Math.min(...readings), mode, m) +
                " — " +
                measure(Math.max(...readings), mode, m)
              : "Нет свежих данных"}
          </small>
        )}
        <button className="link" onClick={() => open()}>
          На план <ArrowRight />
        </button>
      </div>
    </section>
  );
}
export function OverviewPage({ compare = false }: { compare?: boolean }) {
  const { all, houses, admin } = useApp(),
    nav = useNavigate();
  const [m, metric] = useState<Metric>("temperature"),
    [mode, set] = useState(0);
  const offline = new Set(
    all.alerts.filter((a) => a.kind === "offline").map((a) => a.sensor),
  );
  const settings = useMapOptions();
  const range = domain(
    m,
    mode,
    values(
      all.sensors.filter((s) => !offline.has(s.id)),
      m,
      mode,
    ),
    settings.fixed,
  );
  return (
    <div className="gp-stack">
      <div className="row">
        <div>
          <h1>{compare ? "Сравнение теплиц" : "Обзор теплиц"}</h1>
          <p className="gp-sub">
            {compare
              ? "Средние значения по активным датчикам"
              : "Микроклимат всей организации"}
          </p>
        </div>
        {!compare && (
          <Tools metric={m} onMetric={metric} mode={mode} onMode={set} />
        )}
      </div>
      {!houses.length ? (
        <section className="panel start-panel">
          <House />
          <h2>Начните с первой теплицы</h2>
          <p>Создайте теплицу, добавьте зоны и разместите датчики.</p>
          {admin && (
            <Button onClick={() => nav("/greenhouses")}>
              <Plus />
              Создать теплицу
            </Button>
          )}
        </section>
      ) : (
        <>
          {!compare && (
            <div className="gp-counters">
              {[
                [House, "Теплицы", houses.length],
                [Layers, "Зоны", all.zones.length],
                [Radio, "Датчики", all.sensors.length],
                [WifiOff, "Без связи", offline.size],
                [TriangleAlert, "Тревоги", all.alerts.length],
              ].map(([Icon, label, n]: any, i) => (
                <button
                  key={label}
                  onClick={() =>
                    nav(
                      [
                        "/greenhouses",
                        "/greenhouses?tab=1",
                        "/sensors",
                        "/alerts?kind=offline",
                        "/alerts?status=open",
                      ][i],
                    )
                  }
                  className={n && i > 2 ? "issue" : ""}
                >
                  <Icon />
                  <span>{label}</span>
                  <b>{n}</b>
                </button>
              ))}
            </div>
          )}
          <div className="gp-cards">
            {houses.map((h) => (
              <Card
                key={h.id}
                h={h}
                m={m}
                mode={mode}
                range={range}
                compare={compare}
                lines={settings.lines}
              />
            ))}
          </div>
          {!compare && (
            <>
              <Legend
                range={range}
                metric={m}
                mode={mode}
                fixed={settings.fixed}
                lines={settings.lines}
              />
              <MapOptions settings={settings} mini />
            </>
          )}
        </>
      )}
    </div>
  );
}
