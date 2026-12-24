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
  await expect(p.getByText("Обзор теплиц")).toBeVisible();
  await expect(p.locator(".gp-house .gp-map")).toHaveCount(2);
}
test("обзор и темы", async ({ page: p }) => {
  await login(p, "admin");
  await p.getByText("Отклонения", { exact: true }).click();
  await p.waitForTimeout(800);
  await p.screenshot({ path: "test-results/light.png", fullPage: true });
  const theme = p.getByRole("button", { name: "Сменить тему" });
  await theme.click();
  await p.waitForTimeout(250);
  await p.screenshot({ path: "test-results/eclipse.png" });
  await p.waitForTimeout(850);
  await p.screenshot({ path: "test-results/dark.png", fullPage: true });
  await expect(p.locator("html")).toHaveClass("dark");
  await expect(p.getByText("Отклонения", { exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await theme.click();
  await p.waitForTimeout(150);
  await theme.click();
  await p.waitForTimeout(950);
  await expect(p.locator("html")).toHaveClass("dark");
  await p.reload();
  await expect(p.locator("html")).toHaveClass("dark");
  await expect(p.locator(".gp-map").first()).toBeVisible();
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
  await start.click();
  const stop = a.getByRole("button", { name: "Вернуть в норму" });
  try {
    await expect(stop).toBeVisible();
    await expect(o.locator(".gp-alert").first()).toContainText("Температура", {
      timeout: 26000,
    });
    await o.locator(".gp-alert").first().click();
    await o.locator(".gp-alert").first().click();
    const id = await o.getByText(/Тревога №/).innerText();
    await o.getByRole("button", { name: "Принять в работу" }).click();
    await expect(o.getByRole("dialog")).toContainText("operator");
    await v.locator(".gp-alert").first().click();
    await v.locator(".gp-alert").first().click();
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
    "Сравнение теплиц",
    "Тревоги",
    "Все датчики",
  ]) {
    await p.getByRole("link", { name: route }).click();
    await expect(
      p.getByRole("heading", {
        name:
          route === "Теплицы"
            ? "Северная"
            : route === "Все датчики"
              ? "Датчики"
              : route,
        exact: true,
      }),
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
    timeout: 15000,
  });
  await p.getByRole("link", { name: "Тревоги" }).click();
  await expect(p.locator(".event").first()).toContainText("нет связи");
  await p.goto("/api/docs/");
  await expect(p.locator(".swagger-ui .opblock").first()).toBeVisible();
  expect(external).toEqual([]);
});
test("карта изменений, сквозняк и подключение", async ({ page: p }) => {
  await login(p, "admin");
  await p.locator(".gp-house").first().getByText("На план").click();
  await p.getByText("Динамика", { exact: true }).click();
  await p.getByLabel("Интервал динамики").selectOption("5");
  await expect(p.locator(".gp-tabs button")).toHaveCount(8);
  await p.getByLabel("Зона", { exact: true }).selectOption({ index: 1 });
  await p.getByLabel("Датчик на плане").selectOption({ label: "GH1-2-TEM-4" });
  await expect(p.locator(".recharts-area-curve").first()).toBeVisible();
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
    await p.locator(".gp-house").first().getByText("На план").click();
    await p.getByText("Динамика", { exact: true }).click();
    await expect(
      p.locator(".notice").filter({ hasText: "GH1-2-TEM-3" }),
    ).toContainText("отклонение", {
      timeout: 42000,
    });
    await p.locator(".notice").filter({ hasText: "GH1-2-TEM-3" }).click();
    await expect(
      p.getByLabel("Датчик на плане").locator("option:checked"),
    ).toContainText("GH1-2-TEM-3");
    await expect(p.locator(".recharts-area-curve").first()).toBeVisible();
    await p.waitForTimeout(650);
    await p.screenshot({ path: "test-results/draft.png", fullPage: true });
  } finally {
    await p.getByRole("link", { name: "Симуляция" }).click();
    await stop.click();
  }
  await p.getByRole("link", { name: "Обзор" }).click();
  await expect(
    p.locator(".notice").filter({ hasText: "GH1-2-TEM-3" }),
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
  await button("Создать теплицу").click();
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
  await p.getByRole("link", { name: "Все датчики", exact: true }).click();
  await button("Новый датчик").click();
  const source = dialog.locator("select[name=channel]");
  await expect(source.locator("option")).toHaveCount(2);
  await source.selectOption({ index: 0 });
  await save({ name: "У входа", code: "GH1-1-TEM" });
  await p.getByRole("link", { name: "Обзор" }).click();
  await expect(p.locator(".gp-house")).toHaveCount(1);
  await expect(p.locator(".gp-house .pill")).toHaveText("В норме", {
    timeout: 15000,
  });
  await p.getByLabel("Организация").selectOption({ label: "GreenPulse Demo" });
  await expect(p.locator(".gp-house")).toHaveCount(2);
});

test("Планировка, масштаб, проёмы и группа датчиков", async ({ page: p }) => {
  await login(p, "admin");
  await p.locator(".gp-house").first().getByText("На план").click();
  const button = (name: string) =>
    p.getByRole("button", { name, exact: true }).first();
  await expect(p.locator(".gp-tabs button")).toHaveCount(8);
  await p.screenshot({ path: "test-results/monitor.png", fullPage: true });
  await button("Окна и двери").click();
  await button("Отметить открытым").click();
  await expect(button("Отметить открытым")).toBeDisabled();
  await button("Отметить закрытым").click();
  await expect(button("Отметить закрытым")).toBeDisabled();
  await button("Планировка").click();
  const svg = p.locator(".gp-canvas");
  await expect(svg).toBeVisible();
  await p.screenshot({ path: "test-results/editor.png", fullPage: true });
  async function place(x: number, y: number) {
    const b = (await svg.boundingBox())!;
    await p.mouse.click(b.x + (x * b.width) / 1000, b.y + (y * b.height) / 600);
  }
  await place(275, 165);
  await expect(p.getByText("Вся группа · 5")).toBeVisible();
  await place(205, 180);
  await expect(p.getByRole("dialog")).toContainText("GH1-1-TEM");
  await button("Отмена").click();
  await button("Масштаб").click();
  await place(447, 29);
  await p.getByPlaceholder("Длина в метрах").fill("12");
  await button("Задать масштаб").click();
  await button("Черновик").click();
  await expect(p.getByText("Черновик сохранён")).toBeVisible();
  await p.reload();
  await button("К действующему").click();
  await expect(button("К действующему")).toHaveCount(0);
  await p
    .getByLabel("Теплица", { exact: true })
    .selectOption({ label: "Южная" });
  await expect(p.getByRole("heading", { name: "Южная" })).toBeVisible();
});

test("пять параметров тепловой карты и группа датчиков", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 1550, height: 1024 });
  await login(p, "admin");
  await p.locator(".gp-house").first().getByText("На план").click();
  const probes = p.locator(".gp-probe"),
    first = probes.first();
  await expect(probes).toHaveCount(20);
  await expect(p.locator(".gp-contours").first()).toBeVisible();
  await p.waitForTimeout(950);
  await first.hover();
  await expect(p.locator(".gp-float .gp-reading")).toHaveCount(5);
  await p.locator(".gp-detail").screenshot({ path: "gp-results/hover.png" });
  await first.click();
  await expect(p.locator("button.gp-reading")).toHaveCount(5);
  await p.getByRole("button", { name: "Сменить тему" }).click();
  await p.waitForTimeout(1100);
  for (const [i, m] of [
    "temperature",
    "air",
    "soil",
    "light",
    "co2",
  ].entries()) {
    await p.locator("button.gp-reading").nth(i).click();
    await p.mouse.move(10, 10);
    await expect(p.getByLabel("Параметр карты")).toHaveValue(m);
    await expect(p.locator(".gp-probe[aria-pressed=true]")).toHaveCount(1);
    await expect(p.locator(".gp-contours").first()).toBeVisible();
    await expect(p.locator(".gp-probe > rect")).toHaveCount(20);
    await p.waitForTimeout(840);
    await p
      .locator(".gp-detail")
      .screenshot({ path: "gp-results/field-" + m + ".png" });
  }
  await expect(p.getByLabel("Шкала", { exact: true })).toHaveValue("fixed");
  await expect(p.locator(".gp-legend")).toContainText("350");
  await p.getByLabel("Изолинии").uncheck();
  await expect(p.locator(".gp-contours")).toHaveCount(0);
  await p.getByLabel("Значения", { exact: true }).uncheck();
  await expect(first.locator("rect")).toHaveCount(0);
  await p.getByLabel("Значения", { exact: true }).check();
  await p.getByLabel("Изолинии").check();
  await p.getByLabel("Шкала", { exact: true }).selectOption("auto");
  await p.getByLabel("Параметр карты").selectOption("temperature");
  for (const width of [768, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await probes.nth(1).click();
    await expect(p.locator("button.gp-reading")).toHaveCount(5);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(
      width,
    );
    await p
      .locator(".gp-detail")
      .screenshot({ path: "gp-results/thermal-" + width + ".png" });
    if (width === 390) {
      await p.getByText("Увеличить план", { exact: false }).click();
      await expect(p.locator(".gp-enlarged")).toBeVisible();
      expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(
        width,
      );
      await p.getByText("Весь план", { exact: false }).click();
    }
  }
});

