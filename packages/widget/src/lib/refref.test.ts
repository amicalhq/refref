import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultWidgetConfig } from "@refref/types";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { RefRef: [] });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * Stubs fetch, with the first pages of the Rewards tab answered empty: the
 * init of a participant with a Program loads them.
 */
const stubFetch = (fetcher: (url: string, init?: unknown) => unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: unknown) => {
      if (url.includes("/v1/widget/referrals"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ items: [], nextCursor: null }),
        });
      if (url.includes("/v1/widget/rewards"))
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ summary: null, items: [], nextCursor: null }),
        });
      return fetcher(url, init);
    }),
  );

describe("Widget canonical enrollment", () => {
  it("shares only the authenticated enrollment's canonical link", async () => {
    stubFetch(
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          widgetConfig: {
            ...defaultWidgetConfig,
            title: "Give $20, get $20",
            referralLink: "https://refer.test/code",
            referralCode: "code",
          },
          brand: {
            name: "Acme",
            logoUrl: null,
            logoDarkUrl: null,
            iconUrl: null,
            color: "#0e7490",
          },
          status: "enrolled",
          projectId: "project",
          participantId: "participant",
          enrollmentId: "enrollment",
          programId: "program",
          showBranding: false,
          offer: { referrer: [], referee: [] },
          latestRewardAt: null,
          referralLinks: [
            {
              refCodeId: "code-id",
              refCode: "code",
              url: "https://refer.test/code",
            },
          ],
        }),
      }),
    );
    const api = (await import("./refref")).initRefRef();
    await api.init({
      token: "backend-token",
      apiUrl: "https://api.test",
    });
    // The token names the Program and its Project: init sends no body.
    expect(fetch).toHaveBeenCalledWith("https://api.test/v1/widget/init", {
      method: "POST",
      headers: { Authorization: "Bearer backend-token" },
    });
    expect(api.getConfig()).toMatchObject({
      title: "Give $20, get $20",
      referralLink: "https://refer.test/code",
    });
    const { widgetStore } = await import("./store");
    expect(widgetStore.getState()).toMatchObject({
      projectId: "project",
      participantId: "participant",
      status: "enrolled",
      // The Program turned "Powered by RefRef" off.
      showBranding: false,
    });
  });

  it("accepts minimal not_enrolled responses and clears the prior account's sharing link", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "not_enrolled",
        projectId: "project",
        participantId: "another-participant",
        referralLinks: [],
        history: null,
      }),
    });
    stubFetch(fetcher);
    const api = (await import("./refref")).initRefRef();
    api.setConfig({ referralLink: "https://refer.test/previous-account" });
    await api.init({
      token: "backend-token",
      apiUrl: "https://api.test",
    });
    expect(api.getConfig().referralLink).toBe("");
    const { widgetStore } = await import("./store");
    expect(widgetStore.getState()).toMatchObject({
      initialized: true,
      participantId: "another-participant",
      status: "not_enrolled",
      referralLinks: {},
    });
  });

  it("gets a new token when the API refuses the token of init", async () => {
    const getToken = vi.fn().mockResolvedValue("fresh-token");
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          error: {
            code: "AUTH_REQUIRED",
            message: "Invalid or expired token",
            requestId: "req_widgettest",
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "not_enrolled",
          projectId: "project",
          participantId: "participant",
          referralLinks: [],
          history: null,
        }),
      });
    stubFetch(fetcher);
    const api = (await import("./refref")).initRefRef();
    await api.init({
      token: "expired-token",
      getToken,
      apiUrl: "https://api.test",
    });
    expect(getToken).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://api.test/v1/widget/init",
      expect.objectContaining({
        headers: { Authorization: "Bearer fresh-token" },
      }),
    );
    const { widgetStore } = await import("./store");
    expect(widgetStore.getState()).toMatchObject({
      initialized: true,
      token: "fresh-token",
      status: "not_enrolled",
    });
  });

  it("reports the message of an API error envelope", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stubFetch(
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: "INVALID_REQUEST",
            message: "The Widget shows only a referral Program.",
            requestId: "req_widgettest",
          },
        }),
      }),
    );
    const api = (await import("./refref")).initRefRef();
    await expect(
      api.init({
        token: "backend-token",
        apiUrl: "https://api.test",
      }),
    ).rejects.toThrow("The Widget shows only a referral Program.");
    log.mockRestore();
  });
});

describe("window.RefRef", () => {
  type RefRefProxy = Exclude<Window["RefRef"], unknown[]>;
  const refRef = () => window.RefRef as RefRefProxy;
  const initParams = {
    token: "backend-token",
    apiUrl: "https://api.test",
  };

  it("reads isOpen as the open state before and after init", async () => {
    const { initRefRef } = await import("./refref");
    expect(refRef().isOpen).toBe(false);
    initRefRef();
    expect(refRef().isOpen).toBe(false);
    refRef().open();
    expect(refRef().isOpen).toBe(true);
    // After init, a property that is not a command gives no queuing function.
    expect(Reflect.get(refRef(), "then")).toBeUndefined();
  });

  it("runs a method that the page read before the Widget was ready and called after", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    stubFetch(fetcher);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { initRefRef } = await import("./refref");
      // As in `RefRef.init({ token: await widgetToken() })` during page load.
      const init = refRef().init;
      initRefRef();
      // The stubbed API is offline, so init fails after its request.
      await expect(init(initParams)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledWith(
        "https://api.test/v1/widget/init",
        expect.anything(),
      );
    } finally {
      log.mockRestore();
    }
  });

  it("logs a failed queued or pushed init once, without an unhandled rejection", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      stubFetch(vi.fn().mockRejectedValue(new Error("offline")));
      vi.stubGlobal("window", { RefRef: [["init", initParams]] });
      (await import("./refref")).initRefRef();
      refRef().push(["init", initParams]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(log).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      log.mockRestore();
    }
  });
});
