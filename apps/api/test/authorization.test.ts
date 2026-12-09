import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { SignJWT } from "jose";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { DBType } from "@refref/coredb";
import { widgetInitResponseSchema } from "@refref/api-contracts/v1";
import { ReferralError } from "@refref/referral";
import { buildApp } from "../src/app.js";
import { silentProductionEnv } from "./utils/env.js";
import {
  fullAccessKeyPermissions,
  makeDb,
  requestId,
  widgetInit,
  widgetParticipant,
  widgetToken,
} from "./utils/fixtures.js";
import type { FastifyInstance } from "fastify";

const { verifyApiKey, initializeWidget } = vi.hoisted(() => ({
  verifyApiKey: vi.fn(),
  initializeWidget: vi.fn(),
}));

vi.mock("@refref/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/auth")>()),
  getAuth: () => ({ api: { verifyApiKey } }),
}));
// The @refref/referral suite tests the Widget init service on PostgreSQL.
vi.mock("@refref/referral", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/referral")>()),
  initializeWidget,
}));

function apiKeyResult(
  workspaceId = "workspace-a",
  configId = "live",
  permissions: Record<string, string[]> | null = fullAccessKeyPermissions,
) {
  return {
    valid: true,
    key: {
      id: "key-a",
      referenceId: workspaceId,
      configId,
      enabled: true,
      permissions,
    },
  };
}
/** The reward rules of a Program: a read that `projectAccess` guards. */
const rulesOf = (programId: string) =>
  `/v1/reward-rules?projectId=${programId.replace("program", "project")}&programId=${programId}`;

