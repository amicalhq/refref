// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { widgetStore } from "../../lib/store";
import { WidgetContainer } from "./widget-container";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// jsdom has no media queries: a light desktop page.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList;

function addTrigger() {
  const trigger = document.createElement("a");
  trigger.href = "#refer";
  trigger.dataset.refrefOpen = "";
  trigger.append(document.createElement("span"));
  return document.body.appendChild(trigger);
}

async function render() {
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  await act(async () => root.render(<WidgetContainer />));
  return root;
}

afterEach(() => {
  document.body.replaceChildren();
  widgetStore.setState({ isOpen: false, anchor: null, mount: undefined });
});

it("opens the Widget at the data-refref-open element, also after page changes", async () => {
  widgetStore.setState({ initialized: true, status: "not_enrolled" });
  const trigger = addTrigger();
  const root = await render();

  // The page changes after the Widget mounts, and its own handler stops the
  // click from bubbling.
  const later = await act(async () => addTrigger());
  later.addEventListener("click", (event) => event.stopPropagation());

  // A click on a child of the trigger opens it, and the link does not
  // navigate.
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  act(() => {
    trigger.firstElementChild?.dispatchEvent(click);
  });
  expect(click.defaultPrevented).toBe(true);
  expect(widgetStore.getState()).toMatchObject({
    isOpen: true,
    anchor: trigger,
  });
  // Another trigger moves it; the same trigger again closes it.
  act(() => later.click());
  expect(widgetStore.getState()).toMatchObject({ isOpen: true, anchor: later });
  act(() => later.click());
  expect(widgetStore.getState().isOpen).toBe(false);

  act(() => root.unmount());
  trigger.click();
  expect(widgetStore.getState().isOpen).toBe(false);
});

it("ignores triggers for an inline Widget", async () => {
  widgetStore.setState({
    initialized: true,
    status: "not_enrolled",
    mount: "#refer",
  });
  const trigger = addTrigger();
  const root = await render();
  act(() => trigger.click());
  expect(widgetStore.getState().isOpen).toBe(false);
  act(() => root.unmount());
});
