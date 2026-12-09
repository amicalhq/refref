import { drizzle } from "drizzle-orm/postgres-js";
import { schema, type DBType } from "@refref/coredb";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../../packages/coredb/test/tenant-world.js";
import type { FastifyInstance } from "fastify";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { appsV1Prefix } from "@refref/api-contracts/apps/v1";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";
import { requestId } from "./console-route-table.js";

const { startReferralWorker, stopReferralWorker } = vi.hoisted(() => {
  const stop = vi.fn(async () => {});
  return { stopReferralWorker: stop, startReferralWorker: vi.fn(() => stop) };
});
vi.mock("../src/referral-worker.js", () => ({ startReferralWorker }));

const appOrigin = "http://app.test";
const foreignOrigin = "https://foreign.example.test";
const testEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  DATABASE_URL: "postgres://core-unit@127.0.0.1:9/unused",
  CORE_URL: "http://core.test",
  APP_URL: appOrigin,
  AUTH_APP_URL: "http://auth.test",
};
let app: FastifyInstance;
/** A Console route: every one names its Workspace. */
const probeUrl = `${appsV1Prefix}/workspaces/workspace-a/probe`;
let db: DBType;
let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;

// The referral worker is mocked so these tests only exercise the HTTP and
// auth boundaries.
beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "app"), { schema });
  app = await buildApp({
    db,
    env: parseEnv(testEnv),
    consoleRoutes: async (scope) => {
      scope.get("/workspaces/:workspaceId/probe", async () => ({ ok: true }));
      scope.post("/workspaces/:workspaceId/probe", async () => ({ ok: true }));
    },
  });
});
afterAll(async () => {
  await app.close();
  await cluster?.close();
});

describe("CORS", () => {
  it("gives a trusted origin credentialed CORS headers", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/ok",
      headers: { origin: appOrigin },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      "access-control-allow-origin": appOrigin,
      "access-control-allow-credentials": "true",
      vary: "Origin",
    });
  });

  it("answers a trusted preflight with the allowed methods and headers", async () => {
    const response = await app.inject({
      method: "OPTIONS",
      url: probeUrl,
      headers: {
        origin: appOrigin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers).toMatchObject({
      "access-control-allow-origin": appOrigin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "Content-Type",
      "access-control-max-age": "7200",
    });
  });

  it("gives another origin no CORS headers", async () => {
    for (const request of [
      { method: "GET", url: "/api/auth/ok" },
      {
        method: "OPTIONS",
        url: probeUrl,
        headers: { "access-control-request-method": "POST" },
      },
    ] as const) {
      const response = await app.inject({
        ...request,
        headers: { ...request.headers, origin: foreignOrigin },
      });
      expect(
        Object.keys(response.headers).filter((name) =>
          name.startsWith("access-control-"),
        ),
      ).toEqual([]);
    }
  });
});

describe("Better Auth at /api/auth/*", () => {
  it("sends Better Auth responses, not the error envelope", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/ok",
    });
    expect(response.json()).toEqual({ ok: true });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("refuses a sign-in from an origin outside the trusted list", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin: foreignOrigin, "content-type": "application/json" },
      payload: { email: "someone@example.test", password: "a-password" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "INVALID_ORIGIN" });
    expect(response.json()).not.toHaveProperty("error");
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("client IP (TRUST_PROXY)", () => {
  it.each([
    { trustProxy: undefined, ip: "169.254.1.1" },
    { trustProxy: "true", ip: "198.51.100.9" },
  ])(
    "TRUST_PROXY=$trustProxy: the client IP is $ip",
    async ({ trustProxy, ip }) => {
      const instance = await buildApp({
        db,
        env: parseEnv({ ...testEnv, TRUST_PROXY: trustProxy }),
      });
      instance.get("/ip-probe", async (request) => ({ ip: request.ip }));
      const response = await instance.inject({
        method: "GET",
        url: "/ip-probe",
        remoteAddress: "169.254.1.1",
        headers: { "x-forwarded-for": "198.51.100.9" },
      });
      expect(response.json()).toEqual({ ip });
      await instance.close();
    },
  );
});

