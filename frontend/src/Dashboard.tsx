import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  Layers,
  TriangleAlert,
  WifiOff,
  Minus,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Glasshouse } from "./Glasshouse";
import { age, fmt, icons, metrics, units, useApp, type Metric } from "./api";
import { Plot, Events } from "./History";
export function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values),
    range = Math.max(0.01, Math.max(...values) - lo);
  const points = values
    .map((v, i) =>
      [(i * 76) / (values.length - 1), 22 - (18 * (v - lo)) / range].join(","),
    )
    .join(" ");
  return (
    <svg viewBox="0 0 76 26" width="70" className="spark">
      <polyline
        points={points}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  );
}
export function Dashboard({ analytics = false }: { analytics?: boolean }) {
  const { zone, live, select, go, inspect, house } = useApp();
  const nav = useNavigate();
  const [metric, setMetric] = useState<Metric>("temperature");
  const [sid, setSid] = useState(0);
  const [hours, setHours] = useState(1);
  const sensors = live.sensors.filter((s) => s.zone === zone?.id && s.enabled);
  const candidates = (m: Metric) => sensors.filter((s) => s.metric === m);
  const chosen = (m: Metric) =>
    candidates(m).find((s) => s.id === sid) || candidates(m)[0];
  const active = chosen(metric);
  const zones = live.zones;
  const alert = live.alerts[0];
  if (!zone || !house)
    return (
      <section className="panel empty">
        Здесь ещё нет зон.{" "}
        <button className="link" onClick={() => nav("/greenhouses")}>
          Открыть теплицы
        </button>
      </section>
    );
  const selectSensor = (
    <select
      aria-label="Источник"
      value={active?.id || ""}
      onChange={(e) => setSid(+e.target.value)}
    >
      {candidates(metric).map((s) => (
        <option key={s.id} value={s.id}>
          {s.code} · {s.name}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <div className="row heading">
        <div>
          <h1>{analytics ? "Аналитика" : "Обзор теплицы"}</h1>
          <p>
            {house.name} <span>/</span> {zone.name} · {zone.crop}
          </p>
        </div>
        <div className="tools">
          <select
            aria-label="Зона"
            value={zone.id}
            onChange={(e) => select(+e.target.value)}
          >
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} · {z.crop}
              </option>
            ))}
          </select>
          {analytics && (
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value as Metric)}
            >
              {Object.entries(metrics).map(([m, title]) => (
                <option key={m} value={m}>
                  {title}
                </option>
              ))}
            </select>
          )}
          {(analytics || candidates(metric).length > 1) && selectSensor}
        </div>
      </div>
      {alert && !analytics && (
        <div className="notice">
          <button onClick={() => inspect(alert.id)}>
            <TriangleAlert /> {alert.zone_name} · {alert.crop} ·{" "}
            {metrics[alert.metric]}{" "}
            {alert.author ? "в работе" : "требует внимания"}
          </button>
          <button onClick={() => go(alert)}>
            К зоне <ArrowRight />
          </button>
        </div>
      )}
      <div className="dashboard">
        {!analytics && (
          <div className="metrics">
            {(Object.keys(metrics) as Metric[]).map((m, i) => {
              const s = chosen(m),
                Icon = icons[m],
                v = s?.trend.at(-1),
                delta = (v || 0) - (s?.trend.at(-2) ?? v ?? 0);
              const alarm = live.alerts.find((e) => e.sensor === s?.id);
              const offline = live.alerts.some(
                (e) => e.sensor === s?.id && e.kind === "offline",
              );
              return (
                <button
                  key={m}
                  className={"panel metric m" + i + (alarm ? " danger" : "")}
                  aria-pressed={metric === m}
                  onClick={() => setMetric(m)}
                >
                  <div className="label">
                    <span>{offline ? <WifiOff /> : <Icon />}</span>
                    {metrics[m]}
                  </div>
                  <div className="measure">
                    <strong>
                      {fmt(v, i > 2 ? 0 : 1)}{" "}
                      <em>{v != null ? units[m] : ""}</em>
                    </strong>
                    <Spark values={s?.trend || []} />
                  </div>
                  <div className="sub">
                    {offline ? (
                      "Нет связи"
                    ) : alarm ? (
                      "Тревога"
                    ) : v != null ? (
                      <>
                        {delta > 0 ? (
                          <ArrowUpRight />
                        ) : delta < 0 ? (
                          <ArrowDownRight />
                        ) : (
                          <Minus />
                        )}
                        {fmt(Math.abs(delta), i > 2 ? 0 : 2)}
                      </>
                    ) : (
                      "Нет данных"
                    )}
                    <small title={s?.code}>
                      {s ? age(s.last_seen) : "Нет датчика"}
                    </small>
                  </div>
                </button>
              );
            })}
          </div>
        )}
        {!analytics && (
          <section className="panel scheme">
            <div className="row">
              <h2>Схема теплицы</h2>
              <small>
                <Layers /> {sensors.length} датч. в зоне
              </small>
            </div>
            <div className="drawing">
              <Glasshouse zones={zones} selected={zone.id} onPick={select} />
            </div>
            <div className="zonebar">
              {zones.map((z) => (
                <button
                  key={z.id}
                  aria-pressed={zone.id === z.id}
                  onClick={() => select(z.id)}
                >
                  <small>
                    <i className={z.count ? "alarm" : ""} />
                    {z.name}
                  </small>
                  {z.crop}
                </button>
              ))}
            </div>
          </section>
        )}
        <Plot
          sensor={active}
          zone={zone.id}
          hours={hours}
          setHours={setHours}
          big={analytics}
        />
      </div>
      <Events
        short
        filter={
          "zone=" +
          zone.id +
          (analytics && active ? "&sensor=" + active.id : "")
        }
      />
    </>
  );
}