test("Отмена и повтор в планировке с клавиатуры", async ({ page: p }) => {
  await login(p, "admin");
  const scale = p.getByLabel("Шкала", { exact: true });
  await expect(scale).toHaveValue("auto");
  await p.locator(".gp-house").first().getByText("На план").click();
  await expect(scale).toHaveValue("fixed");
  await expect(p.locator(".gp-legend")).toContainText("≤ 18");
  await scale.selectOption({ label: "Адаптивная" });
  await expect(scale).toHaveValue("auto");
  await expect(p.locator(".gp-legend")).not.toContainText("≤");

  const button = (name: string) => p.getByRole("button", { name, exact: true });
  await button("Планировка").click();
  const svg = p.locator(".gp-canvas");
  await expect(svg).toBeVisible();
  const box = (await svg.boundingBox())!;
  const place = (x: number, y: number) =>
    p.mouse.click(box.x + x * box.width, box.y + y * box.height);
  const segments = svg.locator("polyline");
  const before = await segments.count();
  const point = button("Убрать последнюю точку");
  await button("Стена").click();
  await place(0.2, 0.3);
  await expect(point).toBeVisible();
  await p.keyboard.press("Control+z");
  await expect(point).toHaveCount(0);
  await p.keyboard.press("Control+Shift+z");
  await expect(point).toBeVisible();
  await place(0.4, 0.3);
  await expect(segments).toHaveCount(before + 1);
  await p.keyboard.press("Control+z");
  await expect(segments).toHaveCount(before);
  await button("Повторить").click();
  await expect(segments).toHaveCount(before + 1);
  await button("Удалить").click();
  await place(0.3, 0.3);
  await expect(segments).toHaveCount(before);
  await p.keyboard.press("Meta+z");
  await expect(segments).toHaveCount(before + 1);
  await p.keyboard.press("Meta+Shift+z");
  await expect(segments).toHaveCount(before);

  await button("Масштаб").click();
  await place(0.4, 0.05);
  await p.getByPlaceholder("Длина в метрах").focus();
  await p.keyboard.press("Control+z");
  await expect(button("Повторить")).toBeDisabled();
  await button("Отменить").click();
  await expect(segments).toHaveCount(before + 1);
  await button("Контур").click();
  await place(0.2, 0.3);
  await expect(button("Повторить")).toBeDisabled();
});

