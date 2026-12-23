import { type Sensor, type Metric, fmt, units } from "./api";
export type Pt = [number, number];
export type Line = [Pt, Pt];
export type Hole = {
  id: string;
  name: string;
  a: Pt;
  b: Pt;
  kind: "door" | "window";
};
export type Plan = {
  outline: Pt[];
  zones: Record<number, Pt[]>;
  walls: Line[];
  paths: Pt[][];
  openings: Hole[];
  scale: number | null;
};
export type Placement = { point: Pt; zone: number };
export type Draft = {
  plan: Plan;
  placements: Record<number, Placement>;
  base: number;
};
export type Space = {
  plan: Plan;
  revision: number;
  points: Record<number, Pt>;
  draft?: Draft;
  published: boolean;
  states: Record<
    string,
    {
      value: boolean | null;
      at: string;
      last?: boolean;
      offline?: boolean;
      channel?: number;
      inverted?: boolean;
      source: string;
    }
  >;
  journal: {
    id: number;
    at: string;
    title: string;
    actor__username: string;
    kind: string;
  }[];
  profiles: Record<string, Partial<Record<Metric, Pt>>>;
  overrides: Record<number, Partial<Record<Metric, Pt>>>;
};
export type Sample = {
  id: number;
  delta: number | null;
  value: number | null;
  warning?: { delta: number; nearby: number };
};
export const path = (id: number) => "workspace/" + id + "/";
export const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const edges = (poly: Pt[]): Line[] =>
  poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
export const walls = (p: Plan) => [
  ...edges(p.outline),
  ...Object.values(p.zones).flatMap(edges),
  ...p.walls,
];
export const area = (p: Pt[]) =>
  Math.abs(edges(p).reduce((s, [a, b]) => s + a[0] * b[1] - a[1] * b[0], 0)) /
  2;
const cross = (a: Pt, b: Pt, p: Pt) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
export function inside(poly: Pt[] = [], p: Pt) {
  let ok = false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      c = cross(a, b, p);
    if (Math.abs(c) < 1e-6 && dist(a, p) + dist(p, b) <= dist(a, b) + 1e-5)
      return true;
    if (a[1] > p[1] !== b[1] > p[1] && c > 0 === b[1] > a[1]) ok = !ok;
  }
  return ok;
}
export function center(poly: Pt[]): Pt {
  const a = poly.reduce(
    (q, p) => [q[0] + p[0] / poly.length, q[1] + p[1] / poly.length] as Pt,
    [0, 0] as Pt,
  );
  return inside(poly, a) ? a : mid(poly[0], poly[1]);
}
export const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b) / values.length : null;
export const modes = ["Показания", "Отклонения", "Динамика"];
export const unit = (m: Metric, mode: number) =>
  mode && ["air", "soil"].includes(m) ? "п.п." : units[m];
export function val(s: Sensor, mode: number, samples: Sample[]) {
  const sample = samples.find((p) => p.id === s.id);
  const v = sample ? sample.value : s.trend?.at(-1);
  if (!s.enabled || v == null) return null;
  if (mode === 2) return sample?.delta ?? null;
  if (mode === 1)
    return v - Math.min(s.threshold.high, Math.max(s.threshold.low, v));
  return v;
}
// Reference scales do not drift when probes come online or a scenario starts.
const scales: Record<Metric, [number, number, number, number]> = {
  // low, high, signed interval, smallest meaningful auto step
  temperature: [18, 30, 5, 0.2],
  air: [45, 85, 15, 0.5],
  soil: [35, 80, 15, 0.5],
  light: [0, 60000, 20000, 250],
  co2: [350, 1500, 350, 10],
};
export function domain(
  m: Metric,
  mode: number,
  values: number[],
  fixed = false,
): Pt {
  const [lo, hi, d, step] = scales[m];
  if (fixed || !values.length) return mode ? [-d, d] : [lo, hi];
  const min = Math.min(...values),
    max = Math.max(...values);
  const round = (n: number) => Number((n * step).toFixed(2));
  if (mode) {
    const cap = round(Math.max(2, Math.ceil(Math.max(-min, max) / step)));
    return [-cap, cap];
  }
  // Don't stretch sensor noise to the entire colour ramp.
  const pad = Math.max(0, (4 * step - (max - min)) / 2);
  return [
    round(Math.floor((min - pad) / step)),
    round(Math.ceil((max + pad) / step)),
  ];
}
export const rgb = [
  [49, 62, 185],
  [21, 125, 236],
  [12, 192, 226],
  [36, 208, 166],
  [137, 220, 117],
  [244, 224, 79],
  [255, 166, 53],
  [248, 91, 47],
  [208, 38, 64],
];
export function paint(v: number, [lo, hi]: Pt) {
  const i = Math.max(
      0,
      Math.min(rgb.length - 1, ((v - lo) * (rgb.length - 1)) / (hi - lo)),
    ),
    a = Math.min(rgb.length - 2, Math.floor(i));
  return rgb[a].map((n, j) => Math.round(n + (i - a) * (rgb[a + 1][j] - n)));
}

