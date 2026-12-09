import type { FastifyInstance, FastifyRequest } from "fastify";
import fastifyRateLimit, {
  normalizeIP,
  type FastifyRateLimitStore,
} from "@fastify/rate-limit";
import { consumeRequestLimit, type DBType } from "@refref/coredb";

/** One request limit: at most `max` requests of a key in `windowMs`. */
export interface RequestLimit {
  max: number;
  windowMs: number;
}

/**
 * The part of a limit key that names the client: an IPv6
 * address counts by its /64, because one host can hold the whole /64, and an
 * IPv4 address counts by itself.
 */
export const clientAddressKey = (ip: string) => normalizeIP(ip);

/** The keys over their limit that one instance remembers at most. */
const maxRefusedKeys = 10_000;

/**
 * The `@fastify/rate-limit` store of the RefRef request limits: the
 * `request_limit` table, so every instance of core and `apps/api` shares the
 * counts. A key over its limit is refused from memory until its window ends,
 * with no database call, so a burst on one key never queues on its row and
 * holds the connections of other requests.
 */
function requestLimitStore(db: DBType) {
  /** The end of the window (epoch ms) of each key over its limit. */
  const refused = new Map<string, number>();
  return class RequestLimitStore implements FastifyRateLimitStore {
    incr(
      key: string,
      callback: (
        error: Error | null,
        result?: { current: number; ttl: number },
      ) => void,
      timeWindow: number,
      max: number,
    ) {
      const now = Date.now();
      const resetAt = refused.get(key);
      if (resetAt !== undefined) {
        if (resetAt > now)
          return callback(null, { current: max + 1, ttl: resetAt - now });
        refused.delete(key);
      }
      consumeRequestLimit(db, key, timeWindow).then(
        (count) => {
          if (count.current > max) {
            // The oldest entry goes first when the map is full.
            if (refused.size >= maxRefusedKeys)
              refused.delete(refused.keys().next().value ?? key);
            refused.set(key, now + count.ttl);
          }
          callback(null, count);
        },
        (error: unknown) =>
          callback(error instanceof Error ? error : new Error(String(error))),
      );
    }
    child() {
      return this;
    }
  };
}

/**
 * Limits each route of the scope that registers it. The limit runs
 * as the last preHandler of a route, after the authentication of the route,
 * so `limitOf` can read the key or the session of the request. It gives the
 * bucket key and the limit. A
 * limited request gets 429 `RATE_LIMIT_EXCEEDED` in the error envelope, from
 * the error handler, with `Retry-After` in seconds. A failure of the store
 * fails the request: a limit never opens silently.
 */
export async function registerRequestLimits(
  fastify: FastifyInstance,
  db: DBType,
  limitOf: (request: FastifyRequest) => RequestLimit & { key: string },
) {
  // The plugin asks for the key, then the max and the window, of a request.
  const limits = new WeakMap<FastifyRequest, RequestLimit>();
  const limitFor = (request: FastifyRequest) => {
    const limit = limits.get(request);
    if (!limit) throw new Error("The request limit has no key yet.");
    return limit;
  };
  await fastify.register(fastifyRateLimit, {
    hook: "preHandler",
    store: requestLimitStore(db),
    keyGenerator: (request) => {
      const limit = limitOf(request);
      limits.set(request, limit);
      return limit.key;
    },
    max: (request) => limitFor(request).max,
    timeWindow: (request) => limitFor(request).windowMs,
    addHeaders: {
      "x-ratelimit-limit": false,
      "x-ratelimit-remaining": false,
      "x-ratelimit-reset": false,
      "retry-after": true,
    },
    addHeadersOnExceeding: {
      "x-ratelimit-limit": false,
      "x-ratelimit-remaining": false,
      "x-ratelimit-reset": false,
    },
    errorResponseBuilder: (_request, { statusCode, after }) =>
      Object.assign(new Error(`Too many requests. Try again in ${after}.`), {
        statusCode,
      }),
  });
}
