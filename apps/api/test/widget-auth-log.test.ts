import Fastify, { type FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { z } from "zod";
import type { DBType } from "@refref/coredb";
import jwtAuth from "../src/plugins/jwt-auth.js";
import { makeDb, widgetToken } from "./utils/fixtures.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
});

async function request(token?: string, failure?: Error) {
  const lines: string[] = [];
  const db = makeDb();
  if (failure) {
    const query = db.select();
    vi.spyOn(query, "limit").mockRejectedValue(failure);
    db.select.mockReturnValue(query);
  }
  app = Fastify({
    logger: {
      level: "warn",
      stream: { write: (line) => lines.push(line) },
    },
  });
  await app.register(
    fp(
      async (server) => {
        server.decorateRequest("db");
        server.addHook("onRequest", async (req) => {
          req.db = db as unknown as DBType;
        });
      },
      { name: "coredb-plugin" },
    ),
  );
  await app.register(jwtAuth);
  const handler = vi.fn(() => ({ ok: true }));
  app.post(
    "/widget",
    { preHandler: app.authenticateWidget("widget:read") },
    handler,
  );
  const response = await app.inject({
    method: "POST",
    url: "/widget",
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
  const logs = lines.map((line) =>
    z
      .object({
        level: z.number(),
        msg: z.string(),
        event: z.string().optional(),
      })
      .passthrough()
      .parse(JSON.parse(line)),
  );
  return { response, logs, handler, text: lines.join("") };
}

describe("Widget authentication log classification", () => {
  it.each([
    "missing",
    "malformed",
    "unknown-program",
    "bad-signature",
    "invalid-payload",
    "expired",
    "long-lifetime",
    "bad-algorithm",
    "bad-type",
    "unsupported-critical-header",
  ] as const)("warns once without paging on %s", async (kind) => {
    const tokens = {
      missing: undefined,
      malformed: "not-a-jwt",
      "unknown-program": await widgetToken("unknown-program"),
      "bad-signature": await widgetToken("program-a", {
        secret: "wrong-secret",
      }),
      "invalid-payload": await new SignJWT({})
        .setProtectedHeader({ alg: "HS256" })
        .sign(new TextEncoder().encode("secret-a")),
      expired: await new SignJWT({
        programId: "program-a",
        participantKind: "individual",
        scope: "widget:read",
      })
        .setProtectedHeader({ alg: "HS256", typ: "refref-widget+jwt" })
        .setAudience("refref-widget")
        .setSubject("user-a")
        .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 300)
        .sign(new TextEncoder().encode("secret-a")),
      "bad-algorithm": await new SignJWT({
        programId: "program-a",
        participantKind: "individual",
        scope: "widget:read",
      })
        .setProtectedHeader({ alg: "HS384", typ: "refref-widget+jwt" })
        .setAudience("refref-widget")
        .setSubject("user-a")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(new TextEncoder().encode("secret-a")),
      "bad-type": await new SignJWT({
        programId: "program-a",
        participantKind: "individual",
        scope: "widget:read",
      })
        .setProtectedHeader({ alg: "HS256", typ: "wrong" })
        .setAudience("refref-widget")
        .setSubject("user-a")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(new TextEncoder().encode("secret-a")),
      "unsupported-critical-header": await new SignJWT({
        programId: "program-a",
        participantKind: "individual",
        scope: "widget:read",
      })
        .setProtectedHeader({
          alg: "HS256",
          typ: "refref-widget+jwt",
          crit: ["custom"],
          custom: true,
        })
        .setAudience("refref-widget")
        .setSubject("user-a")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(new TextEncoder().encode("secret-a"), { crit: { custom: true } }),
      "long-lifetime": await new SignJWT({
        programId: "program-a",
        participantKind: "individual",
        scope: "widget:read",
      })
        .setProtectedHeader({ alg: "HS256", typ: "refref-widget+jwt" })
        .setAudience("refref-widget")
        .setSubject("user-a")
        .setIssuedAt()
        .setExpirationTime("4h")
        .sign(new TextEncoder().encode("secret-a")),
    };
    const { response, logs, handler, text } = await request(tokens[kind]);
    expect(response.statusCode).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(logs).toEqual([
      expect.objectContaining({ level: 40, event: "widget.auth_rejected" }),
    ]);
    expect(logs[0]).toMatchObject(
      kind === "unknown-program" ? { programId: "unknown-program" } : {},
    );
    expect(text).not.toContain("wrong-secret");
    expect(text).not.toContain("secret-a");
    expect(text).not.toContain("eyJ");
  });

  it("keeps a missing Project secret at error without counting it as a caller rejection", async () => {
    const { response, logs, handler } = await request(
      await widgetToken("program-a2"),
    );
    expect(response.statusCode).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(logs).toEqual([
      expect.objectContaining({ level: 50, msg: "Project secret not found" }),
    ]);
    expect(logs[0]).not.toHaveProperty("event");
  });

  it("keeps database failures at error without counting them as caller rejections", async () => {
    const { response, logs, handler } = await request(
      await widgetToken("program-a"),
      new Error("database unavailable"),
    );
    expect(response.statusCode).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(logs).toEqual([
      expect.objectContaining({
        level: 50,
        msg: "Widget authentication failed",
      }),
    ]);
    expect(logs[0]).not.toHaveProperty("event");
  });

  it("accepts valid tokens without rejection logs", async () => {
    const { response, logs, handler } = await request(
      await widgetToken("program-a"),
    );
    expect(response.json()).toEqual({ ok: true });
    expect(response.statusCode).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
    expect(logs).toEqual([]);
  });
});
