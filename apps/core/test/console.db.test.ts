import type {
  FastifyInstance,
  FastifyPluginAsync,
  FastifyRequest,
  LightMyRequestResponse,
} from "fastify";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsV1Prefix } from "@refref/api-contracts/apps/v1";
import { schema, type DBType } from "@refref/coredb";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
  type TenantWorld,
} from "../../../packages/coredb/test/tenant-world.js";
import type { RequestLimit } from "@refref/utils";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";
import { requestId } from "./console-route-table.js";
import { signUpVerified } from "./verified-sign-up.js";

const appOrigin = "http://app.test";
const password = "correct-horse-battery-staple";
let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let world: TenantWorld;
let app: FastifyInstance;
let sequence = 0;

// Each test route answers with what the guard accepted. Every Console route
// names its Workspace in the path.
const access = (request: FastifyRequest) => ({
  ...request.consoleAccess,
  project: request.consoleAccess.project?.id,
});
const consoleRoutes: FastifyPluginAsync = async (scope) => {
  scope.get("/workspaces/:workspaceId/probe", async (request) =>
    access(request),
  );
  scope.post("/workspaces/:workspaceId/probe", async (request) =>
    access(request),
  );
  scope.get(
    "/workspaces/:workspaceId/admin-probe",
    { config: { consoleAdmin: true } },
    async (request) => access(request),
  );
  scope.get(
    "/workspaces/:workspaceId/projects/:projectId/probe",
    async (request) => access(request),
  );
};
/** The URL of a test route in `workspaceId`. */
const probe = (workspaceId: string, path = "probe") =>
  `${appsV1Prefix}/workspaces/${workspaceId}/${path}`;
/** The URL of the Project test route for `projectId` in `workspaceId`. */
const projectProbe = (workspaceId: string, projectId: string) =>
  probe(workspaceId, `projects/${projectId}/probe`);

const coreApp = (
  env: Record<string, string> = {},
  logStream?: { write(line: string): void },
  requestLimit?: RequestLimit,
) =>
  buildApp({
    env: parseEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: "postgres://core-db@127.0.0.1:9/unused",
      CORE_URL: "http://core.test",
      APP_URL: appOrigin,
      AUTH_APP_URL: "http://auth.test",
      // The guard tests need no background work on their database.
      REFERRAL_WORKER_ENABLED: "false",
      ...env,
    }),
    db,
    consoleRoutes,
    logStream,
    requestLimit,
  });

beforeAll(async () => {
  cluster = await startPostgres();
  const sql = await migratedDatabase(cluster, "core");
  db = drizzle(sql, { schema });
  world = await createTenantWorld(sql);
  app = await coreApp();
});
afterAll(async () => {
  await app.close();
  await cluster?.close();
}, 15_000);

/** The request cookie header for the cookies that a response sets. */
const cookieOf = (response: LightMyRequestResponse) =>
  response.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");

const postJson = (
  url: string,
  payload: Record<string, unknown>,
  headers: Record<string, string> = {},
  instance = app,
) =>
  instance.inject({
    method: "POST",
    url,
    headers: { origin: appOrigin, ...headers },
    payload,
  });

async function signUp(instance = app, origin = appOrigin) {
  sequence += 1;
  const email = `user${sequence}@example.test`;
  const name = `User ${sequence}`;
  const response = await signUpVerified(instance, {
    headers: { origin },
    payload: { email, password, name },
  });
  expect(response.statusCode, response.body).toBe(200);
  const { user } = response.json<{ user: { id: string } }>();
  return { userId: user.id, name, email, cookie: cookieOf(response), response };
}

/**
 * Sets the session's active Workspace through Better Auth, as the webapp
 * does for the last-used Workspace. `null` clears it.
 */
async function setActive(cookie: string, organizationId: string | null) {
  const response = await postJson(
    "/api/auth/organization/set-active",
    { organizationId },
    { cookie },
  );
  expect(response.statusCode, response.body).toBe(200);
}

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers });

