import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
const password =
  process.env.DEMO_PASSWORD ||
  readFileSync("../.env", "utf8").match(/^DEMO_PASSWORD=(.+)$/m)![1];
async function login(p: Page, user: string) {
  p.on("pageerror", (err) => console.error(err.message));
  await p.goto("/");
  await p.getByLabel("Логин").fill(user);
  if (user === "admin") await p.screenshot({ path: "test-results/login.png" });
  await p.locator("[name=password]").fill(password);
  await p.getByText("Войти", { exact: true }).click();
  await expect(p.getByText("Обзор теплицы")).toBeVisible();
  await expect(p.locator(".recharts-area-curve").first()).toBeVisible();
}
test("обзор и темы", async ({ page: p }) => {
  await login(p, "admin");
  await p.locator(".zonebar button").nth(1).click();
  await p.getByRole("tab", { name: "6 ч" }).click();
  await p.waitForTimeout(800);
  await p.screenshot({ path: "test-results/light.png", fullPage: true });
  const theme = p.getByRole("button", { name: "Сменить тему" });
  await theme.click();
  await p.waitForTimeout(250);
  await p.screenshot({ path: "test-results/eclipse.png" });
  await p.waitForTimeout(850);
  await p.screenshot({ path: "test-results/dark.png", fullPage: true });
  await expect(p.locator("html")).toHaveClass("dark");
  await expect(p.locator(".zonebar button").nth(1)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(p.getByRole("tab", { name: "6 ч" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await theme.click();
  await p.waitForTimeout(150);
  await theme.click();
  await p.waitForTimeout(950);
  await expect(p.locator("html")).toHaveClass("dark");
  await p.reload();
  await expect(p.locator("html")).toHaveClass("dark");
  await expect(p.locator(".zonebar")).toBeVisible();
  for (const width of [768, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await p.waitForTimeout(500);
    await p.screenshot({
      path: "test-results/" + width + ".png",
      fullPage: true,
    });
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(
      width,
    );
  }
});
test("три роли и один перегрев", async ({ browser }) => {
  const [a, o, v] = await Promise.all(
    ["admin", "operator", "observer"].map(async (name) => {
      const p = await browser.newPage();
      await login(p, name);
      return p;
    }),
  );
  await expect(v.getByRole("link", { name: "Симуляция" })).toHaveCount(0);
  await a.getByRole("link", { name: "Симуляция" }).click();
  await a
    .getByLabel("Зона", { exact: true })
    .selectOption({ label: "Зона 2 · Томаты" });
  const start = a.locator(".scenarios section").first().getByRole("button");
  await o.locator(".zonebar button").nth(1).click();
  await o.getByRole("tab", { name: "6 ч" }).click();
  await start.click();
  const stop = a.getByRole("button", { name: "Вернуть в норму" });
  try {
    await expect(stop).toBeVisible();
    await expect(o.locator(".notice").first()).toContainText("Температура", {
      timeout: 21000,
    });
    await o.getByRole("button", { name: "Сменить тему" }).click();
    await expect(o.locator(".metric").first()).toContainText("Тревога");
    await expect(
      o.locator(".plot circle[fill='var(--red)']").first(),
    ).toBeVisible({ timeout: 8000 });
    await expect(o.locator(".zonebar button").nth(1)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(o.getByRole("tab", { name: "6 ч" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await o.locator(".notice button").first().click();
    const id = await o.getByText(/Тревога №/).innerText();
    await o.getByRole("button", { name: "Принять в работу" }).click();
    await expect(o.getByRole("dialog")).toContainText("operator");
    await v.locator(".notice button").first().click();
    await expect(v.getByRole("dialog")).toContainText(id);
    await expect(v.getByRole("dialog")).toContainText("operator");
    await expect(
      v.getByRole("button", { name: "Принять в работу" }),
    ).toHaveCount(0);
    await expect(o.getByRole("dialog")).toContainText("34 °C", {
      timeout: 12000,
    });
  } finally {
    if (await stop.isVisible()) await stop.click();
  }
  await expect(v.getByRole("dialog")).toContainText("В пределах нормы", {
    timeout: 9000,
  });
  await Promise.all([a, o, v].map((p) => p.close()));
});
test("доступ к справочникам, архиву и локальной документации", async ({
  page: p,
}) => {
  await login(p, "admin");
  for (const route of [
    "Теплицы",
    "Пользователи",
    "Аналитика",
    "Тревоги",
    "Датчики",
  ]) {
    await p.getByRole("link", { name: route }).click();
    await expect(
      p.getByRole("heading", { name: route, exact: true }),
    ).toBeVisible();
  }
  await p.getByText("GH1-2-TEM", { exact: true }).click();
  await p.getByRole("button", { name: "Пороги" }).click();
  await p.locator("[name=low]").fill("90");
  await p.getByRole("button", { name: "Сохранить" }).click();
  await expect(p.getByRole("alert")).toContainText("Проверьте границы");
  await p.keyboard.press("Escape");
  await expect(p.getByRole("button", { name: "Пороги" })).toBeVisible();
  await p.goto("/api/docs/");
  await expect(p.locator(".swagger-ui .opblock").first()).toBeVisible({
    timeout: 11000,
  });
});

test("отказ датчика, восстановление и отсутствие внешних запросов", async ({
  page: p,
}) => {
  const external: string[] = [];
  await p.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") return route.continue();
    external.push(url.hostname);
    return route.abort();
  });
  await p.emulateMedia({ reducedMotion: "reduce" });
  await login(p, "admin");
  await p.getByRole("button", { name: "Сменить тему" }).click();
  await expect(p.locator("html")).toHaveClass("dark");
  await p.getByRole("link", { name: "Симуляция" }).click();
  await p.locator(".scenarios section").last().getByRole("button").click();
  const stop = p.getByRole("button", { name: "Восстановить связь" });
  try {
    await expect(stop).toBeVisible();
    await expect(
      p.getByRole("button", { name: "Новые тревоги 1" }),
    ).toBeVisible({ timeout: 26000 });
  } finally {
    if (await stop.isVisible()) await stop.click();
  }
  await expect(p.getByRole("button", { name: "Новые тревоги 0" })).toBeVisible({
    timeout: 7000,
  });
  await p.getByRole("link", { name: "Тревоги" }).click();
  await expect(p.locator(".event").first()).toContainText("нет связи");
  await p.goto("/api/docs/");
  await expect(p.locator(".swagger-ui .opblock").first()).toBeVisible();
  expect(external).toEqual([]);
});
test("карта изменений, сквозняк и подключение", async ({ page: p }) => {
  await login(p, "admin");
  await p.getByRole("tab", { name: "Динамика" }).click();
  await expect(p.locator(".probe")).toHaveCount(20);
  await p.getByLabel("Интервал сравнения").selectOption("5");
  await p.locator(".probe[title^='GH1-2-TEM-4 ']").click();
  await expect(p.locator(".legend")).toContainText("GH1-2-TEM-4");
  await p.getByRole("link", { name: "Подключения" }).click();
  await expect(p.locator(".gateway-menu button")).toHaveCount(10, {
    timeout: 10000,
  });
  await expect(p.locator(".channel").first()).toContainText("На связи", {
    timeout: 10000,
  });
  await p.screenshot({ path: "test-results/connections.png" });
  await p.getByRole("link", { name: "Симуляция" }).click();
  await p.locator(".scenarios section").nth(2).getByRole("button").click();
  const stop = p.getByRole("button", { name: "Вернуть в норму" });
  try {
    await expect(stop).toBeVisible();
    await p.getByRole("link", { name: "Обзор" }).click();
    await p.getByRole("tab", { name: "Динамика" }).click();
    await expect(
      p.locator(".advice").filter({ hasText: "GH1-2-TEM-3" }),
    ).toContainText("сквозняка", {
      timeout: 42000,
    });
    await p.locator(".advice").filter({ hasText: "GH1-2-TEM-3" }).click();
    await expect(p.locator(".legend")).toContainText("GH1-2-TEM-3");
    await expect(p.locator(".recharts-area-curve").first()).toBeVisible();
    await p.waitForTimeout(650);
    await p.screenshot({ path: "test-results/draft.png", fullPage: true });
  } finally {
    await p.getByRole("link", { name: "Симуляция" }).click();
    await stop.click();
  }
  await p.getByRole("link", { name: "Обзор" }).click();
  await expect(
    p.locator(".advice").filter({ hasText: "GH1-2-TEM-3" }),
  ).toHaveCount(0, { timeout: 12000 });
});
test("настройка с нуля в изолированной организации", async ({ page: p }) => {
  test.skip(
    !process.env.GP_EMPTY_TEST,
    "Проводить только на отдельной копии базы",
  );
  await login(p, "admin");
  await p.getByLabel("Организация").selectOption({ label: "Моя организация" });
  const button = (name: string) =>
    p.getByRole("button", { name, exact: true }).first();
  const dialog = p.getByRole("dialog");
  async function save(fields: Record<string, string>) {
    for (const [k, v] of Object.entries(fields))
      await dialog.locator("[name=" + k + "]").fill(v);
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(p.getByText("Начните с первой теплицы")).toBeVisible();
  await p.screenshot({ path: "test-results/blank.png" });
  await button("Открыть теплицы").click();
  await button("Теплица").click();
  await save({ name: "Северная" });
  await button("Зона").click();
  await save({ name: "Зона 1", crop: "Томаты", position: "1" });
  await p.getByRole("link", { name: "Подключения" }).click();
  await button("Новое подключение").click();
  await save({ name: "Стенд №1" });
  await button("Канал").click();
  await save({ name: "Температура" });
  await expect(p.locator(".channel").first()).toContainText("На связи", {
    timeout: 15000,
  });
  await p.getByRole("link", { name: "Датчики", exact: true }).click();
  await button("Новый датчик").click();
  const source = dialog.locator("select[name=channel]");
  await expect(source.locator("option")).toHaveCount(2);
  await source.selectOption({ index: 0 });
  await save({ name: "У входа", code: "GH1-1-TEM" });
  await p.getByRole("link", { name: "Обзор" }).click();
  await expect(p.locator(".probe")).toHaveCount(1);
  await expect(p.locator(".probe")).not.toHaveClass(/absent/, {
    timeout: 13000,
  });
  await p.getByLabel("Организация").selectOption({ label: "GreenPulse Demo" });
  await expect(p.locator(".probe")).toHaveCount(20);
});
