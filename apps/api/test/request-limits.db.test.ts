import { drizzle } from "drizzle-orm/postgres-js";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema, type DBType } from "@refref/coredb";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../../packages/coredb/test/tenant-world.js";
import { buildApp, type V1RequestLimits } from "../src/app.js";
import { silentProductionEnv } from "./utils/env.js";

// The `/v1` request limits count in PostgreSQL, so two instances of
// the API share each count.
const limits: V1RequestLimits = {
  apiKey: { max: 100, windowMs: 60_000 },
  widgetParticipant: { max: 100, windowMs: 60_000 },
  widgetProject: { max: 100, windowMs: 60_000 },
  clientIp: { max: 2, windowMs: 60_000 },
};

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let first: FastifyInstance | undefined;
let second: FastifyInstance | undefined;

beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "api_request_limits"), {
    schema,
  });
  const app = () =>
    buildApp({ env: silentProductionEnv, db, requestLimits: limits });
  [first, second] = await Promise.all([app(), app()]);
}, 60_000);
afterAll(async () => {
  await Promise.all([first?.close(), second?.close()]);
  await cluster?.close();
}, 15_000);

const capture = (app: FastifyInstance | undefined, remoteAddress: string) => {
  if (!app) throw new Error("The API did not start.");
  return app.inject({
    method: "POST",
    url: "/v1/capture",
    remoteAddress,
    payload: { handoff: "not-a-handoff" },
  });
};

describe("/v1 request limits", () => {
  it("shares the count of a client IP between instances and answers 429 with Retry-After", async () => {
    // The handoff does not verify, but each request counts first.
    expect((await capture(first, "203.0.113.7")).statusCode).toBe(400);
    expect((await capture(second, "203.0.113.7")).statusCode).toBe(400);
    const limited = await capture(first, "203.0.113.7");
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({
      error: { code: "RATE_LIMIT_EXCEEDED" },
    });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(limited.headers["retry-after"])).toBeLessThanOrEqual(60);
    // Another client has its own count.
    expect((await capture(second, "203.0.113.8")).statusCode).toBe(400);
  });

  it("refuses a key over its limit from memory, with no database count", async () => {
    const count = async () => {
      const [row] = await db
        .select({ count: schema.requestLimit.count })
        .from(schema.requestLimit)
        .where(eq(schema.requestLimit.key, "v1:ip:203.0.113.9"));
      return row?.count;
    };
    for (let index = 0; index < 3; index += 1)
      await capture(first, "203.0.113.9");
    expect(await count()).toBe(3);
    const limited = await capture(first, "203.0.113.9");
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(await count()).toBe(3);
  });

  it("starts a new window when the last one ended", async () => {
    await db
      .update(schema.requestLimit)
      .set({ resetAt: new Date(Date.now() - 1000) });
    expect((await capture(second, "203.0.113.7")).statusCode).toBe(400);
  });
});
