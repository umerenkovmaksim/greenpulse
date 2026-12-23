import { Network, Building2 } from "lucide-react";
import { Connections } from "./features/connections/Connections";
import { useEffect, useState, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  NavLink,
  useLocation,
  useNavigate,
  Navigate,
} from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import {
  Activity,
  House,
  LayoutDashboard,
  Radio,
  ChartNoAxesCombined,
  Bell,
  FlaskConical,
  Users,
  LogOut,
  Menu,
  Eye,
  EyeOff,
  ArrowRight,
  Leaf,
  ChevronDown,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Sheet, SheetTitle, SheetContent, SheetDescription } from "./ui/sheet";
import { Glasshouse } from "./features/greenhouse/Glasshouse";
import { Theme } from "./components/Theme";
import { OverviewPage } from "./features/overview/OverviewPage";
import { HousePage } from "./features/overview/HousePage";
import { Incident } from "./features/history/History";
import { Facilities, Devices } from "./features/management/Management";
import { Alerts, Simulator, Accounts } from "./features/management/Admin";
import {
  client,
  api,
  roles,
  useGet,
  useAll,
  AppContext,
  time,
  metrics,
  type User,
  type Zone,
  type House as Site,
  type Overview,
  type Episode,
} from "./lib/api";
import "./styles/base.css";
import "./styles/style.css";

