import { STATUS_CODES } from "node:http";
import type { Socket } from "node:net";
import type {
  ConnectionError,
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  FastifyServerOptions,
} from "fastify";
import fp from "fastify-plugin";
import {
  apiErrorStatus,
  type ApiBaseErrorCode,
  type ApiErrorCode,
  type ApiErrorDetail,
} from "@refref/api-contracts";
import type { AppsV1ErrorCode } from "@refref/api-contracts/apps/v1";
import type { V1ErrorCode } from "@refref/api-contracts/v1";
import { createId } from "@refref/id";

type ErrorSender<Code extends ApiErrorCode> = (
  reply: FastifyReply,
  code: Code,
  message: string,
  options?: { details?: ApiErrorDetail[]; status?: number },
) => FastifyReply;

/**
 * Sends the one API error body,
 * `{ error: { code, message, details?, requestId? } }`. The
 * status is `apiErrorStatus[code]` unless the call gives `status`.
 */
const send: ErrorSender<ApiErrorCode> = (
  reply,
  code,
  message,
  { details, status = apiErrorStatus[code] } = {},
) =>
  reply
    .code(status)
    .send({ error: { code, message, details, requestId: reply.request.id } });

/** Sends an error of the product API `/v1` or of the redirect service. */
export const sendV1Error: ErrorSender<V1ErrorCode> = send;
/** Sends an error of the Console API `/apps/v1` of core. */
export const sendAppsV1Error: ErrorSender<AppsV1ErrorCode> = send;
/** The shared handlers send only the base codes, which each namespace has. */
const sendSharedError: ErrorSender<ApiBaseErrorCode> = send;

/** The code of each `ReferralError` code of `@refref/referral` on `/v1`. */
const v1ReferralCodes = {
  invalid: "INVALID_REQUEST",
  not_found: "NOT_FOUND",
  forbidden: "FORBIDDEN",
  environment_mismatch: "ENVIRONMENT_MISMATCH",
  conflict: "CONFLICT",
  facts_conflict: "FACTS_CONFLICT",
  unknown_event_type: "UNKNOWN_EVENT_TYPE",
  rate_limited: "RATE_LIMIT_EXCEEDED",
} as const satisfies Record<string, V1ErrorCode>;
type ReferralErrorCode = keyof typeof v1ReferralCodes;

/**
 * The code of each `ReferralError` code on `/apps/v1`. A Console service
 * sends no fact failure; each of them gets the code with the same status.
 */
const appsV1ReferralCodes = {
  ...v1ReferralCodes,
  facts_conflict: "CONFLICT",
  unknown_event_type: "INVALID_REQUEST",
} as const satisfies Record<ReferralErrorCode, AppsV1ErrorCode>;

/**
 * A `ReferralError` of `@refref/referral`. Only a failed service contract
 * gives `details`, so an `invalid` failure with details is a
 * `VALIDATION_ERROR`.
 */
type ReferralFailure = {
  code: ReferralErrorCode;
  message: string;
  details?: ApiErrorDetail[];
  /** The seconds of `Retry-After` for a `rate_limited` failure. */
  retryAfter?: number;
};

const referralErrorSender =
  (codes: Record<ReferralErrorCode, ApiErrorCode>) =>
  (
    reply: FastifyReply,
    { code, message, details, retryAfter }: ReferralFailure,
  ) =>
    send(
      retryAfter === undefined
        ? reply
        : reply.header("retry-after", String(retryAfter)),
      code === "invalid" && details ? "VALIDATION_ERROR" : codes[code],
      message,
      { details },
    );

/** Sends a `ReferralError` of a `/v1` or redirect service operation. */
export const sendV1ReferralError = referralErrorSender(v1ReferralCodes);
/** Sends a `ReferralError` of a Console operation. */
export const sendAppsV1ReferralError = referralErrorSender(appsV1ReferralCodes);

/** The properties of a database error that hold its SQL text or its values. */
const sqlProperties = new Set([
  "query",
  "parameters",
  "params",
  "args",
  "types",
]);
/** A Drizzle query failure gives its SQL text and its values in its message. */
const failedQuery = /Failed query: [\s\S]*?\nparams: [^\n]*/g;
/** Removes the SQL text and the parameters of a failed Drizzle query. */
export const withoutSql = (text: string) =>
  text.replace(
    failedQuery,
    "Failed query (its SQL text and parameters are not logged)",
  );

