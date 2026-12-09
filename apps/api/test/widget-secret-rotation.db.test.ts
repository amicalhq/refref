import { Effect } from "effect";
import Fastify, { type FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { z } from "zod";
import jwtAuth from "../src/plugins/jwt-auth.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { rotateProjectSecret } from "@refref/referral";
import { drizzle } from "drizzle-orm/postgres-js";
import { schema } from "@refref/coredb";
import { startPostgres } from "../../../packages/coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
  type TenantWorld,
} from "../../../packages/coredb/test/tenant-world.js";
import { buildApp } from "../src/app.js";
import { silentProductionEnv } from "./utils/env.js";
import { widgetToken } from "./utils/fixtures.js";

// A rotation of the Project client secret is an immediate cut-over: the
// Widget JWT check reads the secret at each request, so a token that the old
// secret signed is refused at once.

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: Awaited<ReturnType<typeof migratedDatabase>>;
let db: DBType;
let world: TenantWorld;
let app: FastifyInstance | undefined;

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "api_secret_rotation");
  db = drizzle(client, { schema });
  world = await createTenantWorld(client);
  app = await buildApp({ env: silentProductionEnv, db });
}, 60_000);
afterAll(async () => {
  await app?.close();
  await cluster?.close();
}, 15_000);

describe("Project client secret rotation on PostgreSQL", () => {
  it("refuses a Widget token of the old secret and accepts one of the new secret", async () => {
    if (!app) throw new Error("The API did not start.");
    const server = app;
    const { projectId, programId, workspaceId } = world.p1;
    const token = (secret: string) =>
      widgetToken(programId, {
        secret,
        participant: {
          kind: "individual",
          externalId: world.p1.referrerExternalId,
        },
      });
    // A read of the Widget: the Rewards of the participant of the token.
    const rewardsRead = (bearer: string) =>
      server.inject({
        method: "GET",
        url: "/v1/widget/rewards",
        headers: { authorization: `Bearer ${bearer}` },
      });
    const oldToken = await token(world.p1.clientSecret);
    expect((await rewardsRead(oldToken)).statusCode).toBe(200);

    const rotated = await Effect.runPromise(
      rotateProjectSecret(
        { workspaceId, kind: "user", id: world.users.ownerA.userId },
        { projectId },
      ).pipe(Effect.provideService(Database, db)),
    );

    const refused = await rewardsRead(oldToken);
    expect(refused.statusCode).toBe(401);
    expect(refused.json<{ error: { code: string } }>().error.code).toBe(
      "AUTH_REQUIRED",
    );
    expect(
      (await rewardsRead(await token(rotated.clientSecret))).statusCode,
    ).toBe(200);
  });
});

describe("Widget authentication lookup on PostgreSQL", () => {
  it("distinguishes an unknown Program from an existing Program without a secret", async () => {
    const { projectId, programId, workspaceId } = world.p3;
    await client`DELETE FROM project_secret WHERE project_id = ${projectId}`;
    const lines: string[] = [];
    const server = Fastify({
      logger: { level: "warn", stream: { write: (line) => lines.push(line) } },
    });
    await server.register(
      fp(
        async (instance) => {
          instance.decorateRequest("db");
          instance.addHook("onRequest", async (request) => {
            request.db = db;
          });
        },
        { name: "coredb-plugin" },
      ),
    );
    await server.register(jwtAuth);
    server.post(
      "/widget",
      { preHandler: server.authenticateWidget("widget:read") },
      () => ({ ok: true }),
    );
    try {
      for (const candidate of ["unknown-program", programId]) {
        const response = await server.inject({
          method: "POST",
          url: "/widget",
          headers: { authorization: `Bearer ${await widgetToken(candidate)}` },
        });
        expect(response.statusCode).toBe(401);
      }
      const logs = lines.map((line) =>
        z
          .object({ level: z.number(), msg: z.string() })
          .passthrough()
          .parse(JSON.parse(line)),
      );
      expect(logs).toEqual([
        expect.objectContaining({
          level: 40,
          event: "widget.auth_rejected",
          reason: "unknown_program",
        }),
        expect.objectContaining({
          level: 50,
          msg: "Project secret not found",
          programId,
          projectId,
          workspaceId,
        }),
      ]);
      expect(logs[1]).not.toHaveProperty("event");
    } finally {
      await server.close();
    }
  });
});
