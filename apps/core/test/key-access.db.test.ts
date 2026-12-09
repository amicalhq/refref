import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { schema, type DBType } from "@refref/coredb";
import { apiKeyAccess } from "@refref/types";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
  type TenantWorld,
} from "../../../packages/coredb/test/tenant-world.js";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";
import { signUpVerified } from "./verified-sign-up.js";

// Scoped API keys that core creates.
let app: FastifyInstance;
let db: DBType;
let world: TenantWorld;
let cluster: Awaited<ReturnType<typeof startPostgres>>;
let cookie: string;
let userId: string;
const origin = "http://app.test";
const authOrigin = "http://auth.test";

beforeAll(async () => {
  cluster = await startPostgres();
  const sql = await migratedDatabase(cluster, "key_access");
  db = drizzle(sql, { schema });
  world = await createTenantWorld(sql);
  app = await buildApp({
    db,
    env: parseEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: "postgres://unused@localhost/unused",
      CORE_URL: "http://core.test",
      APP_URL: origin,
      AUTH_APP_URL: authOrigin,
      REFERRAL_WORKER_ENABLED: "false",
    }),
  });
  const signup = await signUpVerified(app, {
    headers: { origin },
    payload: {
      email: "keys@example.test",
      password: "correct-horse-battery-staple",
      name: "Keys Test",
    },
  });
  expect(signup.statusCode, signup.body).toBe(200);
  cookie = signup.cookies
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  userId = signup.json<{ user: { id: string } }>().user.id;
});
beforeEach(async () => {
  await db
    .insert(schema.workspaceMember)
    .values({ userId, workspaceId: world.workspaceA, role: "admin" })
    .onConflictDoNothing();
  await db
    .update(schema.workspaceMember)
    .set({ role: "admin" })
    .where(
      and(
        eq(schema.workspaceMember.userId, userId),
        eq(schema.workspaceMember.workspaceId, world.workspaceA),
      ),
    );
});
afterAll(async () => {
  await app.close();
  await cluster.close();
});

const createKey = (payload: Record<string, unknown>, from = origin) =>
  app.inject({
    method: "POST",
    url: "/api/auth/refref/api-keys",
    headers: { origin: from, cookie },
    payload: {
      organizationId: world.workspaceA,
      configId: "live",
      name: "Backend",
      preset: "integration",
      ...payload,
    },
  });

it("creates a scoped key with its permissions and Projects", async () => {
  const response = await createKey({ projectIds: [world.p1.projectId] });
  expect(response.statusCode, response.body).toBe(200);
  const created = response.json<{ id: string; key: string }>();
  expect(created.key).toMatch(/^refref_live_/);
  const [row] = await db
    .select({ permissions: schema.apikey.permissions })
    .from(schema.apikey)
    .where(eq(schema.apikey.id, created.id));
  expect(apiKeyAccess(JSON.parse(row?.permissions ?? "null"))).toEqual({
    projectIds: [world.p1.projectId],
    permissions: {
      intake: ["write"],
      participants: ["read", "write"],
      programs: ["read"],
      rewards: ["read", "fulfill"],
      webhooks: ["read", "write"],
    },
  });
  const custom = await createKey({
    preset: "custom",
    permissions: { rewards: ["read", "void", "not_an_action"] },
  });
  expect(custom.statusCode, custom.body).toBe(200);
  const [customRow] = await db
    .select({ permissions: schema.apikey.permissions })
    .from(schema.apikey)
    .where(eq(schema.apikey.id, custom.json<{ id: string }>().id));
  expect(apiKeyAccess(JSON.parse(customRow?.permissions ?? "null"))).toEqual({
    permissions: { rewards: ["read", "void"] },
  });
});

it("refuses a key that the user, the origin, or the Projects do not allow", async () => {
  expect((await createKey({}, "https://evil.example")).statusCode).toBe(403);
  // A Project of the other environment, or of another Workspace.
  for (const projectId of [world.p1.sandboxProjectId, world.p3.projectId])
    expect((await createKey({ projectIds: [projectId] })).statusCode).toBe(400);
  expect(
    (await createKey({ preset: "custom", permissions: {} })).statusCode,
  ).toBe(400);
  // A member cannot create keys.
  await db
    .update(schema.workspaceMember)
    .set({ role: "member" })
    .where(eq(schema.workspaceMember.userId, userId));
  const member = await createKey({});
  expect(member.statusCode).toBeGreaterThanOrEqual(400);
  expect(member.statusCode).toBeLessThan(500);
  // The browser cannot create an unscoped key through Better Auth.
  const direct = await app.inject({
    method: "POST",
    url: "/api/auth/api-key/create",
    headers: { origin, cookie },
    payload: {
      configId: "live",
      name: "Unscoped",
      organizationId: world.workspaceA,
    },
  });
  expect(direct.statusCode).toBe(400);
  expect(direct.body).toContain("Create API keys in the RefRef Console.");
});