/**
 * A copy of an error for the log, under the `err` key that the Pino error
 * serializer reads, so the type, the message, the stack, and the other
 * fields stay. It leaves out the SQL text and the parameters of a database
 * error, in the error and in its causes: they can hold personal data or
 * secrets.
 */
function loggableError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error) || depth > 8) return error;
  const copy = Object.create(Object.getPrototypeOf(error) as object) as Record<
    string,
    unknown
  >;
  for (const [key, value] of Object.entries(error))
    if (!sqlProperties.has(key)) copy[key] = value;
  const field = (value: unknown) => ({
    value,
    writable: true,
    configurable: true,
  });
  Object.defineProperties(copy, {
    message: field(withoutSql(error.message)),
    stack: field(
      error.stack === undefined ? undefined : withoutSql(error.stack),
    ),
    ...(error.cause !== undefined && {
      cause: field(loggableError(error.cause, depth + 1)),
    }),
  });
  return copy;
}

function handleError(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const status = error.statusCode;
  const refused = status !== undefined && status >= 400 && status < 500;
  // A refused request is not a server failure.
  if (refused)
    request.log.info({ err: loggableError(error) }, "Request refused");
  else request.log.error({ err: loggableError(error) }, "Request failed");
  // A request that its route schema refuses. Each issue gets its dotted
  // input path, as `apiErrorDetails` gives it; the root path is "".
  if (error.code === "FST_ERR_VALIDATION" && error.validation)
    return sendSharedError(reply, "VALIDATION_ERROR", "Invalid request.", {
      details: error.validation.map(({ instancePath, message = "" }) => ({
        path: instancePath.split("/").slice(1).join("."),
        message,
      })),
    });
  if (status === 429)
    return sendSharedError(reply, "RATE_LIMIT_EXCEEDED", error.message);
  // Another Fastify 4xx error, such as a malformed JSON body, keeps its status.
  if (refused)
    return sendSharedError(reply, "INVALID_REQUEST", error.message, {
      status,
    });
  // A 5xx body never gives the internal message.
  return sendSharedError(
    reply,
    "INTERNAL_SERVER_ERROR",
    "Internal Server Error",
  );
}

/**
 * Answers an error that Node.js finds before Fastify makes a request, such as
 * a request that is not valid HTTP (400), a request timeout (408), or a header
 * section that is too large (431). Like the Fastify default, it writes the
 * response to the socket and closes the connection. There is no request, so
 * the body has no `requestId`.
 */
function clientErrorHandler(error: ConnectionError, socket: Socket) {
  if (error.code === "ECONNRESET" || socket.destroyed) return;
  const status =
    error.code === "ERR_HTTP_REQUEST_TIMEOUT"
      ? 408
      : error.code === "HPE_HEADER_OVERFLOW"
        ? 431
        : 400;
  const reason = STATUS_CODES[status] ?? "";
  const body = JSON.stringify({
    error: { code: "INVALID_REQUEST", message: reason },
  });
  if (socket.writable)
    socket.write(
      `HTTP/1.1 ${status} ${reason}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nContent-Type: application/json\r\n\r\n${body}`,
    );
  socket.destroy(error);
}

/**
 * Fastify server options for the errors that the error handler does not
 * receive: `frameworkErrors` for a malformed URL component (400) and a path
 * parameter that is too long (414), and `clientErrorHandler` for an error
 * before Fastify makes a request. `genReqId` gives each request an `rq_` ID
 * from `@refref/id`, which an error body gives as `requestId`.
 */
export const errorServerOptions = {
  // Fastify ignores the return value. `handleError` returns the reply for the
  // error handler.
  frameworkErrors: (error, request, reply) =>
    void handleError(error, request, reply),
  clientErrorHandler,
  genReqId: () => createId("request"),
} satisfies FastifyServerOptions;

/**
 * The not-found handler of `errorsPlugin`: 404 `NOT_FOUND`. A prefix scope
 * with its own not-found handler, such as `/apps/v1` of core, registers it.
 */
export const notFoundHandler = (
  _request: FastifyRequest,
  reply: FastifyReply,
) => sendSharedError(reply, "NOT_FOUND", "Route not found.");

/** Installs the error and not-found handlers that send the API error body. */
const errorsPlugin = async (fastify: FastifyInstance) => {
  fastify.setErrorHandler<FastifyError>(handleError);
  fastify.setNotFoundHandler(notFoundHandler);
};

export default fp(errorsPlugin, {
  name: "errors-plugin",
});
