import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeJwt } from "jose";
import {
  clearIntegrationState,
  paymentInputSchema,
  recordDemoPayment,
  registerAcmeSignup,
  widgetToken,
} from "./refref-server";
import type { User } from "./state";
const browser = vi.hoisted(() => ({ values: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (key: string) =>
      browser.values.has(key) ? { value: browser.values.get(key) } : undefined,
  }),
}));
let calls: Array<{ path: string; body: Record<string, unknown> }>;
const config = {
  projectId: "project",
  programId: "program",
  apiKey: "backend-key",
  clientSecret: "backend-signing-secret",
};
const user = (): User => ({
  id: "user",
  name: "Demo User",
  email: "user@example.test",
  password: "password",
  createdAt: new Date("2026-01-01T00:00:00Z"),
});
beforeEach(() => {
  clearIntegrationState();
  browser.values.clear();
  vi.stubEnv("REFREF_PROJECT_ID", config.projectId);
  vi.stubEnv("REFREF_PROGRAM_ID", config.programId);
  vi.stubEnv("REFREF_API_KEY", config.apiKey);
  vi.stubEnv("REFREF_CLIENT_SECRET", config.clientSecret);
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (
        url: string,
        options: { body?: string; headers: Record<string, string> },
      ) => {
        expect(options.headers["X-Api-Key"]).toBe(config.apiKey);
        const path = new URL(url).pathname.replace("/v1", "");
        const body = JSON.parse(options.body ?? "{}") as Record<
          string,
          unknown
        >;
        calls.push({ path, body });
        const result =
          path === "/enrollments"
            ? { enrollmentId: "enrollment", participantId: "participant" }
            : path === "/track/events"
              ? { eventId: "event", participantId: "participant" }
              : {};
        return { ok: true, json: async () => ({ success: true, ...result }) };
      },
    ),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const signups = () =>
  calls.filter((c) => c.path === "/track/events" && c.body.type === "signup");
describe("ACME trusted backend integration", () => {
  it("serializes concurrent signup delivery with one payload", async () => {
    browser.values.set("refref_handle", "hdl_browser");
    const account = user();
    await Promise.all([
      registerAcmeSignup(account),
      registerAcmeSignup(account),
    ]);
    const submissions = signups();
    expect(submissions).toHaveLength(2);
    expect(submissions[1]?.body).toEqual(submissions[0]?.body);
  });

  // A retry sends the first payload, so it converges. It never reads the
  // browser's current cookie.
  it.each([
    ["signup", "/track/events"],
    ["commencement", "/subscriptions/facts"],
  ] as const)("a %s retry sends the first payload", async (kind, path) => {
    browser.values.set("refref_handle", "hdl_first");
    const account = user();
    if (kind === "commencement") await registerAcmeSignup(account);
    const originalFetch = fetch;
    let acknowledgementLost = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const result = await originalFetch(url, init);
      if (url.endsWith(path) && !acknowledgementLost) {
        acknowledgementLost = true;
        throw new Error("acknowledgement lost");
      }
      return result;
    });
    const send = () =>
      kind === "signup"
        ? registerAcmeSignup(account)
        : recordDemoPayment(account, {
            planId: "basic",
            requestId: "00000000-0000-4000-8000-000000000011",
          });
    await expect(send()).rejects.toThrow("acknowledgement lost");
    browser.values.set("refref_handle", "hdl_later");
    await send();
    const submissions = calls.filter((c) => c.path === path);
    expect(submissions).toHaveLength(2);
    expect(submissions[1]?.body).toEqual(submissions[0]?.body);
  });

  it("names the user as an individual participant and actor, and enrolls it by kind and external ID before Widget use", async () => {
    const account = user();
    await expect(widgetToken(account)).rejects.toThrow(
      "has not completed RefRef registration",
    );
    await registerAcmeSignup(account);
    const participant = { kind: "individual", externalId: "user" };
    // No identity registration call: enrollment resolves or creates the participant.
    expect(calls.map((c) => c.path)).toEqual([
      "/enrollments",
      "/referral-codes",
      "/track/events",
    ]);
    expect(calls.find((c) => c.path === "/enrollments")?.body).toEqual({
      projectId: config.projectId,
      participant,
      programId: config.programId,
    });
    expect(calls.find((c) => c.path === "/referral-codes")?.body).toEqual({
      projectId: config.projectId,
      participant,
      programId: config.programId,
    });
    const signup = calls.find((c) => c.body.type === "signup")?.body;
    expect(signup).toMatchObject({
      participant,
      actor: participant,
      sourceEventId: "signup:user",
    });
    const before = calls.length;
    const token = await widgetToken(account);
    const claims = decodeJwt(token.token);
    // The token names the Program, which gives the Project.
    expect(claims).toMatchObject({
      sub: "user",
      participantKind: "individual",
      programId: config.programId,
      aud: "refref-widget",
      scope: "widget:read",
    });
    expect(claims).not.toHaveProperty("actorExternalUserId");
    expect(claims).not.toHaveProperty("projectId");
    expect(claims).not.toHaveProperty("iss");
    expect(calls).toHaveLength(before);
  });
  // Account creation is the identity moment.
  it("identifies the browser's handle with the signup, and sends no browser data without one", async () => {
    browser.values.set("refref_handle", "hdl_browser");
    await registerAcmeSignup(user());
    expect(signups()[0]?.body).toMatchObject({
      identify: { handle: "hdl_browser" },
    });
    clearIntegrationState();
    browser.values.clear();
    calls = [];
    await registerAcmeSignup(user());
    expect(signups()[0]?.body).not.toHaveProperty("identify");
    expect(signups()[0]?.body).not.toHaveProperty("attributionEvidence");
  });
  it("uses server amounts, stable invoice retry and inherited subscription renewal without browser data", async () => {
    browser.values.set("refref_handle", "hdl_browser");
    const account = user();
    await registerAcmeSignup(account);
    const first = {
      planId: "basic" as const,
      requestId: "00000000-0000-4000-8000-000000000001",
    };
    await Promise.all([
      recordDemoPayment(account, first),
      recordDemoPayment(account, first),
    ]);
    const submissions = calls.filter(
      (c) => c.path === "/track/events" && c.body.type === "purchase",
    );
    expect(submissions).toHaveLength(2);
    expect(submissions[0]?.body).toEqual(submissions[1]?.body);
    expect(submissions[0]?.body).toMatchObject({
      participant: { kind: "individual", externalId: "user" },
      actor: { kind: "individual", externalId: "user" },
    });
    // Only the signup identifies the browser; later facts carry no browser data.
    expect(submissions[0]?.body).not.toHaveProperty("identify");
    expect(
      calls.find((c) => c.path === "/subscriptions/facts")?.body,
    ).not.toHaveProperty("attributionEvidence");
    expect(submissions[0]?.body.purchase).toMatchObject({
      paidAmountMinor: "999",
      currency: "USD",
      externalSubscriptionId: "acme-sub:user:basic",
    });
    expect(calls.filter((c) => c.path === "/subscriptions/facts")).toHaveLength(
      1,
    );
    browser.values.clear();
    await recordDemoPayment(account, {
      ...first,
      requestId: "00000000-0000-4000-8000-000000000002",
    });
    expect(calls.filter((c) => c.path === "/subscriptions/facts")).toHaveLength(
      1,
    );
    // One participant proof per payment, from signup, with no rule lookup.
    const histories = calls.filter((c) => c.path === "/evidence/paid-history");
    expect(calls.some((c) => c.path.startsWith("/reward-rules"))).toBe(false);
    expect(new Set(histories.map((c) => c.body.sourceEvidenceId)).size).toBe(2);
    const latest = histories.at(-1)?.body;
    expect(latest).not.toHaveProperty("ruleId");
    expect(latest?.participant).toEqual({
      kind: "individual",
      externalId: "user",
    });
    expect(latest?.coverage).toMatchObject({
      from: account.createdAt.toISOString(),
      complete: true,
      purchaseKeys: expect.arrayContaining([
        expect.objectContaining({
          externalResourceId:
            "acme-invoice:00000000-0000-4000-8000-000000000001",
        }),
        expect.objectContaining({
          externalResourceId:
            "acme-invoice:00000000-0000-4000-8000-000000000002",
        }),
      ]) as unknown,
    });
    expect(
      paymentInputSchema.safeParse({ ...first, paidAmountMinor: "1" }).success,
    ).toBe(false);
  });
  // A code outside the /v1 enum is not named; the status still identifies it.
  it.each([
    ["ENVIRONMENT_MISMATCH", "(403 ENVIRONMENT_MISMATCH)"],
    ["environment_mismatch", "(403)"],
  ])("reports a refusal with the code %s as %s", async (code, text) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: { code, message: "Refused.", requestId: "req_acme" },
        }),
      })),
    );
    await expect(registerAcmeSignup(user())).rejects.toThrow(
      `RefRef operation /enrollments failed ${text}.`,
    );
  });
});
