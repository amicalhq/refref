import type { FastifyRequest, FastifyServerOptions } from "fastify";

/** The levels of the Fastify (pino) logger, for a `LOG_LEVEL` variable. */
export const logLevels = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as const;
export type LogLevel = (typeof logLevels)[number];

/**
 * The request of a log line: the method and the path without its query
 * string, because a query string can carry a token, such as the token of a
 * verification link.
 */
export const serializeRequest = (request: FastifyRequest) => ({
  method: request.method,
  url: request.url.split("?", 1)[0],
});

/** The Fastify (pino) logger options of a server. */
export function loggerOptions(level: LogLevel): FastifyServerOptions["logger"] {
  return { level, serializers: { req: serializeRequest } };
}
