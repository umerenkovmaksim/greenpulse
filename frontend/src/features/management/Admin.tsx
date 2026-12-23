import { useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import {
  Plus,
  Pencil,
  Play,
  Square,
  Radio,
  Flame,
  Wind,
  Droplets,
  WifiOff,
  ArrowRight,
} from "lucide-react";
import { Button } from "../../ui/button";
import {
  change,
  useApp,
  useAll,
  useGet,
  roles,
  fmt,
  units,
  time,
  scenarios,
  kinds,
  type User,
  type Zone,
  type Sensor,
  type Page,
  type Run,
} from "../../lib/api";
import { Events } from "../history/History";
import {
  type Choices,
  type Field,
  Filter,
  Head,
  options,
  useEditor,
} from "./Management";

export function Alerts() {
  const { houses } = useApp();
  const zones = useAll<Zone>("zones/?archive=all"),
    sensors = useAll<Sensor>("sensors/?archive=all");
  const [search] = useSearchParams();
  const [q, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(search),
  );
  const filters: Record<string, [string, Choices]> = {
    greenhouse: ["Все теплицы", options(houses)],
    zone: [
      "Все зоны",
      Object.fromEntries(
        zones.map((z) => [
          z.id,
          z.name + " · " + z.crop + (z.archived_at ? " (архив)" : ""),
        ]),
      ),
    ],
    sensor: [
      "Все датчики",
      Object.fromEntries(sensors.map((s) => [s.id, s.code])),
    ],
    kind: ["Все причины", kinds],
    status: [
      "Все состояния",
      {
        new: "Новые",
        open: "Открытые",
        accepted: "В работе",
        closed: "Завершённые",
      },
    ],
  };
  const params = new URLSearchParams(q).toString();
  return (
    <>
      <Head title="Тревоги" />
      <div className="tools filters">
        {Object.entries(filters).map(([field, [title, data]]) => (
          <Filter
            key={field}
            title={title}
            data={data}
            value={q[field] || ""}
            onChange={(v) => set({ ...q, [field]: v })}
          />
        ))}
        <Filter
          title="Вся история"
          value={q.hours || ""}
          data={{ 1: "1 ч", 6: "6 ч", 24: "24 ч" }}
          onChange={(hours) => set({ ...q, hours })}
        />
        <Button variant="outline" onClick={() => set({})}>
          Сбросить
        </Button>
      </div>
      <Events key={params} filter={params} />
    </>
  );
}
export function Simulator() {
  const { zone, select, live } = useApp();
  const runs = useAll<Run>("simulation/runs/?active=1", 2300);
  const history = useGet<Page<Run>>("simulation/runs/", 3000).data;
  const [ids, set] = useState<Record<string, number>>({});
  const nav = useNavigate();
  return (
    <>
      <Head title="Симуляция">
        <select
          aria-label="Зона"
          value={zone?.id || ""}
          onChange={(e) => select(+e.target.value)}
        >
          {live.zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name} · {z.crop}
            </option>
          ))}
        </select>
      </Head>
      <div className="scenarios">
        {(Object.keys(scenarios) as Run["kind"][]).map((k, i) => {
          const sensors = live.sensors.filter(
            (s) =>
              s.enabled &&
              (!s.channel || s.emulated) &&
              s.zone === zone?.id &&
              (k === "offline" ||
                s.metric === (k === "dry" ? "soil" : "temperature")),
          );
          const s =
              sensors.find((s) => s.id === ids[k]) ||
              (k === "draft"
                ? sensors.find((s) => s.x === 10 && s.y === 88)
                : undefined) ||
              sensors[0],
            Icon = [Flame, Droplets, Wind, WifiOff][i];
          const busy = runs.find((r) => r.sensor === s?.id);
          return (
            <section className="panel" key={k}>
              <h2>
                <Icon />
                {scenarios[k]}
              </h2>
              <p>
                {
                  [
                    "Температура поднимется выше верхней границы.",
                    "Влажность опустится ниже допустимого минимума.",
                    "Температура снизится у выбранного датчика. Сравните с соседними за минуту.",
                    "Передача остановится. Через 15 секунд без данных появится тревога.",
                  ][i]
                }
              </p>
              <select
                aria-label={scenarios[k]}
                value={s?.id || ""}
                onChange={(e) => set({ ...ids, [k]: +e.target.value })}
              >
                {sensors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} · {fmt(v.trend.at(-1))} {units[v.metric]}
                  </option>
                ))}
              </select>
              <Button
                disabled={!s || !!busy}
                onClick={() =>
                  change(
                    "simulation/runs/",
                    "POST",
                    { sensor: s.id, kind: k },
                    "Сценарий запущен",
                  )
                }
              >
                <Play />
                {!s ? "Нет датчика" : busy ? "Датчик занят" : "Запустить"}
              </Button>
            </section>
          );
        })}
      </div>
      <section className="panel list">
        <div className="row">
          <h2>Активные сценарии</h2>
          <button className="link" onClick={() => nav("/")}>
            К обзору <ArrowRight />
          </button>
        </div>
        {!runs.length && (
          <div className="empty">
            <Radio /> Работает фоновая симуляция
          </div>
        )}
        {runs.map((r) => (
          <div key={r.id} className="row item">
            <b>
              {scenarios[r.kind]} · {r.code}
            </b>
            <small>
              Шаг {r.stage + 1} / 4 · {time(r.started_at)}
            </small>
            <Button
              onClick={() =>
                change(
                  "simulation/runs/" + r.id + "/stop/",
                  "POST",
                  {},
                  "Измерения восстановлены",
                )
              }
            >
              <Square />
              {r.kind === "offline" ? "Восстановить связь" : "Вернуть в норму"}
            </Button>
          </div>
        ))}
      </section>
      <section className="panel list">
        <h2>Последние запуски</h2>
        {history?.results.slice(0, 8).map((r) => (
          <div className="row item" key={r.id}>
            <b>
              {scenarios[r.kind]} · {r.code}
            </b>
            <small>
              {r.author} · {time(r.started_at, true)}
            </small>
            {r.ended_at ? "Завершён " + time(r.ended_at) : "Активен"}
          </div>
        ))}
      </section>
    </>
  );
}
export function Accounts() {
  const users = useAll<User>("users/");
  const { user } = useApp();
  const { edit, dialog } = useEditor();
  function form(u?: User) {
    const fields: Field[] = u
      ? []
      : [
          ["username", "Логин", ""],
          ["password", "Пароль · от 8 символов", "", "password"],
        ];
    fields.push(
      ["role", "Роль", u?.role || "observer", roles],
      [
        "is_active",
        "Доступ",
        String(u?.is_active ?? true),
        { true: "Разрешён", false: "Отключён" },
      ],
    );
    edit({
      title: u ? "Доступ · " + u.username : "Новый пользователь",
      fields,
      path: "users/" + (u ? u.id + "/" : ""),
      method: u ? "PATCH" : "POST",
      after: () => {
        if (u?.id === user.id) location.reload();
      },
    });
  }
  return (
    <>
      <Head title="Пользователи">
        {user.organizations.filter((o) => o.role === "admin").length > 1 && (
          <Button
            variant="outline"
            onClick={() =>
              edit({
                title: "Дать доступ сотруднику",
                note: "Укажите логин сотрудника из другой организации, которой вы управляете. Роль действует только здесь.",
                path: "users/link/",
                fields: [
                  ["username", "Логин", ""],
                  ["role", "Роль", "observer", roles],
                ],
              })
            }
          >
            Дать доступ
          </Button>
        )}
        <Button onClick={() => form()}>
          <Plus />
          Добавить
        </Button>
      </Head>
      <section className="panel list">
        {users.map((u) => (
          <div className="row item" key={u.id}>
            <b>{u.username}</b>
            <span>{roles[u.role]}</span>
            <span className={"pill " + (!u.is_active ? "bad" : "")}>
              {u.is_active ? "Активен" : "Отключён"}
            </span>
            <Button variant="outline" onClick={() => form(u)}>
              <Pencil /> Изменить
            </Button>
          </div>
        ))}
      </section>
      {dialog}
    </>
  );
}
