import { describe, expect, it } from "vitest";
import { z } from "zod";
import { logCause, redact } from "../src/log-cause.js";

const apiKey = `refref_live_${"a1B2c3D4e5F6g7H8".repeat(3)}`;

/** An error of an HTTP client, with a code and a retry flag. */
class UpstreamError extends Error {
  override name = "UpstreamError";
  readonly retryable: boolean;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.retryable = code === "unavailable";
  }
}

describe("logCause", () => {
  it("logs the class, code, retry flag, and message, without the stack", () => {
    expect(
      logCause(
        new UpstreamError(
          "authentication",
          "The endpoint answered 401: Unauthorized.",
        ),
        false,
      ),
    ).toEqual({
      type: "UpstreamError",
      code: "authentication",
      retryable: false,
      message: "The endpoint answered 401: Unauthorized.",
    });
  });

  it("adds a redacted stack only when asked", () => {
    const error = new UpstreamError("unavailable", `key ${apiKey}`);
    const logged = logCause(error, true);
    expect(logged.stack).toContain("UpstreamError: key [redacted]");
    expect(logged.stack).toContain("log-cause.test.ts");
    expect(logged.stack).not.toContain(apiKey);
  });

  it("redacts secret-like values and personal data in a message", () => {
    const message = [
      `The endpoint answered 401: it refused ${apiKey}`,
      "customer jane.doe+ref@example.com exists",
      "Authorization: Bearer abc.def-ghi",
      "password=hunter2 client_secret: s3cr3t",
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
      "at https://user:pw@api.example.com/v1/x?token=abc&email=a",
      "hash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    ].join("\n");
    const logged = logCause(new UpstreamError("rejected", message), false);
    for (const secret of [
      apiKey,
      "jane.doe",
      "abc.def-ghi",
      "hunter2",
      "s3cr3t",
      "eyJhbGciOiJIUzI1NiJ9",
      "user:pw",
      "token=abc",
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    ])
      expect(logged.message).not.toContain(secret);
    expect(logged.message).toContain("The endpoint answered 401");
    expect(logged.message).toContain("[email]");
  });

  it("keeps IDs and UUIDs that name the failed record", () => {
    const text =
      "No such record: usr_PxR7a1b2c3d4e5 in ptc_tz4a98xxat96iolcfwmz2nbq 0b2c3e9a-8f7d-4c6b-9a5e-1d2f3a4b5c6d";
    expect(redact(text)).toBe(text);
  });

  it("drops the parameters of a failed Drizzle query and keeps its PostgreSQL cause", () => {
    const pg = Object.assign(
      new Error('duplicate key value violates unique constraint "x"'),
      { name: "PostgresError", code: "23505", detail: "Key (email)=(a@b.co)" },
    );
    const logged = logCause(
      new Error(
        'Failed query: insert into "participant" values ($1, $2)\nparams: secret-value,jane@example.com',
        { cause: pg },
      ),
      false,
    );
    expect(logged.message).toBe(
      "Failed query (its SQL text and parameters are not logged)",
    );
    expect(logged.cause).toEqual({
      type: "PostgresError",
      code: "23505",
      message: 'duplicate key value violates unique constraint "x"',
    });
    expect(JSON.stringify(logged)).not.toContain("a@b.co");
  });

  it("logs the paths and messages of a Zod error, never its input", () => {
    const parsed = z
      .object({ email: z.email(), amount: z.number() })
      .safeParse({ email: "not-an-email-jane", amount: "secret-amount" });
    expect(parsed.success).toBe(false);
    const logged = logCause(parsed.error, true);
    expect(logged).toEqual({
      type: "ZodError",
      message:
        "email: Invalid email address; amount: Invalid input: expected number, received string",
    });
    expect(JSON.stringify(logged)).not.toContain("jane");
    expect(JSON.stringify(logged)).not.toContain("secret-amount");
  });

  it("keeps the stack of a wrapped cause only when asked", () => {
    const error = new Error("outer", { cause: new Error("inner") });
    expect(logCause(error, true).cause?.stack).toContain("Error: inner");
    expect(logCause(error, false).cause).toEqual({
      type: "Error",
      message: "inner",
    });
  });

  it("drops the SQL text of a failed query longer than the redaction limit", () => {
    const logged = logCause(
      new Error(
        `Failed query: insert into "t" values ${"($1),".repeat(2000)}\nparams: jane`,
      ),
      false,
    );
    expect(logged.message).toBe(
      "Failed query (its SQL text and parameters are not logged)",
    );
  });

  it("drops the stack frames of a Cause.pretty text without the stack", () => {
    const pretty =
      "Error: boom\n    at processRewardBatch (/app/queue.js:1:1)\n    at run (/app/worker.js:2:2)";
    expect(logCause(pretty, false)).toEqual({
      type: "string",
      message: "Error: boom",
    });
    expect(logCause(pretty, true).message).toContain("processRewardBatch");
  });

  it("never throws for a cause that cannot be read", () => {
    const cause = new Proxy(
      {},
      {
        get: () => {
          throw new Error("revoked");
        },
      },
    );
    expect(logCause(cause, true)).toEqual({ type: "unreadable" });
  });

  it("trims a long message", () => {
    const logged = logCause(new Error("x ".repeat(400)), false);
    expect(logged.message).toHaveLength(301);
  });

  it("summarizes values that are not errors", () => {
    expect(logCause("Error: lock", false)).toEqual({
      type: "string",
      message: "Error: lock",
    });
    expect(
      logCause(
        { name: "validation_error", message: "to a@b.co", statusCode: 422 },
        false,
      ),
    ).toEqual({
      type: "validation_error",
      status: 422,
      message: "to [email]",
    });
    expect(logCause(undefined, false)).toEqual({ type: "undefined" });
  });
});
