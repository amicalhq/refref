import { afterEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { DrizzleQueryError } from "drizzle-orm";
import { z } from "zod";
import { errorServerOptions, errorsPlugin } from "@refref/utils";

/**
 * The error log of `errorsPlugin` of `@refref/utils`: each failure is logged
 * under `err`, the key of the Pino error serializer, with its type, message,
 * and stack, and without the SQL text and the parameters of a database error.
 */
const logLine = z.object({
  level: z.number(),
  msg: z.string(),
  err: z
    .object({ type: z.string(), message: z.string(), stack: z.string() })
    .loose(),
});

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
});

async function logOf(failure: () => never, url = "/fail") {
  const lines: string[] = [];
  app = Fastify({
    ...errorServerOptions,
    logger: { level: "info", stream: { write: (line) => lines.push(line) } },
  });
  await app.register(errorsPlugin);
  app.get("/fail", () => failure());
  app.post(
    "/body",
    { schema: { body: { type: "object", required: ["name"] } } },
    () => ({ ok: true }),
  );
  await app.inject(
    url === "/body"
      ? { method: "POST", url, payload: {} }
      : { method: "GET", url },
  );
  const line = lines
    .map((text) => JSON.parse(text) as unknown)
    .find((entry) => logLine.safeParse(entry).success);
  return { line: logLine.parse(line), text: lines.join("") };
}

describe("error log", () => {
  it("keeps the type, message, and stack of a failure under err", async () => {
    const { line } = await logOf(() => {
      throw new RangeError("The ledger does not balance.");
    });
    expect(line).toMatchObject({
      level: 50,
      msg: "Request failed",
      err: { type: "RangeError", message: "The ledger does not balance." },
    });
    expect(line.err.stack).toContain(
      "RangeError: The ledger does not balance.",
    );
    expect(line.err.stack).toContain("error-log.test");
  });

  it("logs no SQL text or parameters of a database error or its cause", async () => {
    const cause = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "participant_external_unique"',
      ),
      {
        code: "23505",
        constraint_name: "participant_external_unique",
        // As postgres.js gives them in its debug mode.
        query: 'update "participant" set "external_id" = $1',
        parameters: ["ext_secret_42"],
      },
    );
    const { line, text } = await logOf(() => {
      throw new DrizzleQueryError(
        'update "participant" set "external_id" = $1 where "id" = $2',
        ["ext_secret_42", "ptc_1"],
        cause,
      );
    });
    expect(line.err).toMatchObject({
      type: "DrizzleQueryError",
      message: expect.stringContaining(
        "Failed query (its SQL text and parameters are not logged)",
      ) as unknown,
    });
    expect(line.err.message).toContain("participant_external_unique");
    expect(line.err.stack).toContain(
      "Failed query (its SQL text and parameters are not logged)",
    );
    expect(line.err.stack).toContain("error-log.test");
    for (const secret of ["ext_secret_42", "external_id", "set "])
      expect(text).not.toContain(secret);
    expect(line.err).not.toHaveProperty("query");
    expect(line.err).not.toHaveProperty("params");
  });

  it("logs a refused request under err at the info level", async () => {
    const { line } = await logOf(() => {
      throw new Error("unused");
    }, "/body");
    expect(line).toMatchObject({
      level: 30,
      msg: "Request refused",
      err: { message: "body must have required property 'name'" },
    });
  });
});
