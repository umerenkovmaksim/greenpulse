import { useId, useMemo, useState, useEffect, type ReactNode } from "react";
import { useApp, type Sensor, type Metric, metrics, fmt, icons } from "../../lib/api";
import {
  displaySpace,
  gridStep,
  type View,
  type Space,
  type Pt,
  type Sample,
  type Plan,
  field,
  mid,
  center,
  val,
  mean,
  measure,
  rgb,
  unit,
  modes,
} from "./spatial";

type Frame = ReturnType<typeof field>;
function Layer({ frame }: { frame: Frame }) {
  return (
    <>
      <image href={frame.image} width="1000" height="600" />
      {frame.lines && (
        <path
          className="gp-contours"
          d={frame.lines}
          fill="none"
          stroke="#092639"
          strokeOpacity=".36"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      )}
    </>
  );
}
function Surface({ frame }: { frame: Frame }) {
  const [prior, remember] = useState(frame);
  useEffect(() => {
    const id = setTimeout(() => remember(frame), 700);
    return () => clearTimeout(id);
  }, [frame]);
  return (
    <g pointerEvents="none">
      <Layer frame={frame} />
      {prior !== frame && (
        <g key={frame.image} className="gp-fade">
          <Layer frame={prior} />
        </g>
      )}
    </g>
  );
}
export function useMapOptions(initialScale: "fixed" | "auto" = "auto") {
  const [fixed, setFixed] = useState(initialScale === "fixed");
  const [lines, setLines] = useState(true);
  const [labels, setLabels] = useState(true);
  return { fixed, setFixed, lines, setLines, labels, setLabels };
}
export function MapOptions({
  settings,
  mini = false,
}: {
  settings: ReturnType<typeof useMapOptions>;
  mini?: boolean;
}) {
  const { fixed, setFixed, lines, setLines, labels, setLabels } = settings;
  return (
    <div className="gp-map-options">
      <label>
        Шкала
        <select
          aria-label="Шкала"
          value={fixed ? "fixed" : "auto"}
          onChange={(e) => setFixed(e.target.value === "fixed")}
        >
          <option value="auto">Адаптивная</option>
          <option value="fixed">Фиксированная</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={lines}
          onChange={() => setLines(!lines)}
        />
        Изолинии
      </label>
      {!mini && (
        <label>
          <input
            type="checkbox"
            checked={labels}
            onChange={() => setLabels(!labels)}
          />
          Значения
        </label>
      )}
    </div>
  );
}
export function Base({
  plan,
  states,
  children,
  heat,
  select,
  grid = false,
  view = [0, 0, 1000, 600],
}: {
  plan: Plan;
  states: Space["states"];
  children?: ReactNode;
  heat?: ReactNode;
  select?: (key: string) => void;
  grid?: boolean;
  view?: View;
}) {
  const id = useId(),
    k = view[2] / 1000,
    step = gridStep(plan.scale, view[2]);
  return (
    <>
      <defs>
        <clipPath id={id + "c"}>
          <polygon points={plan.outline.join(" ")} />
        </clipPath>
        <pattern
          id={id + "p"}
          width="14"
          height="14"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M0 14L14 0"
            stroke="var(--muted)"
            strokeOpacity=".22"
            strokeWidth="2"
          />
        </pattern>
        <pattern
          id={id + "g"}
          width={step}
          height={step}
          patternUnits="userSpaceOnUse"
        >
          <path
            d={"M0 " + step + "V0H" + step}
            fill="none"
            stroke="var(--muted)"
            strokeWidth={k * 1.3}
            strokeOpacity=".35"
          />
        </pattern>
      </defs>
      <polygon points={plan.outline.join(" ")} fill="var(--soft)" />
      <g clipPath={"url(#" + id + "c)"}>
        {Object.values(plan.zones).map((poly, i) => (
          <polygon
            key={i}
            points={poly.join(" ")}
            fill={grid ? "var(--mint)" : "url(#" + id + "p)"}
          />
        ))}
        {heat}
        {plan.paths.map((line, i) => (
          <polygon
            key={i}
            points={line.join(" ")}
            fill="var(--card)"
            stroke="var(--muted)"
            strokeDasharray="9 6"
            strokeWidth="3"
          />
        ))}
      </g>
      {grid && (
        <rect
          x={view[0]}
          y={view[1]}
          width={view[2]}
          height={view[3]}
          fill={"url(#" + id + "g)"}
        />
      )}
      <g
        stroke={grid ? "var(--ink)" : "#234941"}
        strokeLinejoin="round"
        fill="none"
        strokeWidth={grid ? 3 * k : 5}
      >
        {Object.values(plan.zones).map((poly, i) => (
          <polygon key={i} points={poly.join(" ")} />
        ))}
        <polygon points={plan.outline.join(" ")} strokeWidth={7 * k} />
        {plan.walls.map((l, i) => (
          <polyline key={i} points={l.join(" ")} strokeWidth={8 * k} />
        ))}
      </g>
      {children}
      {plan.openings.map((o) => {
        const state = states[o.id]?.value;
        return (
          <g
            key={o.id}
            onClick={(e) => {
              if (select) {
                e.stopPropagation();
                select(o.id);
              }
            }}
            style={{ cursor: select ? "pointer" : undefined }}
          >
            <title>
              {o.name} ·{" "}
              {state == null ? "Нет данных" : state ? "Открыто" : "Закрыто"}
            </title>
            <polyline
              stroke="#fff"
              points={[o.a, o.b].join(" ")}
              strokeWidth={18 * k}
            />
            <polyline
              stroke={state == null ? "#ed9405" : state ? "#00865f" : "#475467"}
              points={[o.a, o.b].join(" ")}
              strokeWidth={10 * k}
              strokeDasharray={state ? "10 6" : undefined}
            />
            {o.kind === "door" && (
              <path
                d={
                  "M" +
                  o.a +
                  "l" +
                  [
                    (o.b[0] - o.a[0]) * 0.65 - (o.b[1] - o.a[1]) * 0.6,
                    (o.b[1] - o.a[1]) * 0.65 + (o.b[0] - o.a[0]) * 0.6,
                  ]
                }
                stroke="#234941"
                strokeWidth={5 * k}
              />
            )}
          </g>
        );
      })}
    </>
  );
}
export function Tools({
  metric,
  onMetric,
  mode,
  onMode,
  minutes,
  setMinutes,
}: {
  metric: Metric;
  onMetric: (m: Metric) => void;
  mode: number;
  onMode: (v: number) => void;
  minutes?: number;
  setMinutes?: (v: number) => void;
}) {
  const Icon = icons[metric];
  return (
    <div className="gp-tools">
      <label className="gp-metric">
        <Icon />
        <select
          aria-label="Параметр карты"
          value={metric}
          onChange={(e) => onMetric(e.target.value as Metric)}
        >
          {Object.entries(metrics).map(([m, v]) => (
            <option key={m} value={m}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="gp-switch">
        {modes.slice(0, setMinutes ? 3 : 2).map((x, i) => (
          <button key={x} aria-pressed={i === mode} onClick={() => onMode(i)}>
            {x}
          </button>
        ))}
      </div>
      {mode === 2 && (
        <select
          aria-label="Интервал динамики"
          value={minutes}
          onChange={(e) => setMinutes?.(+e.target.value)}
        >
          {[1, 5, 15, 60].map((n) => (
            <option key={n} value={n}>
              {n} мин
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
export function Legend({
  metric,
  mode,
  range,
  fixed,
  lines,
}: {
  fixed?: boolean;
  lines?: boolean;
  metric: Metric;
  mode: number;
  range: Pt;
}) {
  return (
    <div className="gp-legend">
      <small>
        {modes[mode]} · {unit(metric, mode)}
      </small>
      <b>
        {fixed ? "≤ " : ""}
        {fmt(range[0])}
      </b>
      <div
        style={{
          background:
            "linear-gradient(90deg," +
            rgb.map((c) => "rgb(" + c + ")").join(",") +
            ")",
        }}
      >
        {lines &&
          Array.from({ length: 7 }, (_, i) => (
            <i
              key={i}
              style={{ left: (i + 1) * 12.5 + "%" }}
              title={
                fmt(range[0] + ((range[1] - range[0]) * (i + 1)) / 8, 2) +
                " " +
                unit(metric, mode)
              }
            />
          ))}
      </div>
      <b>
        {fixed ? "≥ " : ""}
        {fmt(range[1])}
      </b>
      <small>
        <i /> Нет данных
      </small>
    </div>
  );
}
export function stations(w: Space, sensors: Sensor[]) {
  const groups = new Map<string, Sensor[]>();
  for (const s of sensors) {
    const point = w.points[s.id];
    if (!point || !s.enabled) continue;
    const key = s.zone + "/" + point.join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  return [...groups.values()].map((group) =>
    group.sort(
      (a, b) =>
        Object.keys(metrics).indexOf(a.metric) -
        Object.keys(metrics).indexOf(b.metric),
    ),
  );
}

export function StationRows({
  group,
  metric,
  samples,
  offline,
  onSelect,
}: {
  group: Sensor[];
  metric: Metric;
  samples: Sample[];
  offline: Set<number>;
  onSelect?: (s: Sensor) => void;
}) {
  return (
    <div className="gp-station-rows">
      {group.map((s) => {
        const Icon = icons[s.metric];
        const v = offline.has(s.id) ? null : val(s, 0, samples);
        const issue =
          v != null && (v < s.threshold.low || v > s.threshold.high);
        const row = (
          <>
            <Icon />
            <span>{metrics[s.metric]}</span>
            <b className={issue ? "gp-abnormal" : ""}>
              {v == null
                ? offline.has(s.id)
                  ? "Нет связи"
                  : "—"
                : measure(v, 0, s.metric)}
            </b>
          </>
        );
        return onSelect ? (
          <button
            className="gp-reading"
            key={s.id}
            aria-pressed={metric === s.metric}
            title={s.code}
            onClick={() => onSelect(s)}
          >
            {row}
          </button>
        ) : (
          <div
            key={s.id}
            className="gp-reading"
            data-active={metric === s.metric}
          >
            {row}
          </div>
        );
      })}
    </div>
  );
}

export function Heat({
  w: original,
  metric,
  mode,
  sensors,
  samples = [],
  range,
  pick,
  hole,
  current,
  mini = false,
  lines = true,
  labels = true,
}: {
  w: Space;
  metric: Metric;
  mode: number;
  sensors: Sensor[];
  samples?: Sample[];
  range: Pt;
  pick: (zone: number, id: number, metric?: Metric) => void;
  hole?: (id: string) => void;
  current?: number;
  mini?: boolean;
  lines?: boolean;
  labels?: boolean;
}) {
  const { all } = useApp();
  const w = useMemo(() => displaySpace(original), [original]);
  const [hover, setHover] = useState(0);
  const [zoom, setZoom] = useState(false);
  const alerts = new Set(all.alerts.map((x) => x.sensor));
  const offline = new Set(
    all.alerts.filter((a) => a.kind === "offline").map((a) => a.sensor),
  );
  const groups = stations(w, sensors);
  const list = groups.flat().filter((s) => s.metric === metric);
  const value = (s: Sensor) =>
    offline.has(s.id) ? null : val(s, mode, samples);
  const pts = list.flatMap((s) => {
    const v = value(s);
    return v == null ? [] : [{ p: w.points[s.id], z: s.zone, v }];
  });
  const heat = useMemo(
    () => field(w, metric, pts, range, lines),
    [
      JSON.stringify([
        w.plan,
        Object.values(w.states).map((s) => s.value),
        metric,
        pts,
        range,
        lines,
      ]),
    ],
  );
  const hovered = groups.find((g) => g.some((s) => s.id === hover));
  const [hx, hy] = w.points[hover] || [0, 0];
  const boxes: { x: number; y: number; half: number }[] = [];
  return (
    <div className="gp-field">
      {!mini && (
        <button
          className="gp-zoom"
          aria-pressed={zoom}
          onClick={() => setZoom(!zoom)}
        >
          {zoom ? "−  Весь план" : "+  Увеличить план"}
        </button>
      )}
      <div className={zoom ? "gp-enlarged" : ""}>
        <svg
          className="gp-map"
          viewBox="0 0 1000 600"
          aria-label="Тепловая карта"
        >
          <Base
            plan={w.plan}
            states={w.states}
            heat={
              <Surface
                key={JSON.stringify([
                  w.plan,
                  metric,
                  mode,
                  lines,
                  pts.map((q) => q.p),
                ])}
                frame={heat}
              />
            }
            select={hole}
          >
            {Object.entries(w.plan.zones).map(([k, poly]) => {
              const zone = all.zones.find((z) => z.id === +k);
              if (!zone) return null;
              const [x, cy] = center(poly),
                y = mini
                  ? cy
                  : cy -
                    Math.min(
                      88,
                      (cy - Math.min(...poly.map((q) => q[1]))) * 0.68,
                    ),
                vs = pts.filter((p) => p.z === +k).map((p) => p.v);
              const text = measure(mean(vs), mode, metric);
              const width =
                Math.max(...poly.map((q) => q[0])) -
                Math.min(...poly.map((q) => q[0]));
              const size = Math.min(mini ? 1 : 0.9, width / 244);
              const title = zone.position + " · " + zone.crop.slice(0, 11);
              const half = mini ? 110 : Math.max(66, title.length * 7 + 15);
              return (
                <g key={k} className="gp-hot" onClick={() => pick(+k, 0)}>
                  <polygon points={poly.join(" ")} fill="transparent" />
                  <g
                    transform={
                      "translate(" + x + " " + y + ") scale(" + size + ")"
                    }
                  >
                    <rect
                      x={-half}
                      y={mini ? -46 : -21}
                      width={2 * half}
                      height={mini ? 92 : 42}
                      rx="13"
                      fill="#ffffffed"
                    />
                    <text
                      y={mini ? -9 : 8}
                      fontSize={mini ? 26 : 24}
                      fontWeight={mini ? 500 : 650}
                      fill="#183c35"
                      textAnchor="middle"
                    >
                      {title}
                    </text>
                    {mini && (
                      <text
                        y={27}
                        fontSize={29}
                        fontWeight="680"
                        fill="#123d31"
                        textAnchor="middle"
                      >
                        {text}
                      </text>
                    )}
                  </g>
                </g>
              );
            })}
            {groups.map((group) => {
              const probe = group.find((s) => s.metric === metric);
              const s =
                (mini ? group.find((q) => alerts.has(q.id)) : probe) ??
                group[0];
              const hot =
                  alerts.has(s.id) ||
                  (!probe && group.some((q) => alerts.has(q.id))),
                warn = samples.find((p) => p.id === s.id)?.warning;
              if (mini && !hot) return null;
              const [x, y] = w.points[s.id],
                v = probe ? value(s) : null;
              const active = group.some((q) => q.id === current);
              const label =
                v == null ? "—" : (mode && v > 0 ? "+" : "") + fmt(v);
              const half = Math.max(32, label.length * 6.6 + 9);
              // Широкие подписи люксов и ppm оставляем на своей стороне перегородки.
              const xs = (w.plan.zones[s.zone] || []).map((q) => q[0]);
              const low = Math.min(...xs) + half + 7,
                high = Math.max(...xs) - half - 7;
              const cx =
                low <= high
                  ? Math.max(low, Math.min(high, x))
                  : Math.max(half + 7, Math.min(993 - half, x));
              const show =
                !mini &&
                labels &&
                probe &&
                !boxes.some(
                  (b) =>
                    Math.abs(b.x - cx) < b.half + half + 4 &&
                    Math.abs(b.y - y) < 44,
                );
              if (show) boxes.push({ x: cx, y, half });
              const click = () => {
                setHover(0);
                pick(s.zone, s.id, s.metric);
              };
              return (
                <g
                  key={s.id}
                  transform={"translate(" + x + " " + y + ")"}
                  className="gp-probe"
                  tabIndex={0}
                  role="button"
                  aria-label={
                    s.code + " · " + measure(value(s), mode, s.metric)
                  }
                  aria-pressed={active}
                  onPointerEnter={(e) => {
                    if (!mini && e.pointerType === "mouse") setHover(s.id);
                  }}
                  onPointerLeave={() => setHover(0)}
                  onFocus={() => {
                    if (!mini) setHover(s.id);
                  }}
                  onBlur={() => setHover(0)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      click();
                    }
                    if (e.key === "Escape") setHover(0);
                  }}
                  onClick={click}
                >
                  {show ? (
                    <>
                      <rect
                        x={cx - x - half}
                        y={-19}
                        rx={11}
                        width={half * 2}
                        height={38}
                        fill={v == null ? "#576671" : "#102931ed"}
                        stroke="#fff"
                        strokeWidth={active ? 4 : 1.6}
                        strokeOpacity={active ? 1 : 0.8}
                      />
                      <text
                        x={cx - x}
                        y="8"
                        textAnchor="middle"
                        fill="#fff"
                        fontSize="22"
                        fontWeight="640"
                      >
                        {label}
                      </text>
                    </>
                  ) : (
                    <circle
                      r={15}
                      stroke="#fff"
                      strokeWidth="4"
                      fill={v == null ? "#657481" : "#12312f"}
                    />
                  )}
                  {(hot || warn) && (
                    <g
                      transform={
                        show
                          ? "translate(" +
                            (cx - x + (x < cx ? half - 4 : 4 - half)) +
                            " -15)"
                          : ""
                      }
                    >
                      <circle
                        r="16"
                        stroke="#fff"
                        strokeWidth="3"
                        fill={hot ? "#c73b36" : "#b46c0b"}
                      />
                      <text
                        textAnchor="middle"
                        y={9}
                        fill="white"
                        fontSize={25}
                        fontWeight="750"
                      >
                        !
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </Base>
        </svg>
      </div>
      {hovered && !mini && (
        <div
          className="gp-float"
          role="tooltip"
          style={{
            [hx > 500 ? "right" : "left"]:
              (hx > 500 ? 1000 - hx : hx) / 10 + 5 + "%",
            top: Math.max(0, Math.min(100, (hy - 140) / 3.2)) + "%",
            transform:
              "translateY(-" +
              Math.max(0, Math.min(100, (hy - 140) / 3.2)) +
              "%)",
          }}
        >
          <small>
            {all.zones.find((z) => z.id === hovered[0].zone)?.crop} · Сейчас
          </small>
          <StationRows
            group={hovered}
            metric={metric}
            samples={samples}
            offline={offline}
          />
        </div>
      )}
    </div>
  );
}
