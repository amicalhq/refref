import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import type { FastifyInstance } from "fastify";
import type { DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { ReferralError } from "@refref/referral";
import { buildApp } from "../src/app.js";
import { silentProductionEnv } from "./utils/env.js";
import { captureApp, makeDb, requestId } from "./utils/fixtures.js";

const { verifyApiKey, captureHandle } = vi.hoisted(() => ({
  verifyApiKey: vi.fn(),
  captureHandle: vi.fn(),
}));

vi.mock("@refref/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/auth")>()),
  getAuth: () => ({ api: { verifyApiKey } }),
}));
// The @refref/referral suite tests the handoff exchange on PostgreSQL.
vi.mock("@refref/referral", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/referral")>()),
  captureHandle,
}));

const body = { handoffToken: "handoff.of.click", handle: "hdl_browser" };
const capture = (headers: Record<string, string> = {}) => ({
  method: "POST" as const,
  url: "/v1/capture",
  headers,
  payload: body,
});

// The landing script exchanges the handoff of a click for the handle of the
// browser. The handoff is the only credential.
describe("handoff exchange", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    db = makeDb();
    app = await buildApp({
      env: silentProductionEnv,
      db: db as unknown as DBType,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("exchanges the handoff without an API key and keeps the handle out of caches", async () => {
    captureHandle.mockReturnValue(
      Effect.map(Database, (database) => {
        expect(database).toBe(db);
        return { handle: "hdl_browser" };
      }),
    );
    const response = await app.inject(capture());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ handle: "hdl_browser" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(captureHandle).toHaveBeenCalledExactlyOnceWith(body);
    expect(verifyApiKey).not.toHaveBeenCalled();
  });

  it("answers with the app settings of a Project with an app", async () => {
    captureHandle.mockReturnValue(
      Effect.succeed({ handle: "hdl_browser", app: captureApp }),
    );
    const response = await app.inject(capture());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ handle: "hdl_browser", app: captureApp });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("refuses a handoff that does not verify with 400 and no cache", async () => {
    captureHandle.mockReturnValue(
      Effect.fail(
        new ReferralError({
          code: "invalid",
          message: "Handoff does not identify a server-observed touch.",
        }),
      ),
    );
    const response = await app.inject(capture());
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Handoff does not identify a server-observed touch.",
        requestId,
      },
    });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("allows a cross-origin call from any landing page, without credentials", async () => {
    captureHandle.mockReturnValue(Effect.succeed({ handle: "hdl_browser" }));
    const origin = "https://shop.example";
    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/v1/capture",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(origin);
    expect(
      preflight.headers["access-control-allow-credentials"],
    ).toBeUndefined();
    const response = await app.inject(capture({ origin }));
    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(origin);
    expect(
      response.headers["access-control-allow-credentials"],
    ).toBeUndefined();
  });
});
