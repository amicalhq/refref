import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { Effect } from "effect";
import { authConfigFromEnv } from "@refref/auth";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { coredbPlugin, errorServerOptions, errorsPlugin } from "@refref/utils";
import betterAuthPlugin from "../src/plugins/better-auth.js";
import referralIntakeRoutes from "../src/routes/v1/referral-intake.js";
import catalogRoutes from "../src/routes/v1/catalog.js";
import { silentProductionEnv } from "./utils/env.js";
import { fullAccessKeyPermissions, requestId } from "./utils/fixtures.js";

const { verifyApiKey, services } = vi.hoisted(() => ({
  verifyApiKey: vi.fn(),
  services: {
    enrollParticipant: vi.fn(),
    endEnrollment: vi.fn(),
    createReferralCode: vi.fn(),
    createReferralLink: vi.fn(),
    publishAttributionPolicy: vi.fn(),
    createBenefitRule: vi.fn(),
    publishRewardTerms: vi.fn(),
    intakePurchaseAdjustment: vi.fn(),
    identifyHandle: vi.fn(),
    intakeEvent: vi.fn(),
    intakeSubscriptionFact: vi.fn(),
    submitPaidHistory: vi.fn(),
    createCustomUnit: vi.fn(),
    updateCustomUnit: vi.fn(),
    listCustomUnits: vi.fn(),
    listPublicRewards: vi.fn(),
    getPublicReward: vi.fn(),
    fulfillReward: vi.fn(),
    revokeReward: vi.fn(),
    listWebhookEvents: vi.fn(),
    subscribeWebhookEndpoint: vi.fn(),
    listPublicWebhookEndpoints: vi.fn(),
    unsubscribeWebhookEndpoint: vi.fn(),
    upsertParticipant: vi.fn(),
    rekeyParticipant: vi.fn(),
  },
}));

vi.mock("@refref/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/auth")>()),
  getAuth: () => ({ api: { verifyApiKey } }),
}));
// The catalog routes call the mocked service of each
// operation, so one test covers both route files.
const catalogServices = vi.hoisted((): Record<string, string> => ({
  enrollParticipant: "enrollParticipant",
  endEnrollment: "endEnrollment",
  createReferralCode: "createReferralCode",
  createReferralLink: "createReferralLink",
  createBenefitRule: "createBenefitRule",
  publishRewardTerms: "publishRewardTerms",
  createCustomUnit: "createCustomUnit",
  updateCustomUnit: "updateCustomUnit",
  listCustomUnits: "listCustomUnits",
  listRewards: "listPublicRewards",
  getReward: "getPublicReward",
  listWebhookEndpoints: "listPublicWebhookEndpoints",
  subscribeWebhookEndpoint: "subscribeWebhookEndpoint",
  unsubscribeWebhookEndpoint: "unsubscribeWebhookEndpoint",
}));
vi.mock("@refref/referral", async (importOriginal) => {
  const original = await importOriginal<typeof import("@refref/referral")>();
  return {
    environmentMismatch: original.environmentMismatch,
    catalogOperations: original.catalogOperations.filter(
      (operation) => operation.name in catalogServices,
    ),
    runCatalogOperation: (
      operation: { name: string },
      principal: unknown,
      input: unknown,
      deps: { webhookTransport: unknown },
    ): unknown => {
      const name = catalogServices[operation.name] as keyof typeof services;
      return name === "subscribeWebhookEndpoint"
        ? services[name](principal, input, deps.webhookTransport)
        : services[name](principal, input);
    },
    ...services,
  };
});

const routes = [
  ["/enrollments", "enrollParticipant"],
  ["/referral-codes", "createReferralCode"],
  ["/referral-links", "createReferralLink"],
  ["/attribution/policies", "publishAttributionPolicy"],
  ["/benefit-rules", "createBenefitRule"],
  ["/purchase-adjustments", "intakePurchaseAdjustment"],
  ["/identify", "identifyHandle"],
  // The rename of a participant.
  ["/participants/rekey", "rekeyParticipant"],
  ["/track/events", "intakeEvent"],
  ["/subscriptions/facts", "intakeSubscriptionFact"],
  ["/evidence/paid-history", "submitPaidHistory"],
] as const;
const headers = { "x-api-key": "key-a" };
const body = {
  type: "signup",
  projectId: "project-a",
  participant: { kind: "group", externalId: "org-42" },
  sourceEventId: "signup-a",
  occurredAt: "2026-09-01T00:00:00Z",
};

