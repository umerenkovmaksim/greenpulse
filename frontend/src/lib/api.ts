import { createContext, useContext } from "react";
import { useQuery, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Thermometer, Droplets, Sprout, Sun, Wind } from "lucide-react";
export const icons = {
  temperature: Thermometer,
  air: Droplets,
  soil: Sprout,
  light: Sun,
  co2: Wind,
};
export const metrics = {
  temperature: "Температура",
  air: "Влажность воздуха",
  soil: "Влажность почвы",
  light: "Освещённость",
  co2: "Уровень CO₂",
};
export const units = {
  temperature: "°C",
  air: "%",
  soil: "%",
  light: "лк",
  co2: "ppm",
};
export const roles = {
  admin: "Администратор",
  operator: "Оператор",
  observer: "Наблюдатель",
};
export const scenarios = {
  heat: "Перегрев",
  dry: "Пересыхание почвы",
  draft: "Сквозняк у двери",
  offline: "Отказ датчика",
};
export const kinds = {
  high: "Выше нормы",
  low: "Ниже нормы",
  offline: "Нет связи",
};
export const reasons: Record<string, string> = {
  normal: "В пределах нормы",
  connected: "Связь восстановлена",
  retired: "Датчик снят с эксплуатации",
  disabled: "Датчик отключён",
  moved: "Датчик перенесён",
  opposite: "Отклонение в другую сторону",
};
export type Metric = keyof typeof metrics;
export type User = {
  organization: number;
  organizations: {
    id: number;
    name: string;
    demo: boolean;
    role: keyof typeof roles;
  }[];
  id: number;
  role: keyof typeof roles;
  username: string;
  is_active: boolean;
};
export type House = {
  id: number;
  name: string;
  description: string;
  archived_at?: string;
};
export type Zone = {
  id: number;
  greenhouse: number;
  name: string;
  crop: string;
  position: number;
  count: number;
  archived_at?: string;
};
export type Sensor = {
  channel: number | null;
  protocol: string;
  emulated: boolean;
  x: number;
  y: number;
  id: number;
  zone: number;
  name: string;
  code: string;
  metric: Metric;
  description: string;
  enabled: boolean;
  deleted_at?: string;
  last_seen?: string;
  trend: number[];
  threshold: { low: number; high: number; custom?: boolean };
  source: string;
};
export type Episode = {
  id: number;
  sensor: number;
  code: string;
  zone: number;
  zone_name: string;
  crop: string;
  house: string;
  kind: keyof typeof kinds;
  metric: Metric;
  author: string;
  limit: number;
  extreme: number;
  started_at: string;
  ended_at: string;
  reason: string;
  acknowledged_at: string;
};
export type Run = {
  id: number;
  sensor: number;
  code: string;
  kind: keyof typeof scenarios;
  stage: number;
  started_at: string;
  ended_at: string;
  author: string;
};
export type Overview = {
  time: string;
  updated: string;
  zones: Zone[];
  sensors: Sensor[];
  alerts: Episode[];
  global_alerts: Episode[];
};
export type Page<T> = { results: T[]; count: number; next: string | null };
export const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 1500 },
    mutations: { retry: false },
  },
});
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const token = document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] || "";
  const org = sessionStorage.getItem("gpOrg");
  const res = await fetch("/api/v1/" + path, {
    method,
    headers: {
      ...(org && !path.startsWith("auth/login")
        ? { "X-Organization": org }
        : {}),
      "Content-Type": "application/json",
      "X-CSRFToken": token,
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (org !== sessionStorage.getItem("gpOrg") && !path.startsWith("auth"))
    throw new Error("Организация изменилась");
  if (!res.ok) {
    if (json?.code === "session" && !path.startsWith("auth"))
      window.dispatchEvent(new Event("expired"));
    throw Object.assign(
      new Error(json?.message || "Ошибка сервера " + res.status),
      { fields: json?.fields },
    );
  }
  return json;
}
export function useGet<T>(key: string, interval = 0) {
  return useQuery<T>({
    queryKey: [sessionStorage.gpOrg, key],
    enabled: !!key,
    queryFn: () => api<T>(key),
    refetchInterval: interval || false,
  });
}
export function useAll<T>(path: string, interval = 10000) {
  return (
    useQuery({
      queryKey: [sessionStorage.gpOrg, "list", path],
      queryFn: async () => {
        const rows: T[] = [];
        for (let i = 1; ; i++) {
          const p: Page<T> = await api(
            path + (path.includes("?") ? "&" : "?") + "page=" + i,
          );
          rows.push(...p.results);
          if (!p.next) return rows;
        }
      },
      refetchInterval: interval,
    }).data || []
  );
}
export async function change(
  path: string,
  method = "POST",
  data?: unknown,
  message = "Изменения сохранены",
) {
  try {
    await api(path, method, data);
    await client.invalidateQueries();
    toast.success(message);
    return true;
  } catch (e) {
    toast.error((e as Error).message);
    return false;
  }
}
export const fmt = (n: number | null | undefined, d = 1) =>
  n == null ? "—" : n.toLocaleString("ru-RU", { maximumFractionDigits: d });
export const time = (s?: string, full = false) =>
  s
    ? new Date(s).toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow",
        ...(full ? { day: "2-digit", month: "2-digit" } : {}),
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";
export const age = (s?: string) => {
  if (!s) return "Нет данных";
  const t = Math.max(0, Math.floor((Date.now() - Date.parse(s)) / 1000));
  return t < 60 ? t + " с назад" : Math.floor(t / 60) + " мин назад";
};
export const AppContext = createContext<{
  user: User;
  admin: boolean;
  edit: boolean;
  houses: House[];
  zones: Zone[];
  house?: House;
  zone?: Zone;
  live: Overview;
  all: Overview;
  select: (id: number) => void;
  choose: (id: number) => void;
  inspect: (id: number) => void;
  go: (e: Episode) => void;
}>(null!);
export const useApp = () => useContext(AppContext);
