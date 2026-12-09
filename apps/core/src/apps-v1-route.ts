import type { FastifyReply, FastifyRequest } from "fastify";
import { Effect } from "effect";
import { z } from "zod";
import {
  appsV1ErrorSchema,
  pathParams,
  type AppsV1Contract,
} from "@refref/api-contracts/apps/v1";
import { Database } from "@refref/coredb/effect";
import type { ReferralError } from "@refref/referral";
import { sendAppsV1ReferralError } from "@refref/utils";

/** The Fastify types of an `/apps/v1` route of a contract. */
export type AppsV1RouteTypes = {
  Params: Record<string, string>;
  Querystring: Record<string, unknown>;
  Body: Record<string, unknown>;
};

/**
 * The route schemas of an `/apps/v1` operation, from its contract: each path
 * parameter in `params`, the other fields of the request in
 * the query string of a GET request or in the JSON body of another request,
 * the response for 200, and the `/apps/v1` error body for every other status.
 * A scope parameter, which the guard of the scope reads, is a string; each
 * other path parameter is a field of the request.
 */
export function appsV1RouteSchema(
  method: string,
  path: string,
  contract: AppsV1Contract,
  scopeParams: ReadonlySet<string>,
) {
  const requestSchema: z.ZodObject<z.core.$ZodShape> = contract.request;
  const params = pathParams(path);
  const pathFields = params.filter((name) => !scopeParams.has(name));
  return {
    params: z.strictObject(
      Object.fromEntries(
        params.map((name) => [
          name,
          scopeParams.has(name) ? z.string() : requestSchema.shape[name],
        ]),
      ),
    ),
    // `omit` throws for a request with a refinement, which it would not
    // keep. Only requests without path fields have one.
    [method === "GET" ? "querystring" : "body"]:
      pathFields.length > 0
        ? requestSchema.omit(
            Object.fromEntries(pathFields.map((name) => [name, true] as const)),
          )
        : requestSchema,
    response: { 200: contract.response, default: appsV1ErrorSchema },
  };
}

/**
 * The request of an `/apps/v1` route for its service: the query string of a
 * GET request or the JSON body of another request, with each path parameter
 * that is not a scope parameter. The guard of the scope reads the scope
 * parameters, so they are not request fields.
 */
export function appsV1Request(
  request: Pick<FastifyRequest<AppsV1RouteTypes>, "params" | "query" | "body">,
  method: string,
  scopeParams: ReadonlySet<string>,
) {
  const pathValues = Object.fromEntries(
    Object.entries(request.params).filter(([name]) => !scopeParams.has(name)),
  );
  return {
    ...(method === "GET" ? request.query : request.body),
    ...pathValues,
  };
}

/**
 * Runs the service of an `/apps/v1` route with the database of the request
 * and sends its result, which the response serializer sends in its wire
 * form. A `ReferralError` becomes the error envelope; a defect rejects, and
 * the error handler answers 500 with no detail.
 */
export async function sendServiceResult<A>(
  request: FastifyRequest,
  reply: FastifyReply,
  service: Effect.Effect<A, ReferralError, Database>,
) {
  const result = await runService(request, service);
  if (!result.ok) return sendAppsV1ReferralError(reply, result.error);
  return reply.send(result.value);
}

/**
 * Runs the service of an `/apps/v1` route with the database of the request:
 * its value, or its failure for the error envelope. A defect rejects.
 */
export function runService<A, E>(
  request: FastifyRequest,
  service: Effect.Effect<A, E, Database>,
) {
  return Effect.runPromise(
    service.pipe(
      Effect.provideService(Database, request.db),
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
    ),
  );
}
