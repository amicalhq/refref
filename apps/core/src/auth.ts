import { pruneRequestLimits, schema, type DBType } from "@refref/coredb";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Auth } from "@refref/auth";
import {
  apiKeyPresetPermissions,
  apiKeyPresets,
  apiKeyResources,
  apiKeyStatements,
  knownApiKeyPermissions,
  projectEnvironments,
  type ProjectEnvironment,
} from "@refref/types";

/**
 * Whether each listed Project belongs to the Workspace and the environment,
 * in one query: the Project list of a scoped key.
 */
async function projectsBelong(
  db: Pick<DBType, "select">,
  workspaceId: string,
  projectIds: readonly string[],
  environment: ProjectEnvironment,
) {
  const wanted = [...new Set(projectIds)];
  const found = await db
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(
      and(
        inArray(schema.project.id, wanted),
        eq(schema.project.workspaceId, workspaceId),
        eq(schema.project.environment, environment),
      ),
    );
  return found.length === wanted.length;
}

/** A proxy must not cache a session or Console data. */
export const privateNoStore = "private, no-store";

/**
 * Serves Better Auth at `/api/auth/*`. The responses are the
 * Better Auth responses, not the API error envelope. Better Auth checks the
 * `Origin` of its own routes against the trusted origins.
 */
export default async function authRoutes(
  fastify: FastifyInstance,
  {
    auth,
    baseURL,
    consoleOrigins,
  }: {
    auth: Auth;
    baseURL: string;
    consoleOrigins: readonly string[];
  },
) {
  // The request limit rows of past windows.
  const cleanup = () =>
    pruneRequestLimits(fastify.db).catch((error: unknown) =>
      fastify.log.warn({ error }, "Request limit maintenance failed."),
    );
  await cleanup();
  const timer = setInterval(() => {
    void cleanup();
  }, 3_600_000);
  timer.unref();
  fastify.addHook("onClose", async () => {
    clearInterval(timer);
  });
  /** The JSON body of a route in this scope, which keeps raw bytes. */
  const jsonBody = (body: unknown): unknown => {
    try {
      return JSON.parse(Buffer.isBuffer(body) ? body.toString("utf8") : "");
    } catch {
      return undefined;
    }
  };
  const sessionOf = (cookie: string | undefined) =>
    auth.api.getSession({ headers: new Headers({ cookie: cookie ?? "" }) });
  // A scoped API key. Better Auth accepts key permissions only
  // from the server, so the Console creates keys here. Better Auth checks
  // that the session user may create keys in the Workspace (owner or admin).
  const scopedKey = z.strictObject({
    organizationId: z.string().min(1).max(128),
    configId: z.enum(projectEnvironments),
    name: z.string().trim().min(1).max(64),
    expiresIn: z.int().min(86_400).max(63_072_000).optional(),
    preset: z.enum(apiKeyPresets),
    // Only for the custom preset.
    permissions: z
      .partialRecord(z.enum(apiKeyResources), z.array(z.string()).min(1))
      .optional(),
    // Absent: every Project of the environment, also later ones.
    projectIds: z.array(z.string().min(1).max(128)).min(1).max(200).optional(),
  });
  fastify.post("/api/auth/refref/api-keys", async (request, reply) => {
    reply.header("cache-control", privateNoStore);
    if (!consoleOrigins.includes(request.headers.origin ?? ""))
      return reply.code(403).send({ message: "Origin not allowed." });
    const session = await sessionOf(request.headers.cookie);
    if (!session) return reply.code(401).send({ message: "Sign in again." });
    const input = scopedKey.safeParse(jsonBody(request.body));
    if (!input.success)
      return reply.code(400).send({
        message: input.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      });
    const body = input.data;
    const permissions =
      body.preset === "custom"
        ? knownApiKeyPermissions(body.permissions ?? {})
        : apiKeyPresetPermissions[body.preset];
    if (Object.keys(permissions).length === 0)
      return reply
        .code(400)
        .send({ message: "Choose at least one permission." });
    if (
      body.projectIds &&
      !(await projectsBelong(
        fastify.db,
        body.organizationId,
        body.projectIds,
        body.configId,
      ))
    )
      return reply.code(400).send({
        message: "Choose Projects of this Workspace and environment.",
      });
    try {
      const created = await auth.api.createApiKey({
        body: {
          configId: body.configId,
          name: body.name,
          organizationId: body.organizationId,
          userId: session.user.id,
          ...(body.expiresIn && { expiresIn: body.expiresIn }),
          permissions: apiKeyStatements(
            permissions,
            body.projectIds ? [...new Set(body.projectIds)] : undefined,
          ),
        },
      });
      return reply.code(200).send(created);
    } catch (error) {
      const status =
        typeof error === "object" &&
        error !== null &&
        "statusCode" in error &&
        typeof error.statusCode === "number"
          ? error.statusCode
          : 500;
      if (status >= 500) throw error;
      return reply
        .code(status)
        .send({ message: "You cannot create API keys in this Workspace." });
    }
  });
  // Better Auth parses each body itself, so this scope keeps the raw bytes.
  fastify.removeAllContentTypeParsers();
  fastify.addContentTypeParser(
    "*",
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );

  fastify.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    handler: async (request, reply) => {
      const url = new URL(request.url, baseURL);
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (Array.isArray(value))
          for (const item of value) headers.append(name, item);
        else if (value !== undefined) headers.set(name, value);
      }
      // Better Auth reads the client IP from `X-Forwarded-For`, and a client
      // can send any value of it. So core sends the address that Fastify
      // resolves (`TRUST_PROXY`).
      headers.set("x-forwarded-for", request.ip);
      const response = await auth.handler(
        new Request(url, {
          method: request.method,
          headers,
          body: Buffer.isBuffer(request.body) ? request.body : undefined,
        }),
      );
      reply.status(response.status);
      // The Better Auth limiter sends its wait only as `X-Retry-After`.
      const retryAfter = response.headers.get("x-retry-after");
      if (response.status === 429 && retryAfter)
        reply.header("retry-after", retryAfter);
      // Each Set-Cookie header stays a separate header.
      for (const [name, value] of response.headers)
        if (name !== "set-cookie") reply.header(name, value);
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      reply.header("cache-control", privateNoStore);
      const body = Buffer.from(await response.arrayBuffer());
      return reply.send(body.length > 0 ? body : undefined);
    },
  });
}
