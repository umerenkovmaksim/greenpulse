import { useEffect, useRef, useState } from "react";
import { Map, TriangleAlert, WifiOff, Info } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "../../ui/tabs";
import { fmt, time, units, metrics, useApp, useGet, type Metric } from "../../lib/api";
type Point = {
  id: number;
  zone: number;
  x: number;
  y: number;
  code: string;
  state: string;
  at: string;
  value: number | null;
  delta: number | null;
  warning: { delta: number; nearby: number; neighbors: number } | null;
};
const palette = [
  [53, 85, 195],
  [35, 158, 219],
  [25, 193, 177],
  [124, 205, 126],
  [244, 220, 102],
  [252, 148, 65],
  [234, 80, 74],
];
const diverging = [
  [45, 92, 205],
  [78, 175, 226],
  [186, 223, 236],
  [233, 239, 222],
  [255, 204, 133],
  [249, 135, 81],
  [205, 65, 57],
];
type Mode = "value" | "delta";
function Field({
  points,
  lo,
  hi,
  mode,
}: {
  points: Point[];
  lo: number;
  hi: number;
  mode: Mode;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const signature = JSON.stringify(points.map((p) => [p.x, p.y, p[mode]]));
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const w = 308,
      h = 128,
      image = ctx.createImageData(w, h),
      colors = mode === "value" ? palette : diverging;
    const rows = JSON.parse(signature) as [number, number, number | null][];
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let sum = 0,
          weight = 0,
          distance = Infinity,
          missing = Infinity;
        for (const [x, y, val] of rows) {
          const d =
            (((i / w) * 100 - (11 + x * 0.78)) * 1.32) ** 2 +
            ((j / h) * 100 - (16 + y * 0.68)) ** 2;
          if (val == null) {
            missing = Math.min(d, missing);
            continue;
          }
          const influence = 1 / (d + 32);
          sum += val * influence;
          weight += influence;
          distance = Math.min(distance, d);
        }
        if (!weight || missing < distance || distance > 5300) continue;
        const t = Math.max(
          0,
          Math.min(5.999, ((sum / weight - lo) / (hi - lo)) * 6),
        );
        const k = Math.floor(t),
          f = t - k,
          idx = 4 * (j * w + i);
        const contour = Math.abs(t * 3 - Math.round(t * 3)) < 0.035 ? 0.17 : 0;
        for (let c = 0; c < 3; c++)
          image.data[idx + c] =
            (colors[k][c] * (1 - f) + colors[k + 1][c] * f) * (1 - contour) +
            255 * contour;
        image.data[idx + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
  }, [signature, mode, lo, hi]);
  return <canvas aria-hidden ref={ref} width="308" height="128" />;
}
export function HeatMap({
  metric,
  selected,
  pick,
}: {
  metric: Metric;
  selected?: number;
  pick: (zone: number, id: number) => void;
}) {
  const { zone, house, live, select } = useApp();
  const [mode, setMode] = useState<Mode>("value");
  const [minutes, period] = useState(1);
  const {
    data: points = [],
    error,
    isLoading,
  } = useGet<Point[]>(
    "map/?greenhouse=" +
      house?.id +
      "&metric=" +
      metric +
      "&minutes=" +
      minutes,
    2500,
  );
  const values = points
    .map((p) => p[mode])
    .filter((v): v is number => v != null);
  const pad = { temperature: 1, air: 3, soil: 3, light: 3000, co2: 80 }[metric];
  const bottom = Math.min(...values),
    top = Math.max(...values);
  const center = values.length ? (bottom + top) / 2 : 0;
  const span = Math.max(pad, values.length ? (top - bottom) * 0.56 : 0);
  const radius = Math.max(pad, ...values.map(Math.abs));
  const lo = mode === "value" ? center - span : -radius,
    hi = mode === "value" ? center + span : radius;
  const digits = metric === "co2" || metric === "light" ? 0 : 1;
  const unit =
    mode === "delta" && units[metric] === "%" ? "п. п." : units[metric];
  const signed = (v: number) => (v > 0 ? "+" : "") + fmt(v, digits);
  const metricUnit = units[metric] === "%" ? "п. п." : units[metric];
  const selectedPoint = points.find((p) => p.id === selected);
  const highlighted = points.filter((p) => p.warning);
  const colors = (mode === "value" ? palette : diverging)
    .map((c) => "rgb(" + c.join(",") + ")")
    .join(",");
  return (
    <section className="panel heat">
      <div className="row">
        <h2>
          <Map />
          Карта теплицы
        </h2>
        <div className="tools">
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList>
              <TabsTrigger value="value">Сейчас</TabsTrigger>
              <TabsTrigger value="delta">Динамика</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "delta" && (
            <select
              aria-label="Интервал сравнения"
              value={minutes}
              onChange={(e) => period(+e.target.value)}
            >
              {[1, 5, 15, 60].map((m) => (
                <option key={m} value={m}>
                  {m} мин
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <div className="map-key">
        <b>
          {metrics[metric]} · {unit}
        </b>
        {values.length > 0 && (
          <>
            <span>{fmt(lo, digits)}</span>
            <div
              style={{ background: "linear-gradient(90deg," + colors + ")" }}
            />
            {fmt(hi, digits)}
          </>
        )}
      </div>
      <div className={"beds " + (live.zones.length === 1 ? "solo" : "")}>
        {live.zones.map((z) => {
          const group = points.filter((p) => p.zone === z.id);
          return (
            <div
              key={z.id}
              className={"bed " + (zone?.id === z.id ? "selected" : "")}
            >
              <button
                className="bed-name"
                aria-pressed={z.id === zone?.id}
                onClick={() => select(z.id)}
              >
                <i className={z.count ? "alarm" : ""} />
                <b>{z.name}</b> · {z.crop}
                {z.count > 0 && <strong>{z.count} !</strong>}
              </button>
              <div className="field">
                <Field points={group} lo={lo} hi={hi} mode={mode} />
                {!group.length && (
                  <small>
                    {isLoading
                      ? "Загрузка…"
                      : error
                        ? "Нет связи"
                        : "Нет датчиков"}
                  </small>
                )}
                {group.map((p) => {
                  const value = p[mode];
                  const desc =
                    p.state === "offline"
                      ? "Нет связи"
                      : value == null
                        ? "Недостаточно данных"
                        : (mode === "delta"
                            ? signed(value)
                            : fmt(value, digits)) +
                          " " +
                          unit;
                  const title = p.code + " · " + desc + " · " + time(p.at);
                  return (
                    <button
                      key={p.id}
                      title={title}
                      aria-label={title}
                      aria-pressed={selected === p.id}
                      className={
                        "probe " +
                        (p.warning ? "warn " : "") +
                        (value == null ? "absent" : "")
                      }
                      style={{
                        left: 11 + p.x * 0.78 + "%",
                        top: 16 + p.y * 0.68 + "%",
                      }}
                      onClick={() => pick(p.zone, p.id)}
                    >
                      {p.state === "offline" ? (
                        <WifiOff />
                      ) : value == null ? (
                        "—"
                      ) : mode === "delta" ? (
                        signed(value)
                      ) : (
                        fmt(value, digits)
                      )}
                      {p.warning && <em>!</em>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="map-info">
        <Info /> {selectedPoint?.code || "Выберите точку"} ·{" "}
        {selectedPoint?.state === "offline"
          ? "Нет связи"
          : selectedPoint && selectedPoint[mode] == null
            ? "Недостаточно данных"
            : "Цвет между датчиками рассчитан по соседним точкам"}
      </div>
      {highlighted.map((p) => (
        <button
          key={p.id}
          className="advice"
          onClick={() => pick(p.zone, p.id)}
        >
          <TriangleAlert />
          <span>
            <b>
              {live.zones.find((z) => z.id === p.zone)?.name} · {p.code}
            </b>{" "}
            За минуту {signed(p.warning!.delta)} {metricUnit}, у соседей{" "}
            {signed(p.warning!.nearby)} {metricUnit}.{" "}
            {metric === "temperature" && p.warning!.delta < 0
              ? "Проверьте, нет ли сквозняка."
              : "Проверьте участок."}
          </span>
        </button>
      ))}
      <div className="zonebar">
        {live.zones.map((z) => (
          <button
            key={z.id}
            aria-pressed={zone?.id === z.id}
            onClick={() => select(z.id)}
          >
            {z.crop}
          </button>
        ))}
      </div>
    </section>
  );
}
