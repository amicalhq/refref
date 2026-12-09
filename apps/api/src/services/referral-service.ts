import type { FastifyReply, FastifyRequest } from "fastify";
import { Effect } from "effect";
import { Database } from "@refref/coredb/effect";
import type { Principal, ReferralError } from "@refref/referral";
import { sendV1ReferralError } from "@refref/utils";

/** A shared `@refref/referral` operation. */
export type ReferralService<A> = (
  principal: Principal,
  input: unknown,
) => Effect.Effect<A, ReferralError, Database>;

/**
 * Runs a shared `@refref/referral` effect with the Database of the request.
 * It sends a `ReferralError` as its `/v1` error and returns
 * undefined; otherwise it returns the value for the route to send.
 */
export async function runReferralEffect<A extends object>(
  request: FastifyRequest,
  reply: FastifyReply,
  effect: Effect.Effect<A, ReferralError, Database>,
): Promise<A | undefined> {
  return Effect.runPromise(
    effect.pipe(
      Effect.provideService(Database, request.db),
      Effect.match({
        onFailure: (error) => {
          sendV1ReferralError(reply, error);
          return undefined;
        },
        onSuccess: (value) => value,
      }),
    ),
  );
}

/** Runs a shared `@refref/referral` service for the principal. */
export const runReferralService = <A extends object>(
  request: FastifyRequest,
  reply: FastifyReply,
  principal: Principal,
  service: ReferralService<A>,
  input: unknown,
) => runReferralEffect(request, reply, service(principal, input));