function Brand() {
  return (
    <div className="brand">
      <span>
        <Leaf strokeWidth={2.2} />
      </span>
      GreenPulse
    </div>
  );
}
function Login({ done }: { done: (u: User) => void }) {
  const [show, toggle] = useState(false),
    [busy, set] = useState(false),
    [error, fail] = useState(""),
    [name, choose] = useState("admin");
  return (
    <main className="login">
      <div className="splash">
        <Brand />
        <div className="intro">
          <small>
            <i /> Система мониторинга
          </small>
          <h1>
            Теплица
            <br />
            под контролем
          </h1>
        </div>
        <Glasshouse />
        <div className="caption">
          01 &nbsp; / &nbsp; Северная &nbsp; · &nbsp; 4 зоны
        </div>
      </div>
      <div className="signin">
        <Theme />
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            set(true);
            fail("");
            const fields = Object.fromEntries(new FormData(e.currentTarget));
            try {
              await api("auth/csrf/");
              done(await api("auth/login/", "POST", fields));
            } catch (e) {
              fail((e as Error).message);
            } finally {
              set(false);
            }
          }}
        >
          <Brand />
          <h1>Вход в систему</h1>
          <p>Введите данные учётной записи</p>
          <label>
            Логин
            <Input
              required
              autoComplete="username"
              name="username"
              value={name}
              onChange={(e) => choose(e.target.value)}
            />
          </label>
          <label>
            Пароль
            <div className="password">
              <Input
                required
                placeholder="Введите пароль"
                name="password"
                autoComplete="current-password"
                type={show ? "text" : "password"}
              />
              <button
                type="button"
                className="icon"
                aria-label="Показать пароль"
                onClick={() => toggle(!show)}
              >
                {show ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </label>
          {error && <p role="alert">{error}</p>}
          <Button disabled={busy}>
            {busy ? "Входим…" : "Войти"} <ArrowRight />
          </Button>
          <small>Демонстрационные роли</small>
          <div className="demo">
            {Object.entries(roles).map(([v, r]) => (
              <button
                type="button"
                key={v}
                aria-pressed={name === v}
                onClick={() => choose(v)}
              >
                {r}
              </button>
            ))}
          </div>
        </form>
      </div>
    </main>
  );
}
const links = [
  ["/", "Обзор", LayoutDashboard],
  ["/greenhouses", "Теплицы", House],
  ["/sensors", "Все датчики", Radio],
  ["/analytics", "Сравнение теплиц", ChartNoAxesCombined],
  ["/alerts", "Тревоги", Bell],
  ["/connections", "Подключения", Network],
  ["/simulation", "Симуляция", FlaskConical],
  ["/users", "Пользователи", Users],
] as const;
function Workspace({ user, logout }: { user: User; logout: () => void }) {
  const admin = user.role === "admin",
    edit = user.role !== "observer";
  const houses = useAll<Site>("greenhouses/"),
    zones = useAll<Zone>("zones/");
  const [hid, setHouse] = useState(0),
    [zid, setZone] = useState(0),
    [incident, inspect] = useState(0),
    [menu, toggle] = useState(false);
  const nav = useNavigate();
  const lastFocus = useRef<HTMLElement | null>(null);
  const location = useLocation();
  const local =
    location.pathname === "/greenhouses" || location.pathname === "/simulation";
  const wanted =
    Number(new URLSearchParams(location.search).get("house")) || hid;
  const house = houses.find((h) => h.id === wanted) || houses[0];
  const { data: all, error, refetch } = useGet<Overview>("overview/", 2500);
  const localZones = all?.zones.filter((z) => z.greenhouse === house?.id) || [];
  const ids = new Set(localZones.map((z) => z.id));
  const live = all && {
    ...all,
    zones: localZones,
    sensors: all.sensors.filter((s) => ids.has(s.zone)),
    alerts: all.alerts.filter((a) => ids.has(a.zone)),
  };
  const previous = useRef<Set<number> | null>(null);
  const select = useCallback((id: number) => setZone(id), []);
  const choose = (id: number) => {
    setHouse(id);
    if (location.pathname === "/greenhouses") nav("/greenhouses?house=" + id);
    setZone(0);
  };
  const go = (e: Episode) => {
    const z = zones.find((z) => z.id === e.zone);
    if (!z) {
      toast.info("Зона уже в архиве");
      return;
    }
    setHouse(z.greenhouse);
    select(e.zone);
    nav(
      "/greenhouses?house=" +
        z.greenhouse +
        "&zone=" +
        e.zone +
        "&metric=" +
        e.metric +
        "&sensor=" +
        e.sensor,
    );
  };
  const zone =
    live?.zones.find((z) => z.id === zid) ||
    live?.zones.find((z) => z.count) ||
    live?.zones[0];
  useEffect(() => {
    if (zone && zone.id !== zid) select(zone.id);
  }, [zone?.id, zid]);
  useEffect(() => {
    if (!live || !all) return;
    for (const e of live.global_alerts)
      if (previous.current && !previous.current.has(e.id))
        toast.error(e.house + " · " + e.zone_name + " · " + metrics[e.metric], {
          action: { label: "К зоне", onClick: () => go(e) },
        });
    previous.current = new Set(live.global_alerts.map((e) => e.id));
  }, [live]);
  if (!live || !all)
    return <Loading retry={error ? () => refetch() : undefined} />;
  const count = live.global_alerts.filter((e) => !e.author).length;
  const stale =
    live.updated && Date.parse(live.time) - Date.parse(live.updated) > 18000;
  const sidebar = (
    <>
      <Brand />
      <div className="org-switch">
        <Building2 />
        <select
          aria-label="Организация"
          value={user.organization}
          onChange={(event) => {
            sessionStorage.gpOrg = event.target.value;
            window.location.assign("/");
          }}
        >
          {user.organizations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <ChevronDown />
      </div>
      <nav>
        {links.map(([p, label, Icon], i) =>
          (i >= 6 && !admin) || (i === 5 && !edit) ? null : (
            <div key={p}>
              {i === 5 && <small>Управление</small>}
              <NavLink to={p} onClick={() => toggle(false)}>
                <Icon />
                {label}
                {i === 4 && count > 0 && <b className="counter">{count}</b>}
              </NavLink>
            </div>
          ),
        )}
      </nav>
      <div className="account">
        <span className="avatar">{user.username[0].toUpperCase()}</span>
        <div>
          <b>{user.username}</b>
          <small>{roles[user.role]}</small>
        </div>
        <button className="icon" aria-label="Выйти" onClick={logout}>
          <LogOut />
        </button>
      </div>
    </>
  );
  return (
    <AppContext.Provider
      value={{
        user,
        admin,
        edit,
        houses,
        zones,
        house,
        zone,
        live,
        all,
        select,
        choose,
        inspect: (id) => {
          lastFocus.current = document.activeElement as HTMLElement;
          inspect(id);
        },
        go,
      }}
    >
      <aside>{sidebar}</aside>
      <Sheet open={menu} onOpenChange={toggle}>
        <SheetContent side="left" className="p-5">
          <SheetTitle className="sr-only">Меню</SheetTitle>
          <SheetDescription className="sr-only">
            Перейти к разделу
          </SheetDescription>
          {sidebar}
        </SheetContent>
      </Sheet>
      <div className="workspace">
        <header>
          <button
            aria-label="Меню"
            className="icon mobile"
            onClick={() => toggle(true)}
          >
            <Menu />
          </button>
          {local && (
            <div className="site">
              <House />
              <select
                value={house?.id || ""}
                aria-label="Теплица"
                onChange={(e) => choose(+e.target.value)}
              >
                {!houses.length && <option value="">Нет теплиц</option>}
                {houses.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </div>
          )}
          <span className="pill">
            <Activity />{" "}
            {user.organizations.find((o) => o.id === user.organization)?.demo
              ? "Демостенд"
              : "Рабочая среда"}
          </span>
          <div className="spacer" />
          <small className="fresh">
            <i /> {time(live.updated)} МСК
          </small>
          <button
            className="icon"
            aria-label={"Новые тревоги " + count}
            onClick={() => nav("/alerts")}
          >
            <Bell />
            {count > 0 && <b className="counter">{count}</b>}
          </button>
          <Theme />
        </header>
        <main className="content">
          {error ? (
            <div className="notice">
              Нет соединения с сервером · данные на {time(live.time)}
            </div>
          ) : (
            stale && (
              <div className="notice">
                Нет свежих измерений · последняя точка{" "}
                {time(live.updated, true)}
              </div>
            )
          )}
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/analytics" element={<OverviewPage compare />} />
            <Route
              path="/greenhouses"
              element={<HousePage key={house?.id} />}
            />
            <Route path="/sensors" element={<Devices />} />
            <Route path="/alerts" element={<Alerts />} />
            {edit && <Route path="/connections" element={<Connections />} />}
            {admin && (
              <>
                <Route path="/simulation" element={<Simulator />} />
                <Route path="/users" element={<Accounts />} />
              </>
            )}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      {incident > 0 && (
        <Incident
          id={incident}
          close={() => {
            inspect(0);
            setTimeout(() => lastFocus.current?.focus(), 50);
          }}
        />
      )}
    </AppContext.Provider>
  );
}
function Loading({ retry }: { retry?: () => void }) {
  return (
    <div className="loading">
      {retry ? (
        <Button onClick={retry}>Нет связи · повторить</Button>
      ) : (
        <div className="skeleton" />
      )}
    </div>
  );
}
function App() {
  const nav = useNavigate(),
    loc = useLocation();
  const [user, set] = useState<User | null>(),
    [failed, fail] = useState(false);
  const back = useRef(loc.pathname === "/login" ? "/" : loc.pathname);
  function reset() {
    client.clear();
    sessionStorage.removeItem("gpOrg");
    toast.dismiss();
    set(null);
    nav("/login", { replace: true });
  }
  function check() {
    fail(false);
    api<User>("auth/me/")
      .then((u) => {
        sessionStorage.gpOrg = String(u.organization);
        set(u);
      })
      .catch((e) => {
        if (e.fields) reset();
        else fail(true);
      });
  }
  useEffect(() => {
    check();
  }, []);
  useEffect(() => {
    const expired = () => {
      back.current = loc.pathname;
      reset();
    };
    window.addEventListener("expired", expired);
    return () => window.removeEventListener("expired", expired);
  }, [loc.pathname]);
  return user === undefined ? (
    <Loading retry={failed ? check : undefined} />
  ) : user ? (
    <Workspace
      user={user}
      logout={async () => {
        try {
          await api("auth/logout/", "POST");
          back.current = "/";
          reset();
        } catch {
          toast.error("Не удалось завершить сеанс");
        }
      }}
    />
  ) : (
    <Login
      done={(u) => {
        sessionStorage.gpOrg = String(u.organization);
        set(u);
        nav(back.current, { replace: true });
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
      <Toaster richColors position="bottom-right" />
    </BrowserRouter>
  </QueryClientProvider>,
);
import "./styles/greenpulse.css";