describe("canonical referral intake boundary", () => {
  let app: FastifyInstance;
  let client: ReturnType<typeof postgres>;
  let db: DBType;

  beforeEach(async () => {
    vi.resetAllMocks();
    client = postgres("postgresql://mock:mock@localhost:5432/mock");
    db = drizzle(client, { schema });
    verifyApiKey.mockResolvedValue({
      valid: true,
      key: {
        id: "key-a",
        referenceId: "workspace-a",
        configId: "live",
        enabled: true,
        permissions: fullAccessKeyPermissions,
      },
    });
    for (const service of Object.values(services)) {
      service.mockReturnValue(Effect.succeed({ id: "record-a" }));
    }
    app = Fastify(errorServerOptions);
    await app.register(errorsPlugin);
    await app.register(coredbPlugin, { db });
    await app.register(betterAuthPlugin, {
      config: authConfigFromEnv(silentProductionEnv, {
        db,
        schema,
        logger: { info: () => undefined, error: () => undefined },
      }),
    });
    await app.register(referralIntakeRoutes, { prefix: "/v1" });
    await app.register(catalogRoutes, {
      prefix: "/v1",
      webhookTransport: { allowPrivateTargets: false },
    });
  });

  afterEach(async () => {
    await app.close();
    await client.end();
  });

  it.each(routes)(
    "%s passes only the authenticated principal and provides the request database",
    async (path, serviceName) => {
      const payload = {
        ...body,
        workspaceId: "workspace-attacker",
        kind: "user",
        id: "attacker",
      };
      services[serviceName].mockReturnValue(
        Effect.map(Database, (database) => {
          expect(database).toBe(db);
          return { id: "record-a" };
        }),
      );
      const response = await app.inject({
        method: "POST",
        url: `/v1${path}`,
        headers,
        payload,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ success: true, id: "record-a" });
      expect(services[serviceName]).toHaveBeenCalledExactlyOnceWith(
        {
          workspaceId: "workspace-a",
          kind: "api_key",
          id: "key-a",
          environment: "live",
        },
        payload,
      );
    },
  );

  // The routes of custom rewards: a path value
  // replaces a body or query field of the same name.
  it.each([
    ["GET", "/custom-units?projectId=project-a", "listCustomUnits", {}],
    ["GET", "/rewards?projectId=project-a&limit=5", "listPublicRewards", {}],
    [
      "GET",
      "/rewards/reward-a?projectId=project-a",
      "getPublicReward",
      { rewardId: "reward-a" },
    ],
    ["GET", "/webhook-events?projectId=project-a", "listWebhookEvents", {}],
    // The webhook endpoint subscriptions of automation apps.
    [
      "GET",
      "/webhook-endpoints?projectId=project-a",
      "listPublicWebhookEndpoints",
      {},
    ],
    [
      "DELETE",
      "/webhook-endpoints/endpoint-a?projectId=project-a",
      "unsubscribeWebhookEndpoint",
      { endpointId: "endpoint-a" },
    ],
    [
      "PATCH",
      "/custom-units/storage_mb",
      "updateCustomUnit",
      { key: "storage_mb" },
    ],
    [
      "POST",
      "/rewards/reward-a/fulfillment",
      "fulfillReward",
      { rewardId: "reward-a" },
    ],
    [
      "POST",
      "/rewards/reward-a/revocation",
      "revokeReward",
      { rewardId: "reward-a" },
    ],
    // The participant registration takes its whole body.
    ["PUT", "/participants", "upsertParticipant", {}],
  ] as const)(
    "%s %s calls %s with the authenticated principal",
    async (method, url, serviceName, pathValues) => {
      services[serviceName].mockReturnValue(Effect.succeed({ id: "record-a" }));
      const response = await app.inject({
        method,
        url: `/v1${url}`,
        headers,
        ...(method === "GET" || method === "DELETE"
          ? {}
          : { payload: { projectId: "project-a", rewardId: "body-value" } }),
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ success: true, id: "record-a" });
      const query = Object.fromEntries(
        new URL(url, "http://local").searchParams,
      );
      expect(services[serviceName]).toHaveBeenCalledExactlyOnceWith(
        {
          workspaceId: "workspace-a",
          kind: "api_key",
          id: "key-a",
          environment: "live",
        },
        method === "GET" || method === "DELETE"
          ? { ...query, ...pathValues }
          : { projectId: "project-a", rewardId: "body-value", ...pathValues },
      );
    },
  );

  it("subscribes a webhook endpoint with the configured transport", async () => {
    services.subscribeWebhookEndpoint.mockReturnValue(
      Effect.succeed({ endpoint: { id: "endpoint-a" }, secret: "whsec_a" }),
    );
    const payload = {
      projectId: "project-a",
      url: "https://hooks.example.com/refref",
      eventTypes: ["referral.created"],
    };
    const response = await app.inject({
      method: "POST",
      url: "/v1/webhook-endpoints",
      headers,
      payload,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      endpoint: { id: "endpoint-a" },
      secret: "whsec_a",
    });
    expect(services.subscribeWebhookEndpoint).toHaveBeenCalledExactlyOnceWith(
      {
        workspaceId: "workspace-a",
        kind: "api_key",
        id: "key-a",
        environment: "live",
      },
      payload,
      { allowPrivateTargets: false },
    );
  });

  // A trusted call names a participant and resolves it or creates it; the
  // one registration route is `PUT /participants`. One route accepts every
  // event type. Facts carry no browser evidence, and the backend hosts no
  // capture. The tenant never names a source namespace.
  it.each([
    "/identities/product-users",
    "/identities/customers",
    "/referrers",
    "/participants",
    "/track/signup",
    "/track/purchase",
    "/attribution/contexts",
    "/attribution/contexts/context-a/touches",
    "/evidence/binding",
    "/sources",
  ])("has no route POST %s", async (path) => {
    const response = await app.inject({
      method: "POST",
      url: `/v1${path}`,
      headers,
      payload: body,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    for (const service of Object.values(services)) {
      expect(service).not.toHaveBeenCalled();
    }
  });

  it("passes a Sandbox key's environment to the service", async () => {
    verifyApiKey.mockResolvedValue({
      valid: true,
      key: {
        id: "key-s",
        referenceId: "workspace-a",
        configId: "sandbox",
        permissions: fullAccessKeyPermissions,
      },
    });
    const response = await app.inject({
      method: "POST",
      url: "/v1/track/events",
      headers,
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(services.intakeEvent).toHaveBeenCalledExactlyOnceWith(
      {
        workspaceId: "workspace-a",
        kind: "api_key",
        id: "key-s",
        environment: "sandbox",
      },
      body,
    );
  });

  it.each(routes)("%s rejects requests without an API key", async (path) => {
    const response = await app.inject({
      method: "POST",
      url: `/v1${path}`,
      payload: body,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "AUTH_REQUIRED",
        message: "API key required. Provide X-Api-Key header.",
        requestId,
      },
    });
    for (const service of Object.values(services)) {
      expect(service).not.toHaveBeenCalled();
    }
  });

  // Every error body is { error: { code, message, details?, requestId? } }.
  // An `invalid` failure without details is not a failed service contract.
  it.each([
    ["invalid", "INVALID_REQUEST", 400],
    ["not_found", "NOT_FOUND", 404],
    ["environment_mismatch", "ENVIRONMENT_MISMATCH", 403],
    ["conflict", "CONFLICT", 409],
    ["facts_conflict", "FACTS_CONFLICT", 409],
    ["unknown_event_type", "UNKNOWN_EVENT_TYPE", 422],
  ] as const)(
    "maps %s failures to %s with HTTP %s",
    async (serviceCode, code, status) => {
      const message = `Rejected with ${serviceCode}.`;
      services.intakeEvent.mockReturnValue(
        Effect.fail({ _tag: "ReferralError", code: serviceCode, message }),
      );
      const response = await app.inject({
        method: "POST",
        url: "/v1/track/events",
        headers,
        payload: body,
      });
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ error: { code, message, requestId } });
    },
  );

  it("returns the validation issues of a service contract in details", async () => {
    // The shape that `parse` gives for a removed root key and a bad nested field.
    const details = [
      {
        path: "purchase.paidAmountMinor",
        message: "Amount must fit a non-negative PostgreSQL bigint",
      },
      { path: "", message: 'Unrecognized key: "sourceEventId"' },
    ];
    services.intakeEvent.mockReturnValue(
      Effect.fail({
        _tag: "ReferralError",
        code: "invalid",
        message:
          'purchase.paidAmountMinor: Amount must fit a non-negative PostgreSQL bigint; : Unrecognized key: "sourceEventId"',
        details,
      }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/v1/track/events",
      headers,
      payload: body,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: unknown }>().error).toMatchObject({
      code: "VALIDATION_ERROR",
      details,
      requestId,
    });
  });

  it("refuses a body that is not an object on a route with a path field", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/enrollments/enrollment-a/end",
      headers,
      payload: [],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request body.",
        details: [{ path: "", message: expect.any(String) as unknown }],
        requestId,
      },
    });
    expect(services.endEnrollment).not.toHaveBeenCalled();
  });

  it("returns route-level validation issues in details", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/reward-rules?projectId=project-a",
      headers,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid query.",
        details: [
          { path: "programId", message: expect.any(String) as unknown },
        ],
        requestId,
      },
    });
  });

  it.each(["effect defect", "synchronous exception"])(
    "does not disclose internal details after an %s",
    async (failure) => {
      const error = new Error("private database connection details");
      if (failure === "effect defect") {
        services.intakeEvent.mockReturnValue(Effect.die(error));
      } else {
        services.intakeEvent.mockImplementation(() => {
          throw error;
        });
      }
      const response = await app.inject({
        method: "POST",
        url: "/v1/track/events",
        headers,
        payload: body,
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Internal Server Error",
          requestId,
        },
      });
    },
  );

  it("preserves the service's retry result and exact minor-unit strings", async () => {
    const result = {
      eventId: "event-a",
      participantId: "participant-a",
      paidAmountMinor: "9223372036854775807",
    };
    services.intakeEvent.mockReturnValue(Effect.succeed(result));
    const request = {
      method: "POST",
      url: "/v1/track/events",
      headers,
      payload: body,
    } as const;
    const first = await app.inject(request);
    const retry = await app.inject(request);
    expect(first.statusCode).toBe(200);
    expect(retry.statusCode).toBe(200);
    expect(first.json()).toEqual({ ...result, success: true });
    expect(retry.json()).toEqual(first.json());
    expect(services.intakeEvent).toHaveBeenCalledTimes(2);
  });
  it.each([
    [
      "/v1/enrollments/enrollment-a/end",
      "endEnrollment",
      "enrollmentId",
      "enrollment-a",
    ],
    [
      "/v1/benefit-rules/rule-a/terms",
      "publishRewardTerms",
      "ruleId",
      "rule-a",
    ],
  ] as const)(
    "POST %s binds path identity",
    async (url, serviceName, key, value) => {
      const response = await app.inject({
        method: "POST",
        url,
        headers,
        payload: { projectId: "project-a", [key]: "spoofed" },
      });
      expect(response.statusCode).toBe(200);
      expect(services[serviceName]).toHaveBeenCalledWith(
        {
          workspaceId: "workspace-a",
          kind: "api_key",
          id: "key-a",
          environment: "live",
        },
        { projectId: "project-a", [key]: value },
      );
      expect(
        (
          await app.inject({
            method: "POST",
            url,
            payload: { projectId: "project-a" },
          })
        ).statusCode,
      ).toBe(401);
    },
  );
});