// Trace equal-value segments within the same zone. Triangulating cells resolves saddle points.
export function isolines(
  grid: Float64Array,
  zones: Int32Array,
  width: number,
  range: Pt,
) {
  const step = 1000 / width;
  const lines: string[] = [];
  const dot = (a: number, b: number, t: number) => {
    const u = (t - grid[a]) / (grid[b] - grid[a]);
    const x = ((a % width) + 0.5 + u * ((b % width) - (a % width))) * step;
    const y =
      (Math.floor(a / width) +
        0.5 +
        u * (Math.floor(b / width) - Math.floor(a / width))) *
      step;
    return x.toFixed(1) + " " + y.toFixed(1);
  };
  function triangle(a: number, b: number, c: number, t: number) {
    const l = grid[a] < t,
      m = grid[b] < t,
      r = grid[c] < t;
    if (l === m && m === r) return;
    const first = l !== m ? dot(a, b, t) : dot(a, c, t);
    const last = m !== r ? dot(b, c, t) : dot(a, c, t);
    if (first !== last) lines.push("M" + first + "L" + last);
  }
  for (let a = 0; a < grid.length - width - 1; a++) {
    const b = a + 1,
      c = a + width,
      d = c + 1;
    if (
      !zones[a] ||
      b % width === 0 ||
      zones[a] !== zones[b] ||
      zones[a] !== zones[c] ||
      zones[a] !== zones[d]
    )
      continue;
    const min = Math.min(grid[a], grid[b], grid[c], grid[d]);
    const max = Math.max(grid[a], grid[b], grid[c], grid[d]);
    for (let i = 1; i < 8; i++) {
      const t = range[0] + ((range[1] - range[0]) * i) / 8;
      if (min >= t || max < t) continue;
      triangle(a, b, d, t);
      triangle(a, c, d, t);
    }
  }
  return lines.join("");
}
export const measure = (v: number | null, mode: number, m: Metric) =>
  v === null ? "—" : (mode && v > 0 ? "+" : "") + fmt(v) + " " + unit(m, mode);
