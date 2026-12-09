// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultWidgetConfig } from "@refref/types";
import { widgetStore } from "@/lib/store";
import { AppPage } from "./page";
import type { StartResult } from "./session";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// jsdom has no media queries: a light phone-size page.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList;

const link = "https://refer.test/k7m2";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  // The state after the init of the page, which renders inline.
  widgetStore.setState({
    mount: host,
    initialized: true,
    status: "enrolled",
    rewardsOnly: false,
    config: {
      ...defaultWidgetConfig,
      referralLink: link,
      referralCode: "k7m2",
    },
    app: {},
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(start: () => Promise<StartResult>) {
  await act(async () => root.render(<AppPage start={start} />));
}

describe("the states of the app page", () => {
  it("shows loading until the start ends", async () => {
    await show(() => new Promise(() => undefined));
    expect(host.querySelector('[role="status"]')?.ariaLabel).toBe("Loading");
  });

  it("shows the Widget at full height for a participant who can share", async () => {
    await show(() => Promise.resolve("ready"));
    expect(host.querySelector("input")?.value).toBe(link);
    expect(host.querySelector("section")?.className).toContain("h-dvh");
    // In the app page the badge navigates the page itself.
    const badge = [...host.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Powered by RefRef",
    );
    expect(badge?.hasAttribute("target")).toBe(false);
  });

  it("says that a participant without sharing is not enrolled", async () => {
    widgetStore.setState({ status: "not_enrolled", rewardsOnly: false });
    await show(() => Promise.resolve("ready"));
    expect(host.textContent).toBe(
      "Referrals are not available for your account right now.",
    );
  });

  it("shows an error with a retry that starts again", async () => {
    const start = vi
      .fn<() => Promise<StartResult>>()
      .mockResolvedValueOnce("error")
      .mockResolvedValueOnce("ready");
    await show(start);
    expect(host.textContent).toContain("Your referral page could not load.");
    const retry = host.querySelector("button");
    expect(retry?.textContent).toBe("Try again");
    await act(async () => retry?.click());
    expect(start).toHaveBeenCalledTimes(2);
    expect(host.querySelector("input")?.value).toBe(link);
  });

  it("asks to open the screen again after the session ended, not to reload", async () => {
    await show(() => Promise.resolve("ended"));
    expect(host.textContent).toBe(
      "Your session ended.Close this screen and open it again.",
    );
    expect(host.textContent).not.toContain("Reload");
    expect(host.querySelector("button")).toBeNull();
  });
});
