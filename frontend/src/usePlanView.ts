import { useEffect, useRef, useState, type PointerEvent } from "react";
import { camera, dist, mid, type Pt, type View } from "./spatial";

type Pointer = PointerEvent<SVGSVGElement>;
type Edit = { move?: (p: Pt) => void; end: (p: Pt) => void };
type Action = { id: number; start: Pt; edit?: Edit; view?: View };
const middle: Pt = [0.5, 0.5];

function local(svg: SVGSVGElement, p: Pt): Pt {
  const rect = svg.getBoundingClientRect();
  return [
    (p[0] - rect.left - svg.clientLeft) / svg.clientWidth,
    (p[1] - rect.top - svg.clientTop) / svg.clientHeight,
  ];
}
function world(svg: SVGSVGElement, p: Pt): Pt {
  const { x, y } = new DOMPoint(...p).matrixTransform(
    svg.getScreenCTM()!.inverse(),
  );
  return [x, y];
}

export function usePlanView(
  initial: () => View,
  begin: (p: Pt) => Edit | undefined,
  cancel: () => void,
) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>(initial);
  const [grabbing, grab] = useState(false);
  const [space, hold] = useState(false);
  const drag = useRef<Action | null>(null);
  const touches = useRef(new Map<number, Pt>());
  const spaceDown = useRef(false);
  const onCancel = useRef(cancel);
  onCancel.current = cancel;
  function reset() {
    drag.current = null;
    grab(false);
    onCancel.current();
  }
  useEffect(() => {
    const el = svg.current!;
    let safariScale = 0;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      if (drag.current || safariScale || touches.current.size) return;
      const factor =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dx = e.deltaX * factor,
        dy = e.deltaY * factor;
      if (e.ctrlKey || e.metaKey) {
        const anchor = local(el, [e.clientX, e.clientY]);
        const ratio = Math.exp(Math.max(-1, Math.min(1, dy * 0.01)));
        setView((v) => camera(v, anchor, anchor, ratio));
      } else {
        const horizontal = e.shiftKey && !dx;
        const move: Pt = [
          -(horizontal ? dy : dx) / el.clientWidth,
          horizontal ? 0 : -dy / el.clientHeight,
        ];
        setView((v) => camera(v, [0, 0], move, 1));
      }
    }
    function gesture(event: Event) {
      // Safari sends GestureEvents for trackpad pinches instead of Ctrl+wheel.
      event.preventDefault();
      const e = event as MouseEvent & { scale: number };
      if (e.type === "gestureend") {
        safariScale = 0;
        return;
      }
      if (touches.current.size || drag.current || !(e.scale > 0)) return;
      if (e.type === "gesturestart") {
        safariScale = e.scale;
        return;
      }
      const anchor =
        e.clientX || e.clientY ? local(el, [e.clientX, e.clientY]) : middle;
      const ratio = (safariScale || 1) / e.scale;
      safariScale = e.scale;
      setView((v) => camera(v, anchor, anchor, ratio));
    }
    function release() {
      spaceDown.current = false;
      hold(false);
    }
    function blur() {
      release();
      touches.current.clear();
      safariScale = 0;
      reset();
    }
    function key(e: KeyboardEvent) {
      if (e.code !== "Space") return;
      if (e.type === "keyup") {
        release();
        return;
      }
      if (
        e.target instanceof HTMLElement &&
        e.target.matches("input,textarea,select,[contenteditable=true]")
      )
        return;
      if (!el.matches(":hover,:focus")) return;
      e.preventDefault();
      spaceDown.current = true;
      hold(true);
    }
    el.addEventListener("wheel", wheel, { passive: false });
    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    for (const name of gestures)
      el.addEventListener(name, gesture, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    return () => {
      el.removeEventListener("wheel", wheel);
      for (const name of gestures) el.removeEventListener(name, gesture);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
    };
  }, []);
  function down(e: Pointer) {
    if (e.button !== 0 && e.button !== 1) return;
    const el = e.currentTarget,
      id = e.pointerId,
      start: Pt = [e.clientX, e.clientY];
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(id);
    if (e.pointerType === "touch") {
      touches.current.set(id, start);
      if (touches.current.size > 1) {
        reset();
        grab(true);
        return;
      }
    }
    if (e.button === 1 || spaceDown.current) {
      grab(true);
      drag.current = { id, start, view };
    } else {
      const edit = begin(world(el, start));
      if (edit) drag.current = { id, start, edit };
    }
  }
  function move(e: Pointer) {
    const el = e.currentTarget,
      next: Pt = [e.clientX, e.clientY],
      active = drag.current;
    const points = touches.current;
    if (points.has(e.pointerId)) {
      if (points.size === 2) {
        const [a, b] = [...points.values()];
        points.set(e.pointerId, next);
        const [c, d] = [...points.values()];
        const from = local(el, mid(a, b)),
          to = local(el, mid(c, d));
        const ratio = Math.max(2, dist(a, b)) / Math.max(2, dist(c, d));
        setView((v) => camera(v, from, to, ratio));
        return;
      }
      points.set(e.pointerId, next);
    }
    if (active?.id !== e.pointerId) return;
    if (active.view)
      setView(camera(active.view, local(el, active.start), local(el, next), 1));
    else active.edit?.move?.(world(el, next));
  }
  function end(e: Pointer) {
    const active = drag.current;
    touches.current.delete(e.pointerId);
    if (active?.id === e.pointerId) {
      reset();
      active.edit?.end(world(e.currentTarget, [e.clientX, e.clientY]));
    } else if (!touches.current.size && !active) grab(false);
  }
  function abort(e: Pointer) {
    touches.current.delete(e.pointerId);
    if (
      drag.current?.id === e.pointerId ||
      (!touches.current.size && !drag.current)
    )
      reset();
  }
  function magnify(ratio: number) {
    setView((v) => camera(v, middle, middle, ratio));
  }
  return {
    view,
    setView,
    magnify,
    bind: {
      ref: svg,
      viewBox: view.join(" "),
      tabIndex: 0,
      style: { cursor: grabbing ? "grabbing" : space ? "grab" : "crosshair" },
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: end,
      onPointerCancel: abort,
      onLostPointerCapture: abort,
      onAuxClick: (e: React.MouseEvent) => {
        if (e.button === 1) e.preventDefault();
      },
    },
  };
}