export function field(
  w: Space,
  m: Metric,
  points: { p: Pt; z: number; v: number }[],
  range: Pt,
  contours = true,
) {
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d")!;
  canvas.width = 150;
  canvas.height = 90;
  const img = ctx.createImageData(150, 90);
  const grid = new Float64Array(150 * 90),
    ids = new Int32Array(150 * 90);
  const doors = w.plan.openings.filter(
    (o) =>
      o.kind === "door" &&
      w.states[o.id]?.value &&
      m !== "soil" &&
      m !== "light",
  );
  const blocks = walls(w.plan);
  const visible = (a: Pt, b: Pt) => {
    for (const [c, d] of blocks) {
      if (
        cross(a, b, c) * cross(a, b, d) < 0 &&
        cross(c, d, a) * cross(c, d, b) < 0
      ) {
        const t = cross(c, d, a) / (cross(c, d, a) - cross(c, d, b)),
          p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (
          !doors.some(
            (o) => dist(o.a, p) + dist(p, o.b) <= dist(o.a, o.b) + 0.1,
          )
        )
          return false;
      }
    }
    return inside(w.plan.outline, mid(a, b));
  };
  const gates = doors.map((o) => mid(o.a, o.b));
  const links = gates.map((a) =>
    gates.map((b) => (visible(a, b) ? dist(a, b) : Infinity)),
  );
  for (let k = 0; k < gates.length; k++)
    for (let i = 0; i < gates.length; i++)
      for (let j = 0; j < gates.length; j++)
        links[i][j] = Math.min(links[i][j], links[i][k] + links[k][j]);
  const costs = points.map(({ p }) =>
    gates.map((_, i) =>
      Math.min(
        ...gates.map((a, j) =>
          visible(p, a) ? dist(p, a) + links[i][j] : Infinity,
        ),
      ),
    ),
  );
  const zones = Object.entries(w.plan.zones);
  for (let y = 0; y < 90; y++)
    for (let x = 0; x < 150; x++) {
      const a: Pt = [((x + 0.5) * 1000) / 150, ((y + 0.5) * 600) / 90];
      const z = zones.find(([, poly]) => inside(poly, a))?.[0];
      if (!z) continue;
      let sum = 0,
        total = 0;
      const via = gates.map((g) => (visible(g, a) ? dist(g, a) : Infinity));
      points.forEach(({ p, z: zone, v }, i) => {
        if (+z !== zone && !doors.length) return;
        let len = visible(a, p) ? dist(a, p) : Infinity;
        if (!isFinite(len))
          via.forEach((v, j) => (len = Math.min(len, v + costs[i][j])));
        const weight = 1 / (len * len + 16);
        sum += weight * v;
        total += weight;
      });
      if (total) {
        const i = y * 150 + x;
        grid[i] = sum / total;
        ids[i] = +z;
        img.data.set([...paint(grid[i], range), 255], i * 4);
      }
    }
  ctx.putImageData(img, 0, 0);
  return {
    image: canvas.toDataURL(),
    lines: contours ? isolines(grid, ids, 150, range) : "",
  };
}

export type View = [number, number, number, number];
export function fitPlan(plan: Plan, extra: Pt[] = []): View {
  const points = [
    ...plan.outline,
    ...Object.values(plan.zones).flat(),
    ...plan.paths.flat(),
    ...plan.walls.flat(),
    ...plan.openings.flatMap((o) => [o.a, o.b]),
    ...extra,
  ].filter(Boolean);
  if (!points.length) return [0, 0, 1000, 600];
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity;
  for (const [x, y] of points) {
    l = Math.min(l, x);
    r = Math.max(r, x);
    t = Math.min(t, y);
    b = Math.max(b, y);
  }
  const size = Math.max((r - l) / 900, (b - t) / 540, 0.04);
  return [
    (l + r) / 2 - 500 * size,
    (t + b) / 2 - 300 * size,
    1000 * size,
    600 * size,
  ];
}

// Map the whole published plan into the heat raster. Never transform stored coordinates.
export function displaySpace(space: Space): Space {
  const { plan, points } = space;
  const [x, y, width] = fitPlan(plan);
  if (x === 0 && y === 0 && width === 1000) return space;
  const factor = 1000 / width;
  const map = ([a, b]: Pt): Pt => [(a - x) * factor, (b - y) * factor];
  return {
    ...space,
    plan: {
      ...plan,
      outline: plan.outline.map(map),
      zones: Object.fromEntries(
        Object.entries(plan.zones).map(([id, line]) => [id, line.map(map)]),
      ),
      walls: plan.walls.map(([a, b]) => [map(a), map(b)]),
      paths: plan.paths.map((poly) => poly.map(map)),
      openings: plan.openings.map((o) => ({ ...o, a: map(o.a), b: map(o.b) })),
      scale: plan.scale ? plan.scale / factor : null,
    },
    points: Object.fromEntries(
      Object.entries(points).map(([id, p]) => [id, p ? map(p) : p]),
    ),
  };
}

// 'from' and 'to' are positions in the viewport as fractions of its size.
export function camera(view: View, from: Pt, to: Pt, ratio: number): View {
  const width = Math.min(500_000_000, Math.max(20, view[2] * ratio));
  const height = width * 0.6;
  return [
    view[0] + from[0] * view[2] - to[0] * width,
    view[1] + from[1] * view[3] - to[1] * height,
    width,
    height,
  ];
}
export function gridStep(scale: number | null, width: number) {
  const base = scale ? Math.max(8, 1 / scale) : 20;
  return base * 2 ** Math.round(Math.log2((width * 0.02) / base));
}