describe("/apps/v1 scope", () => {
  it("refuses a non-GET request without a trusted Origin", async () => {
    for (const headers of [{ origin: foreignOrigin }, {}]) {
      const response = await app.inject({
        method: "POST",
        url: probeUrl,
        headers: { ...headers, "content-type": "application/json" },
        payload: {},
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        error: { code: "FORBIDDEN", message: "Origin not allowed.", requestId },
      });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
  });

  it("answers 401 without a session, also with an X-Api-Key", async () => {
    for (const request of [
      { method: "GET", headers: {} },
      { method: "GET", headers: { "x-api-key": "refref_live_key" } },
      {
        method: "POST",
        headers: { origin: appOrigin, "x-api-key": "refref_live_key" },
      },
    ] as const) {
      const response = await app.inject({
        ...request,
        url: probeUrl,
      });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: {
          code: "AUTH_REQUIRED",
          message: "Sign in to continue.",
          requestId,
        },
      });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
  });

  it("answers an unknown path with its own 404, before the Console guard", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${appsV1Prefix}/unknown`,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Route not found.", requestId },
    });
    // The guard sets no-store, and it did not run.
    expect(response.headers["cache-control"]).toBeUndefined();
  });

  it("serves no Console route under the old /console prefix", async () => {
    const response = await app.inject({ method: "GET", url: "/console/probe" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });
});

describe("referral worker", () => {
  beforeEach(() => {
    startReferralWorker.mockClear();
    stopReferralWorker.mockClear();
  });

  it.each([
    { flag: undefined, runs: true },
    { flag: "true", runs: true },
    { flag: "false", runs: false },
  ])(
    "REFERRAL_WORKER_ENABLED=$flag: runs the worker: $runs",
    async ({ flag, runs }) => {
      const instance = await buildApp({
        db,
        env: parseEnv({ ...testEnv, REFERRAL_WORKER_ENABLED: flag }),
      });
      expect(startReferralWorker).not.toHaveBeenCalled();
      await instance.ready();
      expect(startReferralWorker).toHaveBeenCalledTimes(runs ? 1 : 0);
      await instance.close();
      expect(stopReferralWorker).toHaveBeenCalledTimes(runs ? 1 : 0);
    },
  );

  it("closing core waits for the running pass", async () => {
    let finishPass!: () => void;
    stopReferralWorker.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          finishPass = done;
        }),
    );
    const instance = await buildApp({ db, env: parseEnv(testEnv) });
    await instance.ready();
    let closed = false;
    const closing = instance.close().then(() => {
      closed = true;
    });
    await vi.waitFor(() => {
      expect(stopReferralWorker).toHaveBeenCalledTimes(1);
    });
    // Without the wait, the close ends in this time.
    await new Promise((wait) => setTimeout(wait, 50));
    expect(closed).toBe(false);
    finishPass();
    await closing;
  });
});

describe("cause log", () => {
  const apiKey = `refref_live_${"a1B2c3D4e5F6g7H8".repeat(3)}`;
  const loggedCause = async (logLevel: string) => {
    const lines: string[] = [];
    const instance = await buildApp({
      db,
      env: parseEnv({
        ...testEnv,
        LOG_LEVEL: logLevel,
        REFERRAL_WORKER_ENABLED: "false",
      }),
      logStream: { write: (line) => void lines.push(line) },
    });
    instance.log.error(
      {
        cause: new RangeError(
          `The endpoint answered 401: it refused ${apiKey} for jane@example.com`,
        ),
      },
      "Work failed",
    );
    await instance.close();
    const line = lines.find((entry) => entry.includes('"msg":"Work failed"'));
    expect(line).toBeDefined();
    expect(line).not.toContain(apiKey);
    expect(line).not.toContain("jane@example.com");
    return JSON.parse(line ?? "{}") as Record<string, unknown>;
  };

  it("logs the class and redacted message of the cause, without its stack", async () => {
    const logged = await loggedCause("info");
    expect(logged).toMatchObject({
      level: 50,
      cause: {
        type: "RangeError",
        message: "The endpoint answered 401: it refused [redacted] for [email]",
      },
    });
    expect(logged.cause).not.toHaveProperty("stack");
  });

  it("adds the redacted stack at debug level", async () => {
    const logged = await loggedCause("debug");
    expect(logged.cause).toMatchObject({
      type: "RangeError",
      stack: expect.stringContaining(
        "RangeError: The endpoint answered 401: it refused [redacted] for [email]",
      ) as unknown,
    });
  });
});
