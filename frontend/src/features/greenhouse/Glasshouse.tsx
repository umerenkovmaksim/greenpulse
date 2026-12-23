import { memo, useId } from "react";
import type { Zone } from "../../lib/api";
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const plantColors = [
  ["#337b40", "#8dcc49", "#c1ef67"],
  ["#195d38", "#429441", "#85c852"],
  ["#1b7142", "#50aa51", "#94d873"],
  ["#407336", "#7db13c", "#c6df5d"],
];

function Plant({ kind }: { kind: number }) {
  const c = plantColors[kind];
  return (
    <g>
      <ellipse rx="15" ry="6" fill="#162e1b" opacity=".37" />
      <path stroke={c[0]} strokeWidth="2" d="M0 0V-22" />
      {range(10).map((i) => (
        <g
          key={i}
          transform={
            "translate(0 " +
            -i * 1.6 +
            ") scale(" +
            (i % 2 ? 1 : -1) +
            " 1) rotate(" +
            (22 - i * 6) +
            ")"
          }
        >
          <path d="M0 0 Q1 -12 16 -9 Q13 1 0 0" fill={c[(i + kind) % 3]} />
          <path d="M0 0 Q5 -6 15 -9 Q9 -2 0 0" fill="#122d17" opacity=".21" />
        </g>
      ))}
      {kind % 2 === 1 &&
        [
          [-6, -9],
          [3, -7],
          [7, -14],
          [-4, -18],
        ].map(([x, y], i) => (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r={3.5}
              fill={kind === 1 ? "#e6532c" : "#f6b223"}
            />
            <circle cx={x - 1} cy={y - 1} r="1.3" fill="#fff6ba" />
          </g>
        ))}
    </g>
  );
}
const sample = ["Салат", "Томаты", "Огурцы", "Перцы"].map((crop, i) => ({
  id: i + 1,
  position: i + 1,
  count: 0,
  crop,
  name: "Зона " + (i + 1),
  greenhouse: 1,
}));
export const Glasshouse = memo(
  function Glasshouse({
    zones = sample,
    selected = 2,
    onPick,
  }: {
    zones?: Zone[];
    selected?: number;
    onPick?: (id: number) => void;
  }) {
    const id = useId().replaceAll(":", "");
    const url = (s: string) => "url(#" + id + s + ")";
    const n = Math.max(zones.length, 1);
    const xy = (u: number, v: number, h = 0) => [
      245 + 365 * u - 215 * v,
      88 + 123 * u + 109 * v - h,
    ];
    const pt = (...points: number[][]) =>
      points.map((p) => xy(p[0], p[1], p[2]).join(",")).join(" ");
    function box(
      a: number,
      b: number,
      c: number,
      d: number,
      h: number,
      l: number,
      colors: string[],
    ) {
      return (
        <g>
          <polygon
            points={pt([a, d, l], [b, d, l], [b, d, h], [a, d, h])}
            fill={colors[1]}
          />
          <polygon
            points={pt([b, c, l], [b, d, l], [b, d, h], [b, c, h])}
            fill={colors[2]}
          />
          <polygon
            points={pt([a, c, h], [b, c, h], [b, d, h], [a, d, h])}
            fill={colors[0]}
          />
        </g>
      );
    }
    const rafters = range(n + 1).map((i) =>
      pt(
        [i / n, 1],
        [i / n, 1, 73],
        [i / n, 0.5, 119],
        [i / n, 0, 73],
        [i / n, 0],
      ),
    );
    return (
      <svg
        className="glasshouse"
        role="img"
        aria-label="Изометрическая схема теплицы"
        viewBox="0 -5 640 355"
      >
        <defs>
          <linearGradient id={id + "roof"} x1="0" x2="0.7" y1="0" y2="1">
            <stop stopColor="var(--glass)" stopOpacity=".4" />
            <stop offset=".46" stopColor="var(--shine)" stopOpacity=".08" />
            <stop offset=".49" stopColor="var(--shine)" stopOpacity=".25" />
            <stop offset=".63" stopColor="var(--glass)" stopOpacity=".06" />
            <stop offset="1" stopColor="var(--glass)" stopOpacity=".22" />
          </linearGradient>
          <radialGradient id={id + "lamp"}>
            <stop stopColor="#fffa88" stopOpacity=".72" />
            <stop offset="1" stopColor="#cef843" stopOpacity="0" />
          </radialGradient>
          <filter id={id + "blur"} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          {range(4).map((k) => (
            <g id={id + "p" + k} key={k}>
              <Plant kind={k} />
            </g>
          ))}
        </defs>
        <polygon
          points={pt([0, 0, -12], [1, 0, -12], [1, 1, -12], [0, 1, -12])}
          fill="#052f28"
          opacity=".28"
          filter={url("blur")}
        />
        {box(-0.012, 1.012, -0.018, 1.018, -5, -16, [
          "#83a099",
          "#627e78",
          "#425e55",
        ])}
        {box(-0.012, 1.012, -0.018, 1.018, 0, -6, [
          "#cbd7c4",
          "#f4f4d9",
          "#9eb3aa",
        ])}
        {range(17).map((i) => (
          <path
            key={i}
            d={"M" + xy(0, i / 16) + "L" + xy(1, i / 16)}
            stroke="#9eafa3"
          />
        ))}
        <polygon
          points={pt([0, 0], [1, 0], [1, 0, 73], [0, 0, 73])}
          fill="var(--glass)"
          opacity=".37"
        />
        {rafters.map((d, i) => (
          <polyline
            key={i}
            points={d}
            fill="none"
            stroke="var(--frame)"
            strokeWidth="3"
          />
        ))}
        {zones.map((z, i) => {
          const a = (i + 0.085) / n,
            b = (i + 0.915) / n,
            m = (i + 0.5) / n;
          const color = z.count
            ? "#ed5445"
            : selected === z.id
              ? "#0cbd81"
              : "transparent";
          return (
            <g key={z.id}>
              {box(a, b, 0.055, 0.945, 11, 0, [
                "#a68861",
                "#96734c",
                "#624a34",
              ])}
              {box(a + 0.035 / n, b - 0.035 / n, 0.073, 0.927, 11.5, 11, [
                "var(--soil)",
                "#755b40",
                "#674326",
              ])}
              <polygon
                points={pt(
                  [a, 0.055, 12],
                  [b, 0.055, 12],
                  [b, 0.945, 12],
                  [a, 0.945, 12],
                )}
                strokeWidth="5"
                stroke={color}
                fill="none"
              />
              {range(9).map((j) =>
                range(3).map((k) => (
                  <use
                    key={j + "-" + k}
                    href={"#" + id + "p" + ((z.position - 1) % 4)}
                    transform={
                      "translate(" +
                      xy(m + ((k - 1) * 0.243) / n, 0.13 + j * 0.093, 14) +
                      ") scale(" +
                      Math.min(1.22, 4.7 / n) *
                        (1 + 0.12 * Math.sin(j * 8 + k)) +
                      ")"
                    }
                  />
                )),
              )}
              <ellipse
                cx="0"
                cy="0"
                rx="157"
                ry="46"
                transform={"translate(" + xy(m, 0.5, 32) + ") rotate(-27)"}
                opacity="var(--lamp)"
                fill={url("lamp")}
              />
            </g>
          );
        })}
        <g pointerEvents="none">
          {range(2).map((i) => (
            <polygon
              key={i}
              fill={url("roof")}
              points={pt([0, i, 73], [1, i, 73], [1, 0.5, 119], [0, 0.5, 119])}
            />
          ))}
          <polygon
            points={pt([0, 1], [1, 1], [1, 1, 73], [0, 1, 73])}
            fill={url("roof")}
          />
          <polygon
            points={pt([1, 1], [1, 0], [1, 0, 73], [1, 0.5, 119], [1, 1, 73])}
            fill={url("roof")}
          />
          {[
            ...rafters,
            ...[
              [0, 73],
              [0.5, 119],
              [1, 73],
              [1, 0],
              [0.5, 0],
            ]
              .slice(0, 4)
              .map(([v, h]) => pt([0, v, h], [1, v, h])),
            pt([1, 0.5, 119], [1, 0.5]),
            pt([1, 0, 73], [1, 1, 73]),
          ].map((d, i) => (
            <g key={i} fill="none" strokeLinejoin="round">
              <polyline points={d} stroke="var(--frame)" strokeWidth="4" />
              <polyline
                points={d}
                stroke="var(--shine)"
                strokeWidth="1.8"
                transform="translate(-.6 -1)"
              />
            </g>
          ))}
          {range(n).map((i) => (
            <g
              key={i}
              opacity="var(--lamp)"
              strokeLinecap="round"
              stroke="#fff4ae"
            >
              <polyline
                points={pt([(i + 0.16) / n, 1, 70], [(i + 0.84) / n, 1, 70])}
                strokeWidth="4"
              />
              <polyline
                points={pt([(i + 0.16) / n, 1, 70], [(i + 0.84) / n, 1, 70])}
                strokeWidth="14"
                filter={url("blur")}
              />
            </g>
          ))}
        </g>
        {zones.map((z, i) => {
          const m = (i + 0.5) / n,
            active = z.id === selected;
          return (
            <g
              key={z.id}
              className="zone-pin"
              onClick={() => onPick?.(z.id)}
              style={{ cursor: onPick ? "pointer" : "default" }}
            >
              <polygon
                points={pt(
                  [i / n, 0, 45],
                  [(i + 1) / n, 0, 45],
                  [(i + 1) / n, 1, 15],
                  [i / n, 1, 15],
                )}
                fill="transparent"
              />
              <g transform={"translate(" + xy(m, 0.72, 52) + ")"}>
                <circle
                  r="24"
                  fill={z.count ? "#ef5035" : "#00e39f"}
                  opacity={active || z.count ? 0.3 : 0}
                />
                <circle
                  r="17"
                  stroke="white"
                  strokeWidth="2.5"
                  fill={z.count ? "#c23621" : active ? "#057c56" : "#f7fffc"}
                />
                <text
                  y="6"
                  textAnchor="middle"
                  fill={active || z.count ? "white" : "#14503b"}
                  fontWeight="750"
                  fontSize="16"
                >
                  {z.position}
                </text>
                {z.count > 0 && (
                  <>
                    <circle cx="15" cy="-14" r="10" fill="#b52420" />
                    <text
                      x="15"
                      y="-10"
                      fill="white"
                      textAnchor="middle"
                      fontSize="12"
                    >
                      {z.count}
                    </text>
                  </>
                )}
              </g>
            </g>
          );
        })}
      </svg>
    );
  },
  (a, b) =>
    a.selected === b.selected &&
    a.onPick === b.onPick &&
    JSON.stringify(a.zones) === JSON.stringify(b.zones),
);
