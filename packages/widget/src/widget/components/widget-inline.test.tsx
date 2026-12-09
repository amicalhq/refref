// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refreshActivity } from "../../lib/rewards";
import { widgetStore } from "../../lib/store";
import { Widget } from "./widget";

vi.mock("../../lib/rewards", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/rewards")>()),
  refreshActivity: vi.fn(),
  markRewardsSeen: vi.fn(),
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// jsdom has no media queries: a light desktop page.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList;

let root: Root;
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  widgetStore.setState({
    isOpen: false,
    mount: undefined,
    rewardsOnly: false,
  });
  vi.clearAllMocks();
});

// The Rewards tab shows for a participant whose enrollment ended.
const rewardsOnly = { initialized: true, status: "not_enrolled" as const };

it("refreshes the Rewards of an inline Widget, which is always open", async () => {
  widgetStore.setState({
    ...rewardsOnly,
    rewardsOnly: true,
    mount: "#refer",
    isOpen: false,
  });
  await act(async () => root.render(<Widget />));
  expect(refreshActivity).toHaveBeenCalledTimes(1);
});

it("does not refresh the Rewards of a closed floating Widget", async () => {
  widgetStore.setState({ ...rewardsOnly, rewardsOnly: true, isOpen: false });
  await act(async () => root.render(<Widget />));
  expect(refreshActivity).not.toHaveBeenCalled();
});
