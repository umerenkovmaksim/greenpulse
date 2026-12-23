import { test, expect } from "vitest";
import {
  camera,
  fitPlan,
  displaySpace,
  type View,
  type Pt,
  domain,
  paint,
  rgb,
  isolines,
  val,
  type Space,
} from "./spatial";
import { metrics, type Sensor, type Metric } from "../../lib/api";
import { stations } from "./MapView";

test("Все шкалы сохраняют пределы, симметрию и контраст", () => {
  for (const key of Object.keys(metrics) as Metric[]) {
    const range = domain(key, 0, [10, 20, 30]);
    expect(range[0]).toBeLessThanOrEqual(10);
    expect(range[1]).toBeGreaterThanOrEqual(30);
    expect(paint(range[0] - 1, range)).toEqual(rgb[0]);
    expect(paint(range[1] + 1, range)).toEqual(rgb.at(-1));
    expect(domain(key, 0, [20], true)).toEqual(domain(key, 0, [999], true));
    for (const mode of [1, 2]) {
      const [a, b] = domain(key, mode, [-13, 3]);
      expect(a).toEqual(-b);
      expect(a).toBeLessThanOrEqual(-13);
      expect(paint(0, [a, b])).toEqual(rgb[4]);
    }
  }
  const [a, b] = domain("temperature", 0, [24.1, 24.12]);
  expect(b - a).toBeGreaterThanOrEqual(0.79);
  expect(b - a).toBeLessThan(2);
});
test("Изолинии не проходят между зонами и через пропуски", () => {
  const grid = Float64Array.of(0, 8, 0, 8);
  const lines = (ids: number[]) =>
    isolines(grid, new Int32Array(ids), 2, [0, 8]);
  expect(lines([1, 1, 1, 1])).toContain("M500.0");
  expect(lines([1, 1, 1, 1])).not.toContain("NaN");
  expect(lines([1, 2, 1, 2])).toBe("");
  expect(lines([1, 1, 0, 1])).toBe("");
  expect(
    isolines(new Float64Array(4), Int32Array.of(1, 1, 1, 1), 2, [-2, 2]),
  ).toBe("");
});
test("Точки разделяются по зоне и координатам, показания сохраняются", () => {
  const w = {
    points: {
      1: [100, 100],
      2: [100, 100],
      3: [100, 100],
      4: [99, 100],
      5: [100, 100],
    },
  } as unknown as Space;
  const list = [1, 2, 3, 4, 5].map(
    (id) =>
      ({
        id,
        metric: id === 2 ? "air" : "temperature",
        zone: id === 3 ? 2 : 1,
        enabled: id !== 5,
        trend: [22],
        threshold: { low: 18, high: 30 },
      }) as Sensor,
  );
  expect(stations(w, list).map((g) => g.map((s) => s.id))).toEqual([
    [1, 2],
    [3],
    [4],
  ]);
  const s = list[0],
    samples = [{ id: 1, value: 31.5, delta: -0.5 }];
  expect([0, 1, 2].map((mode) => val(s, mode, samples))).toEqual([
    31.5, 1.5, -0.5,
  ]);
  expect(val(s, 0, [{ id: 1, value: null, delta: null }])).toBeNull();
  expect(val(s, 2, [])).toBeNull();
});

test("Масштаб под курсором, две оси сдвига и свободный холст", () => {
  const base: View = [0, 0, 1000, 600];
  const zoom = camera(base, [0.2, 0.7], [0.2, 0.7], 0.5);
  expect(zoom).toEqual([100, 210, 500, 300]);
  expect(camera(zoom, [0.2, 0.7], [0.2, 0.7], 2)).toEqual(base);
  expect(camera(base, [0.1, 0.2], [0.6, 0.7], 1)).toEqual([
    -500, -300, 1000, 600,
  ]);
  expect(camera(base, [0.5, 0.5], [0.5, 0.5], 2)).toEqual([
    -500, -300, 2000, 1200,
  ]);
});
test("Карта целиком включает вынесенные за прежнюю рамку зоны и приборы", () => {
  const poly: Pt[] = [
    [-1900, -900],
    [-100, -900],
    [-100, 180],
    [-1900, 180],
  ];
  const original = {
    plan: {
      outline: poly,
      zones: { 1: poly },
      walls: [],
      paths: [],
      openings: [{ id: "d", kind: "door", a: [-1900, -900], b: [-1800, -900] }],
      scale: 0.1,
    },
    points: { 2: [-1000, -360] },
  } as unknown as Space;
  const projected = displaySpace(original);
  expect(projected.points[2]).toEqual([500, 300]);
  expect(projected.plan.outline[0]).toEqual([50, 30]);
  expect(projected.plan.openings[0].b).toEqual([100, 30]);
  expect(projected.plan.scale).toBe(0.2);
  expect(original.points[2]).toEqual([-1000, -360]);
  expect(fitPlan(original.plan, [[3000, 0]])[2]).toBeGreaterThan(4900);
});
