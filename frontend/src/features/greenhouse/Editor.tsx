import { useState, useMemo, useEffect } from "react";
import { usePlanView } from "./usePlanView";
import {
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Save,
  Check,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Base } from "./MapView";
import { api, change, fmt, useApp, metrics } from "../../lib/api";
import {
  type Draft,
  type Pt,
  type Line,
  type Space,
  fitPlan,
  gridStep,
  inside,
  path,
  walls,
  edges,
  dist,
  mid,
  center,
} from "./spatial";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
} from "../../ui/dialog";

const tools = [
  "Датчики",
  "Контур",
  "Зона",
  "Стена",
  "Дверь",
  "Окно",
  "Проход",
  "Линейка",
  "Вершины",
  "Масштаб",
  "Удалить",
];
type Pending = {
  ids: number[];
  point: Pt;
  zone: number;
  revision: number;
  info: { alerts: number[]; runs: number[] };
};
function project([a, b]: Line, p: Pt) {
  const u = Math.min(
    1,
    Math.max(
      0,
      ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) /
        (dist(a, b) ** 2 || 1),
    ),
  );
  return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])] as Pt;
}
export function Editor({ w, selected }: { w: Space; selected: number }) {
  const { admin, edit, live, house } = useApp();
  const url = path(house!.id);
  const [draft, setDraft] = useState<Draft | undefined>(w.draft || undefined);
  const [tool, setTool] = useState(0),
    [work, make] = useState<Pt[]>([]),
    [zone, pickZone] = useState(live.zones[0]?.id || 0);
  const [line, ruler] = useState<Line>(),
    [meters, length] = useState(""),
    [snap, grid] = useState(true);
  const [chosen, select] = useState<number[]>(selected ? [selected] : []);
  const [pending, confirm] = useState<Pending>(),
    [busy, wait] = useState(false);
  const [history, push] = useState<Draft[]>([]),
    [future, redo] = useState<(Draft | Pt)[]>([]);
  const [ghost, preview] = useState<Pt>();
  const base: Draft = { base: w.revision, plan: w.plan, placements: {} };
  const cur = draft || base,
    plan = cur.plan;
  const old = cur.base !== w.revision;
  const pt = (id: number) => cur.placements[id]?.point || w.points[id];
  // Кэшируем приборы в одной точке, пока меняется область просмотра.
  const stations = useMemo(() => {
    const buckets = new Map<string, number[]>();
    const ids = new Map<number, number[]>();
    for (const s of live.sensors) {
      const p = pt(s.id);
      if (!p) continue;
      const tag = (cur.placements[s.id]?.zone || s.zone) + "/" + p.join(",");
      const list = buckets.get(tag) || [];
      list.push(s.id);
      buckets.set(tag, list);
      ids.set(s.id, list);
    }
    return ids;
  }, [w.points, draft, live.sensors]);
  const group = (id: number) => stations.get(id) ?? [];
  const groups = live.sensors.filter(
    (s) => pt(s.id) && group(s.id)[0] === s.id,
  );
  const bad = live.sensors.filter(
    (s) =>
      !pt(s.id) ||
      !inside(plan.zones[cur.placements[s.id]?.zone || s.zone], pt(s.id)),
  );
  const conflicts = bad.length || live.zones.some((z) => !plan.zones[z.id]);
  const current = chosen.length ? group(chosen[0]) : [];
  function modify(apply: (d: Draft) => void) {
    const d = structuredClone(cur);
    apply(d);
    push([...history.slice(-49), cur]);
    redo([]);
    setDraft(d);
  }
  // Незавершённый контур отменяем по точкам, готовые объекты — целиком.
  const canUndo = !busy && (work.length > 0 || history.length > 0);
  const canRedo = !busy && future.length > 0;
  function undoStep() {
    if (!canUndo) return;
    if (work.length) {
      redo([...future, work.at(-1)!]);
      make(work.slice(0, -1));
      return;
    }
    redo([...future, cur]);
    setDraft(history.at(-1));
    push(history.slice(0, -1));
    ruler(undefined);
  }
  function redoStep() {
    const next = future.at(-1);
    if (!canRedo || !next) return;
    redo(future.slice(0, -1));
    if (Array.isArray(next)) {
      make([...work, next]);
      return;
    }
    push([...history, cur]);
    setDraft(next);
    ruler(undefined);
  }
  useEffect(() => {
    if (!admin || pending || busy) return;
    function onKey(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        (event.code !== "KeyZ" && event.key.toLowerCase() !== "z") ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable], [role=dialog]"))
      )
        return;
      if (event.shiftKey ? !canRedo : !canUndo) return;
      event.preventDefault();
      if (event.shiftKey) redoStep();
      else undoStep();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  function addPoint(p: Pt) {
    redo([]);
    make([...work, p]);
  }
  function mode(i: number) {
    redo((steps) => steps.filter((step) => !Array.isArray(step)));
    setTool(i);
    make([]);
    ruler(undefined);
  }
  function fit() {
    return fitPlan(plan, [
      ...groups.map((s) => pt(s.id)),
      ...work,
      ...(line || []),
    ]);
  }
  const { view, setView, magnify, bind } = usePlanView(fit, begin, () =>
    preview(undefined),
  );
  const k = view[2] / 1000;
  function point([x, y]: Pt): Pt {
    if (!snap || tool === 7 || tool === 9) return [x, y];
    const step = gridStep(plan.scale, view[2]);
    return [Math.round(x / step) * step, Math.round(y / step) * step];
  }
  function finish() {
    if (work.length < 3) return;
    modify((d) => {
      if (tool === 1) d.plan.outline = work;
      else if (tool === 2) d.plan.zones[zone] = work;
      else d.plan.paths.push(work);
    });
    make([]);
  }
  function draw(p: Pt) {
    if ([1, 2, 6].includes(tool)) {
      if (work.length >= 3 && dist(work[0], p) < 12 * k) finish();
      else if (!work.length || dist(work.at(-1)!, p) > 1) addPoint(p);
      return;
    }
    const nearest = walls(plan).sort(
      (a, b) => dist(project(a, p), p) - dist(project(b, p), p),
    )[0];
    if (tool === 9) {
      ruler(nearest);
      length(
        plan.scale ? String(+(dist(...nearest) * plan.scale).toFixed(3)) : "",
      );
      return;
    }
    if ([4, 5].includes(tool)) {
      const [a, b] = nearest,
        n = dist(a, b);
      if (n < 12) return toast.error("Выберите более длинную стену");
      const v = Math.min(40, n / 3),
        t = Math.max(v, Math.min(n - v, dist(a, project(nearest, p))));
      const at = (d: number): Pt => [
        a[0] + ((b[0] - a[0]) * d) / n,
        a[1] + ((b[1] - a[1]) * d) / n,
      ];
      const name =
        (tool === 4 ? "Дверь " : "Окно ") + (plan.openings.length + 1);
      modify((d) =>
        d.plan.openings.push({
          id: crypto.randomUUID(),
          kind: tool === 4 ? "door" : "window",
          name,
          a: at(t - v),
          b: at(t + v),
        }),
      );
      return;
    }
    if (tool === 10) {
      const i = plan.openings.findIndex(
        (o) => dist(project([o.a, o.b], p), p) < 16 * k,
      );
      const j = plan.walls.findIndex((l) => dist(project(l, p), p) < 16 * k);
      const pathIndex = plan.paths.findIndex((poly) => inside(poly, p));
      if (i >= 0 || j >= 0 || pathIndex >= 0)
        modify((d) => {
          if (i >= 0) d.plan.openings.splice(i, 1);
          else if (j >= 0) d.plan.walls.splice(j, 1);
          else d.plan.paths.splice(pathIndex, 1);
        });
      return;
    }
    if (!work.length) {
      addPoint(p);
      return;
    }
    if (dist(work[0], p) < 1) return;
    const l: Line = [work[0], p];
    if (tool === 3) modify((d) => d.plan.walls.push(l));
    if (tool === 7) ruler(l);
    make([]);
  }
  async function drop(ids: number[], p: Pt) {
    const z = live.zones.find((z) => inside(plan.zones[z.id], p));
    if (!z) return toast.error("Выберите точку внутри зоны");
    if (draft && admin) {
      modify((d) =>
        ids.forEach((id) => (d.placements[id] = { zone: z.id, point: p })),
      );
      return;
    }
    try {
      const info = await api<Pending["info"]>(url, "POST", {
        action: "preview",
        ids,
        revision: w.revision,
      });
      confirm({ ids, point: p, zone: z.id, revision: w.revision, info });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function place(action: string) {
    if (!pending) return;
    wait(true);
    if (
      await change(url, "POST", { ...pending, action, confirm: pending.info })
    )
      confirm(undefined);
    wait(false);
  }
  function begin(start: Pt) {
    if (!edit) return;
    const moved = (end: Pt) => dist(start, end) > 4 * k;
    const move = (p: Pt) => preview(point(p));
    if (tool === 8) {
      const vertex = [
        ...plan.outline,
        ...Object.values(plan.zones).flat(),
        ...plan.walls.flat(),
        ...plan.paths.flat(),
      ].sort((a, b) => dist(a, start) - dist(b, start))[0];
      if (vertex && dist(vertex, start) < 24 * k)
        return {
          move,
          end: (p: Pt) => {
            if (moved(p)) moveVertex(vertex, point(p));
          },
        };
      return;
    }
    // Второй палец всё ещё может превратить нажатие в навигацию.
    if (tool !== 0)
      return {
        end: (p: Pt) => {
          if (!moved(p)) draw(point(p));
        },
      };
    const hit = groups
      .filter((s) => dist(pt(s.id), start) < 30 * k)
      .sort((a, b) => dist(pt(a.id), start) - dist(pt(b.id), start))[0];
    if (hit) {
      const ids =
        current.includes(hit.id) && chosen.length ? chosen : group(hit.id);
      return {
        move,
        end: (p: Pt) => {
          select(ids);
          if (moved(p) && dist(pt(hit.id), point(p)) > 0.01)
            drop(ids, point(p));
        },
      };
    }
    if (chosen.length)
      return {
        end: (p: Pt) => {
          if (!moved(p)) drop(chosen, point(p));
        },
      };
  }
  function moveVertex(oldPoint: Pt, p: Pt) {
    if (!p.every(Number.isFinite)) return toast.error("Проверьте длину стены");
    modify((d) => {
      const move = (v: Pt) => (dist(v, oldPoint) < 0.01 ? p : v);
      for (const [a, b] of walls(plan)) {
        if (dist(a, oldPoint) > 0.01 && dist(b, oldPoint) > 0.01) continue;
        const anchored = (q: Pt) => dist(q, project([a, b], q)) < 0.01;
        const relocate = (q: Pt): Pt => {
          const t = dist(a, q) / (dist(a, b) || 1);
          return [
            move(a)[0] * (1 - t) + move(b)[0] * t,
            move(a)[1] * (1 - t) + move(b)[1] * t,
          ];
        };
        for (const o of d.plan.openings)
          if (anchored(o.a) && anchored(o.b)) {
            o.a = relocate(o.a);
            o.b = relocate(o.b);
          }
      }
      d.plan.outline = d.plan.outline.map(move);
      for (const i in d.plan.zones) d.plan.zones[i] = d.plan.zones[i].map(move);
      d.plan.paths = d.plan.paths.map((poly) => poly.map(move));
      d.plan.walls = d.plan.walls.map(([a, b]) => [move(a), move(b)]);
    });
  }
  async function save(action: string) {
    wait(true);
    if (
      (await change(
        url,
        "POST",
        { ...cur, action, revision: cur.base },
        action === "draft" ? "Черновик сохранён" : "План опубликован",
      )) &&
      action === "publish"
    ) {
      setDraft(undefined);
      push([]);
      redo([]);
      mode(0);
    }
    wait(false);
  }
  return (
    <div className="gp-stack">
      <div className="row">
        <div className="gp-tools">
          <span className="pill">
            {draft ? "Черновик" : "Действующий план"} · {w.revision}
          </span>
          {admin && (
            <>
              <button
                className="icon"
                aria-label="Отменить"
                aria-keyshortcuts="Control+Z Meta+Z"
                title="Отменить (Ctrl+Z / ⌘Z)"
                disabled={!canUndo}
                onClick={undoStep}
              >
                <Undo2 />
              </button>
              <button
                className="icon"
                aria-label="Повторить"
                aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
                title="Повторить (Ctrl+Shift+Z / ⌘⇧Z)"
                disabled={!canRedo}
                onClick={redoStep}
              >
                <Redo2 />
              </button>
            </>
          )}
        </div>
        {admin && (
          <div className="tools">
            {draft && (
              <Button
                variant="ghost"
                onClick={async () => {
                  if (
                    await change(url, "POST", {
                      action: "discard",
                      revision: w.revision,
                    })
                  ) {
                    setDraft(undefined);
                    setView(fitPlan(w.plan, Object.values(w.points)));
                    push([]);
                    redo([]);
                    mode(0);
                  }
                }}
              >
                К действующему
              </Button>
            )}
            <Button
              variant="outline"
              disabled={busy || old}
              onClick={() => save("draft")}
            >
              <Save />
              Черновик
            </Button>
            <Button
              disabled={busy || !!conflicts || old}
              onClick={() => save("publish")}
            >
              <Check />
              Опубликовать
            </Button>
          </div>
        )}
      </div>
      {old && (
        <div className="notice">
          Действующий план изменился. Вернитесь к нему и проверьте расположение
          приборов перед публикацией.
        </div>
      )}
      <div className="gp-detail">
        <section className="panel gp-stack">
          {admin && (
            <div className="gp-tools">
              {tools.map((label, i) => (
                <button
                  key={label}
                  className="gp-tool"
                  aria-pressed={i === tool}
                  onClick={() => mode(i)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <svg
            {...bind}
            className="gp-map gp-canvas"
            aria-label="Планировка теплицы"
          >
            <Base plan={plan} states={w.states} grid view={view}>
              {Object.entries(plan.zones).map(([id, poly]) => {
                const [x, y] = center(poly);
                return (
                  <text
                    key={id}
                    x={x}
                    y={y - 44 * k}
                    textAnchor="middle"
                    fill="var(--green)"
                    fontSize={23 * k}
                    fontWeight="650"
                  >
                    {live.zones.find((z) => z.id === +id)?.crop}
                  </text>
                );
              })}
              {groups.map((s) => {
                const ids = group(s.id),
                  active = ids.some((i) => chosen.includes(i)),
                  error = bad.some((i) => ids.includes(i.id));
                const [x, y] = pt(s.id);
                return (
                  <g
                    key={s.id}
                    transform={
                      "translate(" + x + " " + y + ") scale(" + k + ")"
                    }
                  >
                    <circle
                      r={active ? 26 : 21}
                      fill={error ? "#c73b36" : active ? "#127558" : "#294a43"}
                      stroke={active ? "#7ce5ad" : "white"}
                      strokeWidth="4"
                    />
                    <text y="8" textAnchor="middle" fontSize="23" fill="white">
                      {ids.length}
                    </text>
                  </g>
                );
              })}
              {tool === 8 &&
                [
                  ...plan.outline,
                  ...Object.values(plan.zones).flat(),
                  ...plan.walls.flat(),
                  ...plan.paths.flat(),
                ].map(([x, y], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={10 * k}
                    stroke="var(--green)"
                    strokeWidth={4 * k}
                    fill="white"
                  />
                ))}
              {line && (
                <polyline
                  points={line.join(" ")}
                  stroke="#0785dc"
                  strokeWidth={7 * k}
                />
              )}
              <polyline
                points={work.join(" ")}
                stroke="var(--green)"
                strokeWidth={5 * k}
                fill="none"
              />
              {work.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={8 * k} fill="var(--green)" />
              ))}
              {ghost && (
                <circle
                  cx={ghost[0]}
                  cy={ghost[1]}
                  r={20 * k}
                  fill="#08895a80"
                  stroke="white"
                  strokeWidth={4 * k}
                />
              )}
            </Base>
          </svg>
          <div className="row">
            <div className="tools">
              <button
                className="icon"
                onClick={() => magnify(0.75)}
                title="Приблизить"
              >
                <ZoomIn />
              </button>
              <button
                className="icon"
                onClick={() => magnify(1.33)}
                title="Отдалить"
              >
                <ZoomOut />
              </button>
              <span className="gp-percent">
                {fmt(100 / k, 100 / k < 1 ? 3 : 0)}%
              </span>
              <button className="link" onClick={() => setView(fit())}>
                Весь план
              </button>
            </div>
            <label>
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => grid(e.target.checked)}
              />{" "}
              Привязка к сетке
            </label>
          </div>
          <small className="gp-gestures">
            Сдвиг — два пальца, зажатое колёсико или пробел + перетаскивание.
            Масштаб — щипок или Ctrl + прокрутка.
          </small>
        </section>
        <section className="panel gp-stack">
          <h2>{tools[tool]}</h2>
          {tool === 0 ? (
            <>
              <small>
                {edit
                  ? draft
                    ? "Перемещение в черновике исправляет размещение при публикации. Для физического переноса вернитесь к действующему плану."
                    : "Перетащите группу или выберите приборы и нажмите на нужное место."
                  : "Просмотр расположения оборудования"}
              </small>
              <select
                aria-label="Выбрать прибор"
                value={chosen[0] || 0}
                onChange={(e) =>
                  select(+e.target.value ? [+e.target.value] : [])
                }
              >
                <option value="0">Все точки · {groups.length}</option>
                {live.sensors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code}
                  </option>
                ))}
              </select>
              {current.length > 0 && (
                <>
                  <button className="link" onClick={() => select(current)}>
                    Вся группа · {current.length}
                  </button>
                  {current.map((id) => {
                    const s = live.sensors.find((s) => s.id === id)!;
                    return (
                      <label className="gp-line" key={id}>
                        <input
                          type="checkbox"
                          checked={chosen.includes(id)}
                          onChange={(e) =>
                            select(
                              e.target.checked
                                ? [...chosen, id]
                                : chosen.filter((i) => i !== id),
                            )
                          }
                        />
                        {metrics[s.metric]}
                        <small>{s.code}</small>
                      </label>
                    );
                  })}
                </>
              )}
            </>
          ) : (
            <>
              <small>
                {
                  [
                    "",
                    "Отметьте вершины нового внешнего контура.",
                    "Выберите зону и отметьте её вершины.",
                    "Укажите начало и конец стены.",
                    "Нажмите на стену в месте двери.",
                    "Нажмите на стену в месте окна.",
                    "Нарисуйте границы прохода.",
                    "Выберите две точки для измерения.",
                    "Перетащите одну из выделенных вершин. Общие вершины двигаются вместе.",
                    "Выберите стену на плане и укажите её длину.",
                    "Нажмите на окно, дверь, перегородку или проход.",
                  ][tool]
                }
              </small>
              {tool === 2 && (
                <select
                  value={zone}
                  onChange={(e) => pickZone(+e.target.value)}
                >
                  {live.zones.map((z) => (
                    <option value={z.id} key={z.id}>
                      {z.name} · {z.crop}
                    </option>
                  ))}
                </select>
              )}
              {[1, 2, 6].includes(tool) && (
                <Button disabled={work.length < 3} onClick={finish}>
                  Замкнуть контур
                </Button>
              )}
              {!!work.length && (
                <button className="link" onClick={undoStep} disabled={!canUndo}>
                  Убрать последнюю точку
                </button>
              )}
              {line && [7, 9].includes(tool) && (
                <>
                  <b>
                    {plan.scale
                      ? fmt(dist(...line) * plan.scale, 2) + " м"
                      : "Масштаб не задан"}
                  </b>
                  <Input
                    type="number"
                    placeholder="Длина в метрах"
                    value={meters}
                    onChange={(e) => length(e.target.value)}
                  />
                  <Button
                    disabled={!(+meters > 0)}
                    onClick={() =>
                      modify((d) => (d.plan.scale = +meters / dist(...line)))
                    }
                  >
                    Задать масштаб
                  </Button>
                  {tool === 9 && plan.scale && (
                    <Button
                      variant="outline"
                      disabled={!(+meters > 0)}
                      onClick={() => {
                        const [a, b] = line,
                          factor = +meters / (dist(a, b) * plan.scale!);
                        const end: Pt = [
                          a[0] + (b[0] - a[0]) * factor,
                          a[1] + (b[1] - a[1]) * factor,
                        ];
                        moveVertex(b, end);
                        ruler(undefined);
                      }}
                    >
                      Изменить длину стены
                    </Button>
                  )}
                </>
              )}
            </>
          )}
          {!!conflicts && (
            <div className="gp-stack">
              <b className="gp-alert">Конфликты размещения</b>
              {live.zones
                .filter((z) => !plan.zones[z.id])
                .map((z) => (
                  <button
                    key={z.id}
                    className="link"
                    onClick={() => {
                      mode(2);
                      pickZone(z.id);
                    }}
                  >
                    Нарисовать · {z.name}
                  </button>
                ))}
              {bad.map((s) => {
                const target = live.zones.find(
                  (z) => pt(s.id) && inside(plan.zones[z.id], pt(s.id)),
                );
                return (
                  <div key={s.id}>
                    <button
                      className="link"
                      onClick={() => {
                        mode(0);
                        select([s.id]);
                      }}
                    >
                      {s.code} · переместить
                    </button>
                    {admin && target && (
                      <button
                        onClick={() =>
                          modify(
                            (d) =>
                              (d.placements[s.id] = {
                                zone: target.id,
                                point: pt(s.id),
                              }),
                          )
                        }
                      >
                        Подтвердить · {target.name}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      {pending && (
        <Dialog open onOpenChange={() => confirm(undefined)}>
          <DialogContent>
            <DialogTitle>Перемещение оборудования</DialogTitle>
            <DialogDescription>
              {
                live.zones.find(
                  (z) =>
                    z.id ===
                    live.sensors.find((s) => s.id === pending.ids[0])?.zone,
                )?.name
              }{" "}
              → {live.zones.find((z) => z.id === pending.zone)?.name}
            </DialogDescription>
            <p>
              {live.sensors
                .filter((s) => pending.ids.includes(s.id))
                .map((s) => s.code)
                .join(", ")}
            </p>
            <p>
              При физическом переносе завершатся тревоги (
              {pending.info.alerts.length}) и сценарии (
              {pending.info.runs.length}). История останется в прежней точке.
            </p>
            <Button disabled={busy} onClick={() => place("move")}>
              Подтвердить перенос
            </Button>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => place("correct")}
            >
              Исправить отметку без прерывания
            </Button>
            <Button variant="ghost" onClick={() => confirm(undefined)}>
              Отмена
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