test("Навигация по холсту без смены инструментов", async ({ page: p }) => {
  await login(p, "admin");
  await p.locator(".gp-house").first().getByText("На план").click();
  const button = (name: string) =>
    p.getByRole("button", { name, exact: true }).first();
  await button("Планировка").click();
  const svg = p.locator(".gp-canvas");
  const view = async () =>
    svg.evaluate((el) => el.getAttribute("viewBox")!.split(" ").map(Number));
  await expect(svg).toBeVisible();
  await expect(svg).toHaveAttribute("viewBox", "0 0 1000 600");
  await button("Контур").click();
  const b = (await svg.boundingBox())!;
  const x = b.x + b.width * 0.4,
    y = b.y + b.height * 0.36;
  await p.mouse.move(x, y);
  await p.mouse.down({ button: "middle" });
  await p.mouse.move(x + 92, y + 61, { steps: 6 });
  await p.mouse.up({ button: "middle" });
  await expect.poll(async () => (await view())[0]).toBeLessThan(-80);
  const v = await view();
  expect(v[1]).toBeLessThan(-45);
  await expect(button("Контур")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Убрать последнюю точку")).toHaveCount(0);
  const pageY = await p.evaluate(() => scrollY);
  await p.mouse.wheel(50, 81);
  await expect.poll(async () => (await view())[1]).toBeGreaterThan(v[1] + 40);
  expect((await view())[0]).toBeGreaterThan(v[0] + 30);
  expect(await p.evaluate(() => scrollY)).toBe(pageY);
  await button("Весь план").click();
  await p.mouse.move(x, y);
  await p.keyboard.down("Space");
  await p.mouse.down();
  await p.mouse.move(x + 50, y + 30, { steps: 3 });
  await p.mouse.up();
  await p.keyboard.up("Space");
  await expect.poll(async () => (await view())[0]).toBeLessThan(-35);
  await expect(button("Убрать последнюю точку")).toHaveCount(0);
  await button("Весь план").click();
  await svg.evaluate(
    (el, { x, y }) =>
      el.dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          clientX: x,
          clientY: y,
          deltaY: -40,
          bubbles: true,
          cancelable: true,
        }),
      ),
    { x, y },
  );
  await expect.poll(async () => (await view())[2]).toBeLessThan(800);
  const close = await view();
  expect(Math.abs(close[0] + close[2] * 0.4 - 400)).toBeLessThan(3);
  expect(Math.abs(close[1] + close[3] * 0.36 - 216)).toBeLessThan(3);
  await button("Весь план").click();
  await p.locator('[title="Отдалить"]').click();
  await expect.poll(async () => (await view())[2]).toBeGreaterThan(1000);
  await p.mouse.click(b.x + b.width * 0.04, b.y + b.height * 0.05);
  const mark = svg.locator("circle[fill='var(--green)']").last();
  await expect(mark).toBeVisible();
  expect(Number(await mark.getAttribute("cx"))).toBeLessThan(0);
  expect(Number(await mark.getAttribute("cy"))).toBeLessThan(0);
  await button("Весь план").click();
  await expect.poll(async () => (await view())[0]).toBeLessThan(0);
  await button("Убрать последнюю точку").click();
  await button("Весь план").click();
  await expect(svg).toHaveAttribute("viewBox", "0 0 1000 600");
  await p.locator('[title="Отдалить"]').click();
  await p
    .locator(".gp-detail")
    .screenshot({ path: "gp-results/plan-canvas.png" });
  await svg.evaluate(
    (el, { x, y }) => {
      for (const [name, scale] of [
        ["gesturestart", 1],
        ["gesturechange", 1.33],
        ["gestureend", 1.33],
      ] as const)
        el.dispatchEvent(
          Object.assign(new Event(name, { cancelable: true }), {
            clientX: x,
            clientY: y,
            scale,
          }),
        );
    },
    { x, y },
  );
  await expect.poll(async () => (await view())[2]).toBeCloseTo(1000);
  await button("Весь план").click();
  await p.locator('[title="Отдалить"]').click();
  for (const [px, py] of [
    [0.05, 0.05],
    [0.95, 0.05],
    [0.95, 0.95],
    [0.05, 0.95],
  ]) {
    await p.mouse.click(b.x + px * b.width, b.y + py * b.height);
  }
  await button("Замкнуть контур").click();
  await button("Черновик").click();
  await expect(p.getByText("Черновик сохранён")).toBeVisible();
  await p.reload();
  await expect(button("К действующему")).toBeVisible();
  await expect.poll(async () => (await view())[2]).toBeGreaterThan(1200);
  await button("К действующему").click();
  await expect(button("К действующему")).toHaveCount(0);
  await expect(svg).toHaveAttribute("viewBox", "0 0 1000 600");
});
