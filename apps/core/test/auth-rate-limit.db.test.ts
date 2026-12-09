import { drizzle } from "drizzle-orm/postgres-js";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { schema, type DBType } from "@refref/coredb";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../../packages/coredb/test/tenant-world.js";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";

// Better Auth limits only when NODE_ENV is production when it loads, so this
// file sets it before the imports run.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let instances: FastifyInstance[] = [];
let db: DBType;

beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "core_auth_limit"), {
    schema,
  });
  const env = parseEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgres://core-db@127.0.0.1:9/unused",
    CORE_URL: "http://core.test",
    APP_URL: "http://app.test",
    AUTH_APP_URL: "http://auth.test",
    REFERRAL_WORKER_ENABLED: "false",
  });
  instances = await Promise.all([buildApp({ env, db }), buildApp({ env, db })]);
}, 60_000);
afterAll(async () => {
  await Promise.all(instances.map((instance) => instance.close()));
  await cluster?.close();
}, 15_000);

const signIn = (index: number, remoteAddress: string) => {
  const instance = instances[index];
  if (!instance) throw new Error("Core did not start.");
  return instance.inject({
    method: "POST",
    url: "/api/auth/sign-in/email",
    remoteAddress,
    headers: { origin: "http://app.test" },
    payload: { email: "nobody@example.test", password: "wrong-password" },
  });
};

describe("Better Auth rate limit", () => {
  it("shares the sign-in count of a client IP between instances", async () => {
    // Better Auth allows 3 sign-in requests in 10 seconds for each client IP.
    for (const index of [0, 1, 0])
      expect((await signIn(index, "198.51.100.4")).statusCode).toBe(401);
    const limited = await signIn(1, "198.51.100.4");
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    // The count is a row of `rate_limit`, not the memory of one instance:
    // two instances in one process would share their memory store.
    const rows = await db.select().from(schema.rateLimit);
    expect(rows).toContainEqual(
      expect.objectContaining({ key: "198.51.100.4|/sign-in/email", count: 3 }),
    );
    // Another client has its own count.
    expect((await signIn(1, "198.51.100.5")).statusCode).toBe(401);
  });
});
