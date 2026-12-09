// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, it } from "vitest";
import { ToolbarSelect } from "./filter-select";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// jsdom has no Web Animations API, and Base UI reads the running animations.
Reflect.set(Element.prototype, "getAnimations", () => []);

beforeAll(() => {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

/** Retries `check` until it passes, as the menu loads. */
async function waitFor(check: () => void) {
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

it("opens the menu that a click asked for before the menu loaded", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(() =>
    root?.render(
      <ToolbarSelect
        label="Sort by"
        prefix="Sort:"
        value="revenue"
        options={[
          { value: "revenue", label: "Revenue" },
          { value: "newest", label: "Newest" },
        ]}
        onChange={() => {}}
      />,
    ),
  );
  // Until the menu loads, its placeholder shows the current value.
  const placeholder = container.querySelector<HTMLElement>("span[aria-hidden]");
  expect(placeholder?.textContent).toBe("Sort:Revenue");
  act(() => placeholder?.click());
  await waitFor(() =>
    expect(
      [...document.body.querySelectorAll('[role="option"]')].map((option) =>
        option.textContent.trim(),
      ),
    ).toEqual(["Revenue", "Newest"]),
  );
  expect(
    container.querySelector('[aria-label="Sort by"]')?.textContent,
  ).toContain("Revenue");
});
