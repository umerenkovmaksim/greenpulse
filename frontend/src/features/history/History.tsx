import { useState } from "react";
import {
  Area,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
  Scatter,
} from "recharts";
import {
  ArrowRight,
  ChevronRight,
  Clock,
  CheckCircle2,
  TriangleAlert,
  WifiOff,
  ArrowLeft,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Button } from "../../ui/button";
import { Sheet, SheetTitle, SheetContent, SheetDescription } from "../../ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "../../ui/tabs";
import {
  api,
  change,
  fmt,
  kinds,
  metrics,
  reasons,
  time,
  units,
  useApp,
  useGet,
  type Sensor,
  type Page,
  type Episode,
} from "../../lib/api";
type Datum = {
  at: string;
  value: number | null;
  min: number;
  max: number;
  low: number;
  high: number;
  source: string;
};
type Series = {
  results: Datum[];
  min: number;
  max: number;
  avg: number;
  count: number;
  episodes: number;
};
export function Plot({
  sensor,
  zone,
  hours,
  setHours,
  big = false,
}: {
  sensor?: Sensor;
  zone?: number;
  hours: number;
  setHours: (h: number) => void;
  big?: boolean;
}) {
  const { data, error, isFetching } = useQuery({
    queryKey: ["series", sensor?.id, zone, hours],
    enabled: !!sensor,
    queryFn: () => {
      const now = Date.now();
      return api<Series>(
        "readings/?sensor=" +
          sensor!.id +
          (zone ? "&zone=" + zone : "") +
          "&from=" +
          new Date(now - hours * 3600000).toISOString() +
          "&to=" +
          new Date(now).toISOString(),
      );
    },
    refetchInterval: 3000,
  });
  const source: Record<string, string> = {
    seed: "Демо",
    auto: "Фон",
    heat: "Перегрев",
    dry: "Пересыхание",
    offline: "Нет связи",
    restore: "Возврат",
  };
  const unit = sensor ? units[sensor.metric] : "";
  const rows = data?.results.map((r) => ({
    ...r,
    ts: Date.parse(r.at),
    peak:
      r.value == null
        ? null
        : r.max > r.high
          ? r.max
          : r.min < r.low
            ? r.min
            : null,
  }));
  const digits = ["лк", "ppm"].includes(unit) ? 0 : 1;
  const val = (v: number | null) => fmt(v, digits) + " " + unit;
  return (
    <section className={"panel chart " + (big ? "big" : "")}>
      <div className="row">
        <h2>
          {sensor ? metrics[sensor.metric] : "Динамика"} <small>{unit}</small>
        </h2>
        <Tabs value={String(hours)} onValueChange={(v) => setHours(+v)}>
          <TabsList>
            {[1, 6, 24].map((h) => (
              <TabsTrigger key={h} value={String(h)}>
                {h} ч
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="legend">
        <span>
          <i /> {sensor?.code || "Датчик"}
        </span>
        <span className="limit">Границы нормы</span>
      </div>
      <div className="plot">
        {rows?.length ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <ComposedChart
              data={rows}
              margin={{ top: 12, right: 18, bottom: 0, left: 0 }}
            >
              <defs>
                <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="var(--green)" stopOpacity=".24" />
                  <stop offset="1" stopColor="var(--green)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="3 4"
              />
              <XAxis
                type="number"
                domain={["dataMin", "dataMax"]}
                dataKey="ts"
                tickFormatter={(v) =>
                  time(new Date(v).toISOString()).slice(0, 5)
                }
                tickCount={5}
                minTickGap={22}
                tickLine={false}
                axisLine={false}
                tickMargin={9}
              />
              <YAxis
                width={digits ? 36 : 55}
                domain={["auto", "auto"]}
                tickLine={false}
                axisLine={false}
                tickCount={5}
                tickFormatter={(v) => fmt(v)}
              />
              <Tooltip
                content={({ payload }) => {
                  const r = payload?.[0]?.payload as Datum;
                  return r ? (
                    <div className="tip">
                      <b>{time(r.at, true)}</b>
                      <p>{val(r.value)}</p>
                      {hours > 1 && (
                        <p>
                          {fmt(r.min)} – {val(r.max)}
                        </p>
                      )}
                      <small>
                        {source[r.source]} · Норма {fmt(r.low)} – {val(r.high)}
                      </small>
                    </div>
                  ) : null;
                }}
              />
              {["low", "high"].map((key) => (
                <Line
                  key={key}
                  type="stepAfter"
                  dataKey={key}
                  stroke="var(--gold)"
                  strokeWidth={1.4}
                  strokeDasharray="6 4"
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
              {hours > 1 &&
                ["min", "max"].map((key) => (
                  <Line
                    key={key}
                    dataKey={key}
                    dot={false}
                    stroke="var(--green)"
                    opacity=".42"
                    isAnimationActive={false}
                  />
                ))}
              <Area
                type="linear"
                baseValue="dataMin"
                dataKey="value"
                fill="url(#area)"
                stroke="var(--green)"
                strokeWidth={2.2}
                dot={rows.length < 4}
                isAnimationActive={false}
              />
              <Scatter
                dataKey="peak"
                fill="var(--red)"
                shape={(props) => {
                  const p = props as {
                    cx: number;
                    cy: number;
                    payload: Datum & { peak: number | null };
                  };
                  return p.payload.peak == null ? (
                    <g />
                  ) : (
                    <circle
                      cx={p.cx}
                      cy={p.cy}
                      r={3.5}
                      fill="var(--red)"
                      stroke="var(--card)"
                      strokeWidth={0.75}
                    />
                  );
                }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="empty">
            {error
              ? "Нет соединения с сервером"
              : isFetching
                ? "Получаем историю…"
                : "За этот период данных нет"}
          </div>
        )}
      </div>
      <div className="stats">
        {["Минимум", "Среднее", "Максимум", ...(big ? ["Эпизоды"] : [])].map(
          (s, i) => (
            <div key={s}>
              <small>{s}</small>
              <strong>
                {!data
                  ? "—"
                  : i === 3
                    ? data.episodes
                    : val([data.min, data.avg, data.max][i])}
              </strong>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
export function Status({ e }: { e: Episode }) {
  return (
    <span className={"pill " + (e.ended_at ? "" : e.author ? "amber" : "bad")}>
      {e.ended_at ? (
        <CheckCircle2 />
      ) : e.author ? (
        <Clock />
      ) : e.kind === "offline" ? (
        <WifiOff />
      ) : (
        <TriangleAlert />
      )}
      {e.ended_at ? "Завершена" : e.author ? "В работе" : "Новая"}
    </span>
  );
}
export function Pager({
  page,
  count,
  onPage,
}: {
  page: number;
  count: number;
  onPage: (p: number) => void;
}) {
  return count > 25 ? (
    <div className="row pager">
      <Button
        variant="outline"
        disabled={page === 1}
        onClick={() => onPage(page - 1)}
      >
        <ArrowLeft />
        Назад
      </Button>
      {page} / {Math.ceil(count / 25)}
      <Button
        variant="outline"
        disabled={page * 25 >= count}
        onClick={() => onPage(page + 1)}
      >
        Далее
        <ArrowRight />
      </Button>
    </div>
  ) : null;
}
export function Events({
  filter = "",
  short = false,
}: {
  filter?: string;
  short?: boolean;
}) {
  const { inspect, live } = useApp();
  const nav = useNavigate();
  const [page, setPage] = useState(1);
  const { data, error } = useGet<Page<Episode>>(
    "alerts/?" + filter + "&page=" + page,
    2500,
  );
  let list = data?.results || [];
  if (short) {
    const params = new URLSearchParams(filter);
    const active = live.global_alerts.filter(
      (e) =>
        (!params.has("sensor") || e.sensor === Number(params.get("sensor"))) &&
        (!params.has("zone") || e.zone === Number(params.get("zone"))),
    );
    list = [...active, ...list.filter((e) => e.ended_at)].slice(0, 5);
  }
  return (
    <section className="panel events">
      <div className="row">
        <h2>{short ? "Последние события" : "Журнал тревог"}</h2>
        {short ? (
          <button className="link" onClick={() => nav("/alerts")}>
            Все тревоги <ArrowRight />
          </button>
        ) : (
          <small>Всего {data?.count || 0}</small>
        )}
      </div>
      {list.map((e) => (
        <button className="event" key={e.id} onClick={() => inspect(e.id)}>
          <Status e={e} />
          <span>
            <b>
              {metrics[e.metric]} · {kinds[e.kind].toLowerCase()}
            </b>
            <small>
              {e.house} · {e.zone_name} · {e.crop} · {e.code}
            </small>
          </span>
          <strong>
            {e.extreme != null ? fmt(e.extreme) + " " + units[e.metric] : "—"}
          </strong>
          <small>{time(e.started_at, true)}</small>
          <ChevronRight />
        </button>
      ))}
      {!list.length && (
        <div className="empty">
          {error ? (
            "Не удалось получить события"
          ) : !data ? (
            "Загрузка…"
          ) : (
            <>
              <CheckCircle2 /> За выбранный период тревог нет
            </>
          )}
        </div>
      )}
      {!short && (
        <Pager page={page} count={data?.count || 0} onPage={setPage} />
      )}
    </section>
  );
}
export function Incident({ id, close }: { id: number; close: () => void }) {
  const { edit, go, live } = useApp();
  const { data: e } = useGet<Episode>("alerts/" + id + "/", 2400);
  const s = live.sensors.find((s) => s.id === e?.sensor && s.zone === e.zone);
  if (!e) return null;
  const v = (x: number | null | undefined) =>
    x == null ? "—" : fmt(x) + " " + units[e.metric];
  const seconds = Math.max(
    0,
    Math.floor(
      (Date.parse(e.ended_at || live.time) - Date.parse(e.started_at)) / 1000,
    ),
  );
  return (
    <Sheet open onOpenChange={close}>
      <SheetContent className="p-6 overflow-auto sm:max-w-md">
        <SheetTitle>Тревога №{id}</SheetTitle>
        <SheetDescription>
          {e.house} · {e.zone_name} · {e.crop}
        </SheetDescription>
        <Status e={e} />
        <h2>
          {metrics[e.metric]} · {kinds[e.kind]}
        </h2>
        {Object.entries({
          Датчик: e.code,
          Сейчас: v(s?.trend.at(-1)),
          "Порог при открытии": v(e.limit),
          [e.kind === "low" ? "Минимум" : "Пик"]: v(e.extreme),
          Начало: time(e.started_at, true),
          Длительность:
            Math.floor(seconds / 60) + " мин " + (seconds % 60) + " с",
          Принял: e.author || "—",
          Подтверждение: time(e.acknowledged_at, true),
          Завершение: time(e.ended_at, true),
          Причина: reasons[e.reason] || "—",
        }).map(([k, v]) => (
          <div key={k} className="row">
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
        {edit && !e.ended_at && !e.author && (
          <Button
            onClick={() =>
              change(
                "alerts/" + id + "/acknowledge/",
                "POST",
                {},
                "Статус обновлён",
              )
            }
          >
            Принять в работу
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            close();
            go(e);
          }}
        >
          К зоне <ArrowRight />
        </Button>
      </SheetContent>
    </Sheet>
  );
}
