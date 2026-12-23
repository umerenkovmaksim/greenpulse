// @vitest-environment jsdom
import { test, expect, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { Theme } from "./components/Theme";
import { Glasshouse } from "./features/greenhouse/Glasshouse";
import { fmt } from "./lib/api";
test("Схема передаёт идентификатор зоны", () => {
  const select = vi.fn();
  const view = render(<Glasshouse onPick={select} />);
  fireEvent.click(view.getByText("2"));
  expect(select).toHaveBeenCalledWith(2);
});
test("Нет данных отличается от нуля", () => {
  expect(fmt(null)).toBe("—");
  expect(fmt(0)).toBe("0");
});
test("Мгновенное переключение без View Transitions", () => {
  vi.stubGlobal("localStorage", {});
  const view = render(<Theme />);
  const button = view.getByRole("button");
  fireEvent.click(button);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(localStorage.theme).toBe("dark");
  fireEvent.click(button);
  expect(localStorage.theme).toBe("light");
});
