import { apiErrorDetails } from "@refref/api-contracts";
import { withoutSql } from "@refref/utils";
import { z } from "zod";

/**
 * The log form of a failure cause: its class, its code, and its trimmed
 * message, with secret-like values and personal data replaced. Core's Pino
 * logger applies it to each `cause` and `error` field, so a worker log line
 * says why work failed without its payload.
 *
 * A Drizzle query error holds its parameters. Zod 4 issues hold no input
 * values, but a path can hold a record key, so each message goes through
 * `redact`.
 */
export interface LoggedCause {
  type: string;
  /** A PostgreSQL SQLSTATE, a Node error code, or a `ReferralError` code. */
  code?: string;
  /** A numeric HTTP status, such as the `statusCode` of an HTTP error. */
  status?: number;
  retryable?: boolean;
  message?: string;
  cause?: LoggedCause;
  stack?: string;
}

const messageLimit = 300;
/**
 * Redaction reads at most this much of a message or stack. It keeps the
 * regular expressions linear in practice, and is larger than `messageLimit`
 * because redaction makes the text shorter.
 */
const redactLimit = 4096;
const stackLines = 12;
const causeDepth = 3;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Replaces values that can be credentials or personal data. */
export function redact(text: string) {
  return withoutSql(text)
    .slice(0, redactLimit)
    .replace(/\b(https?:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b(https?:\/\/[^\s?#"'<>]+)\?[^\s"'<>]*/gi, "$1?[redacted]")
    .replace(/[\w.%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b(Bearer|Basic|Token)\s+[\w.~+/=-]+/gi, "$1 [redacted]")
    .replace(
      /\b([\w-]*(?:key|token|secret|password|passwd|signature|cookie|authorization|credential)s?)(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,
      "$1$2[redacted]",
    )
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]")
    .replace(/\b(?:sk|rk|pk|whsec)_\w{8,}/g, "[redacted]")
    .replace(/[\w-]{32,}/g, (value) =>
      // Long opaque values: API keys, hex digests, base64url tokens.
      uuid.test(value) || !/\d/.test(value) ? value : "[redacted]",
    );
}

const clean = (text: string) => {
  const redacted = redact(text);
  return redacted.length > messageLimit
    ? `${redacted.slice(0, messageLimit)}…`
    : redacted;
};

const field = (value: object, key: string) =>
  (value as Record<string, unknown>)[key];

/** Zod 4: the path and message of each issue, never the input. */
function zodMessage(error: z.ZodError) {
  const details = apiErrorDetails(error);
  const lines = details
    .slice(0, 5)
    .map(({ path, message }) => `${path || "(root)"}: ${message}`);
  if (details.length > lines.length)
    lines.push(`and ${String(details.length - lines.length)} more`);
  return lines.join("; ");
}

/** Effect's `Cause.pretty` text of a queue failure holds the stack frames. */
const withoutFrames = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s+at\s/.test(line))
    .join("\n");

function summarize(cause: unknown, stack: boolean, depth: number): LoggedCause {
  if (typeof cause === "string")
    return {
      type: "string",
      message: clean(stack ? cause : withoutFrames(cause)),
    };
  if (typeof cause !== "object" || cause === null)
    return { type: typeof cause };
  const name = field(cause, "name");
  const type =
    typeof name === "string" && name
      ? name
      : cause instanceof Error
        ? cause.constructor.name
        : "object";
  const logged: LoggedCause = { type };
  const code = field(cause, "code");
  if (typeof code === "string" && /^[\w.-]{1,64}$/.test(code))
    logged.code = code;
  const retryable = field(cause, "retryable");
  if (typeof retryable === "boolean") logged.retryable = retryable;
  const status = field(cause, "statusCode") ?? field(cause, "status");
  if (typeof status === "number") logged.status = status;
  // `ZodError.message` formats every issue, so it is not read.
  if (cause instanceof z.ZodError) logged.message = clean(zodMessage(cause));
  else {
    const message = field(cause, "message");
    if (typeof message === "string" && message) logged.message = clean(message);
  }
  const inner = field(cause, "cause");
  if (inner !== undefined && depth > 1)
    logged.cause = summarize(inner, stack, depth - 1);
  // V8 builds a stack only when it is read.
  if (stack && !(cause instanceof z.ZodError)) {
    const trace = field(cause, "stack");
    if (typeof trace === "string")
      logged.stack = redact(trace.split("\n", stackLines).join("\n"));
  }
  return logged;
}

/**
 * The log form of `cause`; `stack` adds its redacted stack. It never throws,
 * because a throwing serializer would throw out of a worker's catch handler.
 */
export function logCause(cause: unknown, stack: boolean): LoggedCause {
  try {
    return summarize(cause, stack, causeDepth);
  } catch {
    return { type: "unreadable" };
  }
}