describe("API tenant authorization", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    db = makeDb();
    verifyApiKey.mockResolvedValue(apiKeyResult());
    initializeWidget.mockReturnValue(Effect.succeed(widgetInit.enrolled));
    app = await buildApp({
      env: silentProductionEnv,
      db: db as unknown as DBType,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const headers = { "x-api-key": "key-a" };
  const trackBody = (
    projectId = "project-a",
    programId: string | undefined = "program-a",
  ) => ({
    timestamp: "2026-09-08T00:00:00Z",
    projectId,
    programId,
    payload: {
      userId: "same-user-id",
      refCode: "abc1234",
      orderId: "order-a",
      orderAmount: 10,
    },
  });

  function expectNoWrites() {
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  }

  it("accepts the installed Better Auth valid/key verification result", async () => {
    const response = await app.inject({
      method: "GET",
      url: rulesOf("program-a"),
      headers,
    });
    expect(response.statusCode).toBe(200);
  });

  it("rejects failed key verification even if a key object is returned", async () => {
    verifyApiKey.mockResolvedValue({ ...apiKeyResult(), valid: false });
    const response = await app.inject({
      method: "POST",
      url: "/v1/track/events",
      headers,
      payload: trackBody(),
    });
    expect(response.statusCode).toBe(401);
    expectNoWrites();
  });

  it("uses the verified key's Workspace, not a fixed tenant", async () => {
    verifyApiKey.mockResolvedValue(apiKeyResult("workspace-b"));
    const allowed = await app.inject({
      method: "GET",
      url: rulesOf("program-b"),
      headers,
    });
    expect(allowed.statusCode).toBe(200);
    const denied = await app.inject({
      method: "GET",
      url: rulesOf("program-a"),
      headers,
    });
    expect(denied.statusCode).toBe(404);
  });

  // Scoped keys: a key without permissions is refused, a key reaches only
  // its Projects, and each route needs its permission.
  it("refuses a key without permissions", async () => {
    verifyApiKey.mockResolvedValue(apiKeyResult("workspace-a", "live", null));
    const response = await app.inject({
      method: "GET",
      url: rulesOf("program-a"),
      headers,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message:
          "This API key has no permissions. Create a new key in the Console.",
      },
    });
  });

  it("answers a Project outside the key's Projects as not found", async () => {
    verifyApiKey.mockResolvedValue(
      apiKeyResult("workspace-a", "live", {
        ...fullAccessKeyPermissions,
        projects: ["project-a2"],
      }),
    );
    const outside = await app.inject({
      method: "GET",
      url: rulesOf("program-a"),
      headers,
    });
    expect(outside.statusCode).toBe(404);
    const inside = await app.inject({
      method: "GET",
      url: rulesOf("program-a2"),
      headers,
    });
    expect(inside.statusCode).toBe(200);
  });

  it.each<["GET" | "POST", string, Record<string, string[]>]>([
    ["GET", rulesOf("program-a"), { programs: ["write"] }],
    ["POST", "/v1/track/events", { participants: ["read"] }],
    ["GET", "/v1/participants?projectId=project-a", { programs: ["read"] }],
    ["POST", "/v1/programs", { programs: ["read"] }],
    // A participant comes with its referrals and Events.
    [
      "GET",
      "/v1/participants/participant-a?projectId=project-a",
      { participants: ["read"] },
    ],
  ])(
    "refuses %s %s without its permission",
    async (method, url, permissions) => {
      verifyApiKey.mockResolvedValue(
        apiKeyResult("workspace-a", "live", {
          ...permissions,
          projects: ["*"],
        }),
      );
      const response = await app.inject({
        method,
        url,
        headers,
        ...(method === "POST" && { payload: trackBody() }),
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
      expectNoWrites();
    },
  );

  it.each([
    ["project-b", "program-b"],
    ["project-a", "program-a2"],
    ["project-a", "program-b"],
  ])(
    "rejects reward rules outside Project/Workspace scope",
    async (projectId, programId) => {
      const response = await app.inject({
        method: "GET",
        url: `/v1/reward-rules?projectId=${projectId}&programId=${programId}`,
        headers,
      });
      expect(response.statusCode).toBe(404);
      expect(db.query.benefitRule.findMany).not.toHaveBeenCalled();
    },
  );
  describe("API key environments", () => {
    const mismatch = (message: string) => ({
      error: { code: "ENVIRONMENT_MISMATCH", message, requestId },
    });
    const liveOnSandbox = mismatch(
      "A Live API key cannot access a Sandbox Project. Use a Sandbox API key.",
    );
    const sandboxOnLive = mismatch(
      "A Sandbox API key cannot access a Live Project. Use a Live API key.",
    );

    it.each([
      ["live", "program-a-sandbox", 403, liveOnSandbox],
      ["sandbox", "program-a", 403, sandboxOnLive],
      ["sandbox", "program-b-sandbox", 404, undefined],
      ["sandbox", "program-a-sandbox", 200, undefined],
      ["live", "program-a", 200, undefined],
    ] as const)(
      "answers a %s key reading %s with %s",
      async (configId, programId, status, body) => {
        verifyApiKey.mockResolvedValue(apiKeyResult("workspace-a", configId));
        const response = await app.inject({
          method: "GET",
          url: rulesOf(programId),
          headers,
        });
        expect(response.statusCode).toBe(status);
        if (body) expect(response.json()).toEqual(body);
      },
    );

    it("refuses a Sandbox key on a Live Project's reward rules", async () => {
      verifyApiKey.mockResolvedValue(apiKeyResult("workspace-a", "sandbox"));
      const response = await app.inject({
        method: "GET",
        url: "/v1/reward-rules?projectId=project-a&programId=program-a",
        headers,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual(sandboxOnLive);
      expect(db.query.benefitRule.findMany).not.toHaveBeenCalled();
    });

    it("rejects a verified key without a Sandbox or Live environment", async () => {
      verifyApiKey.mockResolvedValue(apiKeyResult("workspace-a", "default"));
      const response = await app.inject({
        method: "GET",
        url: rulesOf("program-a"),
        headers,
      });
      expect(response.statusCode).toBe(401);
    });
  });

  it("lists stable benefit rules for an owned Program", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/reward-rules?projectId=project-a&programId=program-a",
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(
      response.json<{ rules: { ruleId: string }[] }>().rules[0]?.ruleId,
    ).toBe("rule-a");
  });

  const widgetPrincipal = (workspaceId: string) => ({
    workspaceId,
    kind: "system",
    id: "widget",
  });
  // Init has no body: the token names the Program and its Project.
  const initWidget = async (token: string, payload?: Record<string, unknown>) =>
    app.inject({
      method: "POST",
      url: "/v1/widget/init",
      headers: { authorization: `Bearer ${token}` },
      ...(payload && { payload }),
    });

  it("limits each API key and the Project of each Widget token", async () => {
    const limited = await buildApp({
      env: silentProductionEnv,
      db: db as unknown as DBType,
      requestLimits: {
        apiKey: { max: 0, windowMs: 60_000 },
        widgetParticipant: { max: 0, windowMs: 60_000 },
        widgetProject: { max: 100, windowMs: 60_000 },
        clientIp: { max: 0, windowMs: 60_000 },
      },
    });
    try {
      const keyed = await limited.inject({
        method: "GET",
        url: rulesOf("program-a"),
        headers,
      });
      const widget = await limited.inject({
        method: "POST",
        url: "/v1/widget/init",
        headers: {
          authorization: `Bearer ${await widgetToken("program-a")}`,
        },
      });
      for (const response of [keyed, widget]) {
        expect(response.statusCode).toBe(429);
        expect(response.json()).toMatchObject({
          error: { code: "RATE_LIMIT_EXCEEDED", requestId: requestId },
        });
        expect(response.headers["retry-after"]).toBe("60");
      }
      // The first parameter of each count is its bucket key.
      const keys = db.execute.mock.calls.map(
        ([query]) => new PgDialect().sqlToQuery(query as SQL).params[0],
      );
      expect(keys).toEqual([
        "v1:key:key-a",
        "v1:widget:project-a:individual:user-a",
      ]);
    } finally {
      await limited.close();
    }
  });

  it("caps all the Widget requests of a Project, whatever participant they name", async () => {
    const limited = await buildApp({
      env: silentProductionEnv,
      db: db as unknown as DBType,
      requestLimits: {
        apiKey: { max: 100, windowMs: 60_000 },
        widgetParticipant: { max: 100, windowMs: 60_000 },
        widgetProject: { max: 0, windowMs: 60_000 },
        clientIp: { max: 100, windowMs: 60_000 },
      },
    });
    try {
      const response = await limited.inject({
        method: "POST",
        url: "/v1/widget/init",
        headers: {
          authorization: `Bearer ${await widgetToken("program-a", {
            participant: { kind: "individual", externalId: "rotated-id" },
          })}`,
        },
      });
      expect(response.statusCode).toBe(429);
      const keys = db.execute.mock.calls.map(
        ([query]) => new PgDialect().sqlToQuery(query as SQL).params[0],
      );
      expect(keys).toEqual([
        "v1:widget:project-a:individual:rotated-id",
        "v1:widget-project:project-a",
      ]);
    } finally {
      await limited.close();
    }
  });

  it("accepts a Widget JWT of its Program, and takes the Project from the Program", async () => {
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(200);
    // The share URL comes from the parsed REFERRAL_HOST_URL.
    expect(
      response.json<{ referralLinks: { url: string }[] }>().referralLinks[0]
        ?.url,
    ).toBe("https://refer.example.test/abc1234");
    const body = widgetInitResponseSchema.parse(response.json());
    expect(body).toMatchObject({
      status: "enrolled",
      projectId: "project-a",
      participantId: "participant-a",
      enrollmentId: "enrollment-a",
      programId: "program-a",
      widgetConfig: { title: "Refer a friend" },
      // The Project's brand.
      brand: { name: "Acme", color: "#0e7490" },
    });
    if (body.status === "enrolled")
      expect(body.widgetConfig.referralLink).toBe(body.referralLinks[0]?.url);
    // The token names the participant; the service resolves or creates it.
    expect(initializeWidget).toHaveBeenCalledExactlyOnceWith(
      widgetPrincipal("workspace-a"),
      {
        projectId: "project-a",
        programId: "program-a",
        participant: widgetParticipant,
      },
    );
    expectNoWrites();
  });

  it("passes a group participant of the token", async () => {
    const participant = { kind: "group", externalId: "org-42" } as const;
    const response = await initWidget(
      await widgetToken("program-a", { participant }),
    );
    expect(response.statusCode).toBe(200);
    expect(initializeWidget).toHaveBeenCalledExactlyOnceWith(
      widgetPrincipal("workspace-a"),
      { projectId: "project-a", programId: "program-a", participant },
    );
  });

  it("ignores a Project and a Program in the body: only the token names them", async () => {
    const response = await initWidget(await widgetToken("program-a"), {
      projectId: "project-b",
      programId: "program-b",
    });
    expect(response.statusCode).toBe(200);
    expect(initializeWidget).toHaveBeenCalledExactlyOnceWith(
      widgetPrincipal("workspace-a"),
      {
        projectId: "project-a",
        programId: "program-a",
        participant: widgetParticipant,
      },
    );
  });

  it("passes the contact email of the token, and refuses an invalid one before the service", async () => {
    const response = await initWidget(
      await widgetToken("program-a", { email: "ana@example.test" }),
    );
    expect(response.statusCode).toBe(200);
    expect(initializeWidget).toHaveBeenCalledExactlyOnceWith(
      widgetPrincipal("workspace-a"),
      {
        projectId: "project-a",
        programId: "program-a",
        participant: widgetParticipant,
        email: "ana@example.test",
      },
    );
    initializeWidget.mockClear();
    const invalid = await initWidget(
      await widgetToken("program-a", { email: "not-an-email" }),
    );
    expect(invalid.statusCode).toBe(401);
    expect(initializeWidget).not.toHaveBeenCalled();
  });

  it("uses the Workspace of the Project of the token's Program, not a fixed tenant", async () => {
    const response = await initWidget(
      await widgetToken("program-b", { secret: "secret-b" }),
    );
    expect(response.statusCode).toBe(200);
    expect(initializeWidget).toHaveBeenCalledExactlyOnceWith(
      widgetPrincipal("workspace-b"),
      {
        projectId: "project-b",
        programId: "program-b",
        participant: widgetParticipant,
      },
    );
  });

  it("returns complete Widget defaults when Program presentation is not configured", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.succeed({ ...widgetInit.enrolled, widgetConfig: undefined }),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(200);
    const body = widgetInitResponseSchema.parse(response.json());
    expect(body.status).toBe("enrolled");
    if (body.status === "enrolled") {
      expect(body.widgetConfig.referralLink).toContain("abc1234");
      // Not set: the Widget writes it from the offer.
      expect(body.widgetConfig.launcher.text).toBe("");
    }
  });

  it("rejects a JWT naming another Project's Program but signed with the first Project's secret", async () => {
    const response = await initWidget(await widgetToken("program-b"));
    expect(response.statusCode).toBe(401);
    expect(initializeWidget).not.toHaveBeenCalled();
    expectNoWrites();
  });

  // The JWT plugin reads the secret of the Project of the token's Program.
  it.each(["program-a2", "program-unknown"])(
    "answers AUTH_REQUIRED before the service for %s: a Project without a secret, or no Program",
    async (programId) => {
      const response = await initWidget(await widgetToken(programId));
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: "AUTH_REQUIRED",
          message: "Invalid program or project not configured",
          requestId,
        },
      });
      expect(initializeWidget).not.toHaveBeenCalled();
    },
  );

  it("returns not_enrolled with the Project and participant IDs and no links", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.succeed(widgetInit.notEnrolled),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.json()).toEqual({
      status: "not_enrolled",
      projectId: "project-a",
      participantId: "participant-a",
      referralLinks: [],
      history: null,
    });
    expect(widgetInitResponseSchema.parse(response.json()).status).toBe(
      "not_enrolled",
    );
  });

  it("answers the refusal of a loyalty Program with 400", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.fail(
        new ReferralError({
          code: "invalid",
          message: "The Widget shows only a referral Program.",
        }),
      ),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "The Widget shows only a referral Program.",
        requestId,
      },
    });
  });

  it("returns no links for an enrolled participant without a code", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.succeed({ ...widgetInit.enrolled, refCode: null }),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(200);
    expect(widgetInitResponseSchema.parse(response.json())).toMatchObject({
      status: "enrolled",
      widgetConfig: { referralLink: "" },
      referralLinks: [],
    });
  });

  it("shares the code, with no link, for a Program without a landing page", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.succeed({ ...widgetInit.enrolled, sharesLink: false }),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(200);
    expect(widgetInitResponseSchema.parse(response.json())).toMatchObject({
      status: "enrolled",
      widgetConfig: { referralLink: "", referralCode: "abc1234" },
      referralLinks: [{ refCodeId: "code-a", refCode: "abc1234", url: null }],
    });
  });

  it("answers a Program conflict of the service with 409", async () => {
    initializeWidget.mockReturnValueOnce(
      Effect.fail(
        new ReferralError({
          code: "conflict",
          message: "Participant is enrolled in another Program.",
        }),
      ),
    );
    const response = await initWidget(await widgetToken("program-a"));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: "CONFLICT",
        message: "Participant is enrolled in another Program.",
        requestId,
      },
    });
  });

  /** A Widget JWT of Program A with these claims in place of the defaults. */
  const signedWith = async (
    claims: Record<string, unknown>,
    header = { alg: "HS256", typ: "refref-widget+jwt" },
    lifetime = 300,
  ) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      programId: "program-a",
      aud: "refref-widget",
      scope: "widget:read",
      participantKind: "individual",
      sub: "user-a",
      ...claims,
    })
      .setProtectedHeader(header)
      .setIssuedAt(now)
      .setExpirationTime(now + lifetime)
      .sign(new TextEncoder().encode("secret-a"));
  };

  it.each([
    ["refref-binding+jwt", "refref-widget", "widget:read", 300],
    ["refref-widget+jwt", "refref-binding", "widget:read", 300],
    ["refref-widget+jwt", "refref-widget", "binding:write", 300],
    ["refref-widget+jwt", "refref-widget", "widget:read widget:read", 300],
    ["refref-widget+jwt", "refref-widget", "widget:read", 3 * 60 * 60 + 1],
  ])(
    "rejects purpose or lifetime confusion: %s %s %s %s",
    async (typ, aud, scope, lifetime) => {
      const response = await initWidget(
        await signedWith({ aud, scope }, { alg: "HS256", typ }, lifetime),
      );
      expect(response.statusCode).toBe(401);
      expect(initializeWidget).not.toHaveBeenCalled();
      expectNoWrites();
    },
  );

  it("accepts a token of 3 hours that was issued 2 hours ago", async () => {
    const iat = Math.floor(Date.now() / 1000) - 2 * 60 * 60;
    const token = await new SignJWT({
      programId: "program-a",
      aud: "refref-widget",
      scope: "widget:read",
      participantKind: "individual",
      sub: "user-a",
    })
      .setProtectedHeader({ alg: "HS256", typ: "refref-widget+jwt" })
      .setIssuedAt(iat)
      .setExpirationTime(iat + 3 * 60 * 60)
      .sign(new TextEncoder().encode("secret-a"));
    const response = await initWidget(token);
    expect(response.statusCode).toBe(200);
    expect(initializeWidget).toHaveBeenCalledOnce();
  });

  // The token names the participant by its kind and external ID only, and
  // names the Program, not the Project.
  it.each([
    ["no participant kind", { participantKind: undefined }],
    ["a retired kind", { participantKind: "account" }],
    ["a blank external ID", { sub: " " }],
    ["no external ID", { sub: undefined }],
    ["no Program", { programId: undefined }],
    [
      "a Project instead of a Program",
      { programId: undefined, projectId: "project-a" },
    ],
  ])("rejects a token with %s", async (_name, claims) => {
    const response = await initWidget(await signedWith(claims));
    expect(response.statusCode).toBe(401);
    expect(initializeWidget).not.toHaveBeenCalled();
    expectNoWrites();
  });
});
