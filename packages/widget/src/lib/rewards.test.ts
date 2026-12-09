import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { RefRef: [] });
});
afterEach(() => vi.unstubAllGlobals());

const ok = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});
const reward = {
  id: "reward",
  date: "2026-10-01T00:00:00.000Z",
  role: "referrer",
  referralId: "referral",
  benefitKind: "cash",
  money: {
    amountMinor: "5000",
    netAmountMinor: "5000",
    currency: "USD",
    currencyExponent: 2,
  },
  discount: null,
  custom: null,
  status: "pending",
};
const summary = {
  referralCount: 1,
  rewardCount: 1,
  earned: [{ currency: "USD", currencyExponent: 2, netAmountMinor: "5000" }],
  latestRewardAt: "2026-10-02T00:00:00.000Z",
};

/** A store after the init of an enrolled participant. */
async function loaded() {
  const { widgetStore } = await import("./store");
  const rewards = await import("./rewards");
  widgetStore.setState({
    token: "token",
    projectId: "project",
    status: "enrolled",
    participantId: "participant",
    apiUrl: "https://api.test",
  });
  return { widgetStore, ...rewards };
}

describe("hasNewReward", () => {
  it("shows the dot only for a Reward newer than the one seen", async () => {
    const { hasNewReward } = await import("./rewards");
    const latestRewardAt = "2026-10-02T00:00:00.000Z";
    expect(hasNewReward({ latestRewardAt: null, seenRewardAt: null })).toBe(
      false,
    );
    expect(hasNewReward({ latestRewardAt, seenRewardAt: null })).toBe(true);
    expect(hasNewReward({ latestRewardAt, seenRewardAt: latestRewardAt })).toBe(
      false,
    );
    expect(
      hasNewReward({
        latestRewardAt,
        seenRewardAt: "2026-10-01T00:00:00.000Z",
      }),
    ).toBe(true);
  });
});

describe("the seen marker", () => {
  it("keeps the newest seen Reward of each participant in localStorage", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    const { widgetStore, markRewardsSeen, readSeenRewardAt } = await loaded();
    widgetStore.setState({ latestRewardAt: summary.latestRewardAt });
    markRewardsSeen();
    expect(storage.get("refref:rewards-seen:project:participant")).toBe(
      summary.latestRewardAt,
    );
    expect(widgetStore.getState().seenRewardAt).toBe(summary.latestRewardAt);
    expect(readSeenRewardAt("project", "participant", null)).toBe(
      summary.latestRewardAt,
    );
  });

  it("shows no dot on a page without storage", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    const { readSeenRewardAt } = await import("./rewards");
    expect(
      readSeenRewardAt("project", "participant", summary.latestRewardAt),
    ).toBe(summary.latestRewardAt);
  });
});

describe("loadActivity", () => {
  it("loads the first page of both lists with the token of init", async () => {
    const fetcher = vi.fn(async (url: string) =>
      url.includes("/referrals")
        ? ok({
            items: [
              {
                id: "referral",
                date: "2026-10-01T00:00:00.000Z",
                label: "Maya R.",
                status: "rewarded",
                rewardCount: 1,
              },
            ],
            nextCursor: "next",
          })
        : ok({ summary, items: [reward], nextCursor: null }),
    );
    vi.stubGlobal("fetch", fetcher);
    const { widgetStore, loadActivity } = await loaded();
    await loadActivity();
    expect(fetcher).toHaveBeenCalledWith("https://api.test/v1/widget/rewards", {
      headers: { Authorization: "Bearer token" },
    });
    expect(widgetStore.getState()).toMatchObject({
      latestRewardAt: summary.latestRewardAt,
      activity: {
        state: "ready",
        summary,
        referralsCursor: "next",
        rewardsCursor: null,
        rewards: [reward],
      },
    });
  });

  it("says the session ended when the API refuses the token for good", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
    );
    const { widgetStore, loadActivity } = await loaded();
    await loadActivity();
    expect(widgetStore.getState().activity.state).toBe("ended");
    log.mockRestore();
  });

  it("offers a retry after another failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    );
    const { widgetStore, loadActivity } = await loaded();
    await loadActivity();
    expect(widgetStore.getState().activity.state).toBe("error");
    log.mockRestore();
  });
});
