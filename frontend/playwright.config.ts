import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  timeout: 85000,
  use: {
    channel: "chrome",
    baseURL: "http://127.0.0.1:" + (process.env.PORT || 8137),
    viewport: { width: 1366, height: 900 },
    colorScheme: "light",
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
  },
  workers: 1,
});
