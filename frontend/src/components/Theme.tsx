import { Sun, Moon } from "lucide-react";
import { motion } from "motion/react";
import { useState, useRef } from "react";
import { flushSync } from "react-dom";

export function Theme() {
  const [dark, setDark] = useState(
    document.documentElement.classList.contains("dark"),
  );
  const anim = useRef<{ reverse: () => void } | null>(null);
  function toggle(button: HTMLButtonElement) {
    if (anim.current) {
      anim.current.reverse();
      return;
    }
    const root = document.documentElement;
    function apply(value: boolean) {
      root.classList.toggle("dark", value);
      localStorage.theme = value ? "dark" : "light";
      flushSync(() => setDark(value));
    }
    if (
      !document.startViewTransition ||
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !CSS.supports("clip-path", "circle(10px)")
    ) {
      apply(!dark);
      return;
    }
    const r = button.getBoundingClientRect(),
      x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    const radius =
      Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) +
      12;
    let forward = true,
      playing: Animation[] = [];
    anim.current = {
      reverse() {
        forward = !forward;
        playing.forEach((a) => a.reverse());
        localStorage.theme = forward === dark ? "light" : "dark";
      },
    };
    root.style.setProperty("--diameter", radius * 2 + "px");
    root.style.setProperty("--dx", x - radius + "px");
    root.style.setProperty("--dy", y - radius + "px");
    const transition = document.startViewTransition(() => apply(!dark));
    transition.ready
      .then(() => {
        const options = {
          duration: 730,
          easing: "cubic-bezier(.42,0,.2,1)",
          fill: "both" as const,
        };
        const disk = root.animate(
          {
            clipPath: [0, radius].map(
              (v) => "circle(" + v + "px at " + x + "px " + y + "px)",
            ),
          },
          { ...options, pseudoElement: "::view-transition-new(root)" },
        );
        const rim = root.animate(
          { transform: ["scale(0)", "scale(1)"] },
          { ...options, pseudoElement: "::view-transition-new(halo)" },
        );
        playing = [disk, rim];
        if (!forward) {
          disk.finish();
          rim.finish();
          disk.reverse();
          rim.reverse();
        }
        return disk.finished;
      })
      .catch(() => {})
      .finally(() => {
        if (!forward) apply(dark);
        playing.forEach((a) => a.cancel());
        transition.skipTransition();
        anim.current = null;
      });
  }
  return (
    <>
      <button
        className="icon theme"
        aria-label="Сменить тему"
        onClick={(e) => toggle(e.currentTarget)}
      >
        <motion.span
          initial={false}
          animate={{ rotate: dark ? 180 : 0 }}
          transition={{ duration: 0.62 }}
        >
          {dark ? <Sun /> : <Moon />}
        </motion.span>
      </button>
      <div className="halo" />
    </>
  );
}