/** The active Workspace of the session, as Better Auth reports it. */
async function activeWorkspace(cookie: string) {
  const response = await get("/api/auth/get-session", { cookie });
  expect(response.statusCode, response.body).toBe(200);
  return (
    response.json<{ session: { activeOrganizationId?: string | null } }>()
      .session.activeOrganizationId ?? null
  );
}

/** The personal Workspace that sign-up gave the user. */
async function personalWorkspace(userId: string) {
  const [personal] = await db
    .select({ workspaceId: schema.workspaceMember.workspaceId })
    .from(schema.workspaceMember)
    .where(eq(schema.workspaceMember.userId, userId));
  if (!personal) throw new Error("No personal Workspace");
  return personal.workspaceId;
}

/** A signed-up user with `role` in each of `workspaceIds`, none active. */
async function memberOf(role: string, ...workspaceIds: string[]) {
  const user = await signUp();
  for (const workspaceId of workspaceIds)
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId, userId: user.userId, role });
  return user;
}
const memberOfA = (role: string) => memberOf(role, world.workspaceA);

describe("Better Auth through core", () => {
  it("serves health with the database", async () => {
    const response = await get("/health");
    expect(response.json()).toEqual({ ok: true, service: "refref-core" });
  });

  it("signs up and signs in with a trusted Origin", async () => {
    const { email, userId, response } = await signUp();
    expect(response.headers["cache-control"]).toBe("private, no-store");
    // Sign-up creates the personal Workspace.
    expect(
      await db
        .select({ role: schema.workspaceMember.role })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, userId)),
    ).toEqual([{ role: "owner" }]);

    const signIn = await postJson("/api/auth/sign-in/email", {
      email,
      password,
    });
    expect(signIn.statusCode, signIn.body).toBe(200);
    const session = await get("/api/auth/get-session", {
      cookie: cookieOf(signIn),
    });
    expect(session.json()).toMatchObject({ user: { id: userId, email } });
  });

  /** The sessions of a sign-up and sign-in from `remoteAddress` with these headers. */
  async function signUpSessions(
    instance: FastifyInstance,
    remoteAddress: string,
    headers: Record<string, string>,
  ) {
    sequence += 1;
    const response = await signUpVerified(instance, {
      remoteAddress,
      headers: { origin: appOrigin, ...headers },
      payload: {
        email: `user${sequence}@example.test`,
        password,
        name: `User ${sequence}`,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    const { user } = response.json<{ user: { id: string } }>();
    return db
      .select({ ipAddress: schema.session.ipAddress })
      .from(schema.session)
      .where(eq(schema.session.userId, user.id));
  }

  it("gives Better Auth the socket address as the client IP, not a sent header", async () => {
    // Better Auth keys its rate limit, and the session IP, by this address.
    for (const remoteAddress of ["203.0.113.7", "203.0.113.8"])
      expect(
        await signUpSessions(app, remoteAddress, {
          "x-forwarded-for": "198.51.100.1",
        }),
      ).toEqual([{ ipAddress: remoteAddress }]);
  });

  it("uses one TRUSTED_ORIGINS list for CORS, Better Auth, and /apps/v1", async () => {
    // The list holds neither APP_URL nor AUTH_APP_URL.
    const otherOrigin = "http://other.test";
    const other = await coreApp({ TRUSTED_ORIGINS: otherOrigin });
    try {
      const preflight = (origin: string) =>
        other.inject({
          method: "OPTIONS",
          url: probe(world.workspaceA),
          headers: { origin, "access-control-request-method": "POST" },
        });
      expect((await preflight(otherOrigin)).headers).toMatchObject({
        "access-control-allow-origin": otherOrigin,
        "access-control-allow-credentials": "true",
      });
      const { cookie } = await signUp(other, otherOrigin);
      const consolePost = (origin: string) =>
        postJson(probe(world.workspaceA), {}, { origin }, other);
      // The Origin check passes, and the guard then needs a session.
      expect((await consolePost(otherOrigin)).statusCode).toBe(401);

      expect(
        (await preflight(appOrigin)).headers["access-control-allow-origin"],
      ).toBeUndefined();
      expect((await consolePost(appOrigin)).statusCode).toBe(403);
      for (const [url, payload] of [
        [
          "/api/auth/sign-up/email",
          { email: "refused@example.test", password, name: "Refused" },
        ],
        ["/api/auth/sign-out", {}],
      ] as const) {
        const response = await postJson(
          url,
          payload,
          { origin: appOrigin, cookie },
          other,
        );
        expect(response.statusCode, url).toBe(403);
        expect(response.json()).toMatchObject({ code: "INVALID_ORIGIN" });
      }
    } finally {
      await other.close();
    }
  });

  it("logs no query string, so no verification token or OAuth code", async () => {
    const lines: string[] = [];
    const logged = await coreApp(
      { LOG_LEVEL: "info" },
      { write: (line) => lines.push(line) },
    );
    try {
      for (const url of [
        `/api/auth/verify-email?token=verify-token-4711&callbackURL=${encodeURIComponent(`${appOrigin}/`)}`,
        "/api/auth/callback/google?code=oauth-code-4711&state=oauth-state-4711",
        `${probe(world.workspaceA)}?token=console-token-4711`,
      ])
        await logged.inject({ method: "GET", url });
      const log = lines.join("");
      for (const path of [
        "/api/auth/verify-email",
        "/api/auth/callback/google",
        probe(world.workspaceA),
      ])
        expect(log).toContain(`"url":"${path}"`);
      expect(log).not.toContain("4711");
    } finally {
      await logged.close();
    }
  });

  it("sets SameSite=None and Secure in the none cookie mode", async () => {
    const secure = await coreApp({
      CORE_URL: "https://core.test",
      AUTH_COOKIE_SAME_SITE: "none",
    });
    try {
      const { response } = await signUp(secure);
      expect(response.cookies).toContainEqual(
        expect.objectContaining({
          name: "__Secure-better-auth.session_token",
          sameSite: "None",
          secure: true,
        }),
      );
    } finally {
      await secure.close();
    }
  });
});

describe("/apps/v1 guard", () => {
  it("accepts a member of the path Workspace, with no-store", async () => {
    const { cookie, userId } = await signUp();
    const personal = await personalWorkspace(userId);
    // Sign-up does not make the personal Workspace active, and the guard
    // needs no active Workspace.
    expect(await activeWorkspace(cookie)).toBeNull();
    const response = await get(probe(personal), { cookie });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      userId,
      workspaceId: personal,
      role: "owner",
    });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  // A Workspace that exists but is not the user's gets the same answer as
  // one that does not exist, so the answer does not tell which IDs exist.
  it("answers 404 for a Workspace the user is not a member of, as for an unknown one", async () => {
    const { cookie } = await memberOfA("owner");
    for (const workspaceId of [world.workspaceB, "no-such-workspace"])
      for (const response of [
        await get(probe(workspaceId), { cookie }),
        await postJson(probe(workspaceId), {}, { cookie }),
        await get(probe(workspaceId, "admin-probe"), { cookie }),
        // The Workspace check comes first, so a non-member cannot learn
        // which Projects the Workspace has.
        await get(projectProbe(workspaceId, world.p3.projectId), { cookie }),
      ]) {
        expect(response.statusCode, workspaceId).toBe(404);
        expect(response.json()).toEqual({
          error: {
            code: "NOT_FOUND",
            message: "Workspace not found.",
            requestId,
          },
        });
        expect(response.headers["cache-control"]).toBe("private, no-store");
      }
  });

  // The URL decides the Workspace, so two tabs of one session
  // can act in two Workspaces. The active Workspace is only "last used".
  it("acts in the path Workspace whatever the session's active Workspace", async () => {
    const { cookie, userId } = await memberOfA("member");
    const personal = await personalWorkspace(userId);
    for (const active of [null, personal, world.workspaceA, null]) {
      await setActive(cookie, active);
      expect(await activeWorkspace(cookie)).toBe(active);
      // One session cookie, both Workspaces in turn, as two tabs would.
      for (const [workspaceId, role] of [
        [world.workspaceA, "member"],
        [personal, "owner"],
        [world.workspaceA, "member"],
      ] as const) {
        const response = await get(probe(workspaceId), { cookie });
        expect(response.statusCode, `${active} → ${workspaceId}`).toBe(200);
        expect(response.json()).toEqual({ userId, workspaceId, role });
      }
    }
  });

  it("answers 404 when the user is no longer a member, also of the active Workspace", async () => {
    const { cookie, userId } = await memberOfA("member");
    await setActive(cookie, world.workspaceA);
    expect((await get(probe(world.workspaceA), { cookie })).statusCode).toBe(
      200,
    );
    await db
      .delete(schema.workspaceMember)
      .where(
        and(
          eq(schema.workspaceMember.userId, userId),
          eq(schema.workspaceMember.workspaceId, world.workspaceA),
        ),
      );
    // The session still names Workspace A as active; that grants nothing.
    expect(await activeWorkspace(cookie)).toBe(world.workspaceA);
    const response = await get(probe(world.workspaceA), { cookie });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });
  });

  it("ignores an active Workspace that the user is not a member of", async () => {
    // Better Auth refuses to make such a Workspace active, so the row is
    // changed directly: a stale or tampered session row grants nothing.
    const { cookie, userId } = await memberOfA("owner");
    await db
      .update(schema.session)
      .set({ activeOrganizationId: world.workspaceB })
      .where(eq(schema.session.userId, userId));
    expect(await activeWorkspace(cookie)).toBe(world.workspaceB);
    expect((await get(probe(world.workspaceB), { cookie })).statusCode).toBe(
      404,
    );
    const response = await get(probe(world.workspaceA), { cookie });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ workspaceId: world.workspaceA });
  });

  it("refuses an unknown role", async () => {
    const { cookie } = await memberOfA("viewer");
    const response = await get(probe(world.workspaceA), { cookie });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Unsupported Workspace role.",
        requestId,
      },
    });
  });

  it("allows admin routes only to owners and admins", async () => {
    for (const [role, status] of [
      ["owner", 200],
      ["admin", 200],
      ["member", 403],
    ] as const) {
      const { cookie } = await memberOfA(role);
      expect((await get(probe(world.workspaceA), { cookie })).statusCode).toBe(
        200,
      );
      const response = await get(probe(world.workspaceA, "admin-probe"), {
        cookie,
      });
      expect(response.statusCode, role).toBe(status);
      if (status === 403)
        expect(response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
  });

  it("takes the role of the path Workspace", async () => {
    // Owner of the personal Workspace, member of Workspace A.
    const { cookie, userId } = await memberOfA("member");
    const personal = await personalWorkspace(userId);
    await setActive(cookie, personal);
    expect(
      (await get(probe(personal, "admin-probe"), { cookie })).statusCode,
    ).toBe(200);
    const response = await get(probe(world.workspaceA, "admin-probe"), {
      cookie,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("finds the Project by ID only in the path Workspace", async () => {
    const { cookie } = await memberOfA("member");
    for (const projectId of [
      world.p1.projectId,
      world.p1.sandboxProjectId,
      world.p2.projectId,
    ]) {
      const response = await get(projectProbe(world.workspaceA, projectId), {
        cookie,
      });
      expect(response.statusCode, projectId).toBe(200);
      expect(response.json()).toMatchObject({
        workspaceId: world.workspaceA,
        project: projectId,
      });
    }
    // Another Workspace's Project, an unknown ID, a Project slug, and a
    // malformed ID get the same answer.
    for (const segment of [
      world.p3.projectId,
      world.p3.sandboxProjectId,
      "prj_nosuchproject",
      world.p1.key,
      "%20",
    ]) {
      const response = await get(projectProbe(world.workspaceA, segment), {
        cookie,
      });
      expect(response.statusCode, segment).toBe(404);
      expect(response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Project not found.", requestId },
      });
    }
  });

  // A member of both Workspaces can open each Project, but only under its own
  // Workspace: a link that pairs Workspace A with a Project of B is a 404,
  // whichever Workspace is active.
  it("refuses a Project of another Workspace also to a member of both", async () => {
    const { cookie } = await memberOf(
      "owner",
      world.workspaceA,
      world.workspaceB,
    );
    for (const active of [world.workspaceA, world.workspaceB]) {
      await setActive(cookie, active);
      for (const [workspaceId, projectId] of [
        [world.workspaceA, world.p1.projectId],
        [world.workspaceB, world.p3.projectId],
      ] as const) {
        const response = await get(projectProbe(workspaceId, projectId), {
          cookie,
        });
        expect(response.statusCode, `${active}: ${projectId}`).toBe(200);
        expect(response.json()).toMatchObject({
          workspaceId,
          project: projectId,
        });
      }
      for (const [workspaceId, projectId] of [
        [world.workspaceA, world.p3.projectId],
        [world.workspaceB, world.p1.projectId],
      ] as const) {
        const response = await get(projectProbe(workspaceId, projectId), {
          cookie,
        });
        expect(response.statusCode, `${active}: ${projectId}`).toBe(404);
        expect(response.json()).toMatchObject({
          error: { code: "NOT_FOUND", message: "Project not found." },
        });
      }
    }
  });

  it("never accepts an X-Api-Key", async () => {
    const owner = await memberOfA("owner");
    const created = await postJson(
      "/api/auth/refref/api-keys",
      {
        organizationId: world.workspaceA,
        name: "core",
        configId: "live",
        preset: "full_access",
      },
      { cookie: owner.cookie },
    );
    expect(created.statusCode, created.body).toBe(200);
    const { key } = created.json<{ key: string }>();
    for (const response of [
      await get(probe(world.workspaceA), { "x-api-key": key }),
      await postJson(probe(world.workspaceA), {}, { "x-api-key": key }),
    ]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({
        error: { code: "AUTH_REQUIRED" },
      });
    }
  });

  it("refuses a text/plain body", async () => {
    const { cookie } = await memberOfA("owner");
    const json = await postJson(probe(world.workspaceA), {}, { cookie });
    expect(json.statusCode).toBe(200);
    const response = await app.inject({
      method: "POST",
      url: probe(world.workspaceA),
      headers: { origin: appOrigin, cookie, "content-type": "text/plain" },
      payload: "{}",
    });
    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({
      error: { code: "INVALID_REQUEST" },
    });
  });
});

describe("/apps/v1 request limits", () => {
  const limit = { max: 2, windowMs: 60_000 };
  let others: FastifyInstance[] = [];
  beforeAll(async () => {
    // Two more instances on the same database, with low limits.
    others = await Promise.all([1, 2].map(() => coreApp({}, undefined, limit)));
  });
  afterAll(async () => {
    await Promise.all(others.map((instance) => instance.close()));
  });
  const getOn = (
    index: number,
    url: string,
    headers: Record<string, string>,
  ) => {
    const instance = others[index];
    if (!instance) throw new Error("The instance did not start.");
    return instance.inject({ method: "GET", url, headers });
  };
  const expectLimited = (response: LightMyRequestResponse) => {
    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({
      error: { code: "RATE_LIMIT_EXCEEDED", requestId },
    });
    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
  };

  it("shares the count of a Console user between instances", async () => {
    const user = await memberOfA("member");
    const other = await memberOfA("member");
    const url = probe(world.workspaceA);
    expect((await getOn(0, url, { cookie: user.cookie })).statusCode).toBe(200);
    expect((await getOn(1, url, { cookie: user.cookie })).statusCode).toBe(200);
    expectLimited(await getOn(0, url, { cookie: user.cookie }));
    // Another user has its own count; a refused session never counts.
    expect((await getOn(1, url, { cookie: other.cookie })).statusCode).toBe(
      200,
    );
    expect((await getOn(1, url, {})).statusCode).toBe(401);
  });
});
