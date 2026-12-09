import { createHash } from "node:crypto";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import type { ProjectEnvironment, SystemPrincipal } from "@refref/types";
import { apiErrorDetails, type ApiErrorDetail } from "@refref/api-contracts";
import { and, eq, sql } from "drizzle-orm";
import { Data, Effect } from "effect";
import { runTransaction } from "./transaction-retry.js";
import type { z } from "zod";

/**
 * The authenticated actor. A request body never supplies it. An API key
 * reaches only the Projects of its environment.
 */
export type Principal = { workspaceId: string } & (
  | { kind: "user"; id: string }
  | {
      kind: "api_key";
      id: string;
      environment: ProjectEnvironment;
      /** The Projects of the key; absent is every Project of its environment. */
      projectIds?: readonly string[];
    }
  | { kind: "system"; id: Exclude<SystemPrincipal, "seed" | "webhook"> }
);

/**
 * The Projects that an API key limits the principal to, or undefined when it
 * reaches every Project of its Workspace.
 */
export function principalProjects(
  principal: Principal,
): readonly string[] | undefined {
  return principal.kind === "api_key" ? principal.projectIds : undefined;
}

/** The stored `<kind>:<id>` form of a principal. */
export function principalRef(principal: Principal): schema.PrincipalRef {
  return principal.kind === "system"
    ? `system:${principal.id}`
    : `${principal.kind}:${principal.id}`;
}

export type Transaction = Parameters<Parameters<DBType["transaction"]>[0]>[0];

/**
 * A service failure. The HTTP layer (`@refref/utils`) maps each code to an
 * API error code.
 */
export class ReferralError extends Data.TaggedError("ReferralError")<{
  code:
    | "invalid"
    | "not_found"
    | "forbidden"
    | "environment_mismatch"
    | "conflict"
    | "facts_conflict"
    | "unknown_event_type"
    | "rate_limited";
  message: string;
  details?: ApiErrorDetail[];
  /** A `rate_limited` failure: the seconds until a retry can pass. */
  retryAfter?: number;
}> {}

export function fail(
  code: ReferralError["code"],
  message: string,
  details?: ApiErrorDetail[],
): never {
  throw new ReferralError({ code, message, details });
}

export function parse<S extends z.ZodType>(
  contract: S,
  input: unknown,
): z.output<S> {
  const result = contract.safeParse(input);
  if (!result.success) {
    const details = apiErrorDetails(result.error);
    fail(
      "invalid",
      details.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
      details,
    );
  }
  return result.data;
}

/** Byte order of the UTF-8 encoding, independent of locale. */
export const binaryCompare = (left: string, right: string) =>
  Buffer.compare(Buffer.from(left), Buffer.from(right));

/** Stable object-key ordering; callers normalize order-insensitive arrays. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return item;
  });
}

export const fingerprint = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

export function sameFacts(actual: string, expected: string) {
  if (actual !== expected)
    fail(
      "facts_conflict",
      "The operation key already identifies different accepted facts.",
    );
}

/**
 * The `ReferralError` of a failure: a `ReferralError` as it is, and a
 * database constraint violation as `conflict` or `invalid`. Any other error
 * is a defect and is thrown again.
 */
export function knownFailure(error: unknown): ReferralError {
  if (error instanceof ReferralError) return error;
  let cause = error;
  while (cause instanceof Error) {
    if ("code" in cause) {
      if (["23505", "23P01"].includes(String(cause.code)))
        return new ReferralError({
          code: "conflict",
          message:
            "The identity or operation already exists with conflicting facts.",
        });
      if (["23503", "23514", "22000"].includes(String(cause.code)))
        return new ReferralError({
          code: "invalid",
          message: "The record violates an ownership or data constraint.",
        });
    }
    cause = cause.cause;
  }
  // Unknown database errors are defects, not misleading caller validation
  // errors.
  throw error;
}

function databaseTransaction<A>(
  work: (tx: Transaction) => Promise<A>,
  options?: Parameters<DBType["transaction"]>[1],
) {
  return Database.use((db) =>
    Effect.tryPromise({
      try: () => runTransaction(db, work, options),
      catch: knownFailure,
    }),
  );
}

/** The message of an `environment_mismatch` error. */
export const environmentMismatch = (keyEnvironment: ProjectEnvironment) =>
  keyEnvironment === "live"
    ? "A Live API key cannot access a Sandbox Project. Use a Sandbox API key."
    : "A Sandbox API key cannot access a Live Project. Use a Live API key.";

export function transaction<A>(
  principal: Principal,
  projectId: string,
  work: (tx: Transaction) => Promise<A>,
  options?: Parameters<DBType["transaction"]>[1],
) {
  return databaseTransaction(async (tx) => {
    const [project] = await tx
      .select({ environment: schema.project.environment })
      .from(schema.project)
      .where(
        and(
          eq(schema.project.id, projectId),
          eq(schema.project.workspaceId, principal.workspaceId),
        ),
      );
    // A Project outside the Projects of the key is not found.
    if (
      !project ||
      !principal.id ||
      principalProjects(principal)?.includes(projectId) === false
    )
      fail("not_found", "Project not found.");
    if (
      principal.kind === "api_key" &&
      principal.environment !== project.environment
    )
      fail("environment_mismatch", environmentMismatch(principal.environment));
    return work(tx);
  }, options);
}

export function operation<S extends z.ZodType<{ projectId: string }>, A>(
  contract: S,
  principal: Principal,
  input: unknown,
  work: (tx: Transaction, body: z.output<S>) => Promise<A>,
  options?: Parameters<DBType["transaction"]>[1],
) {
  return Effect.flatMap(
    Effect.try({ try: () => parse(contract, input), catch: knownFailure }),
    (body) =>
      transaction(principal, body.projectId, (tx) => work(tx, body), options),
  );
}

/**
 * Like `operation`, for an input that carries its own credential, such as the
 * handoff token of a capture. There is no principal: the work
 * finds the Project from the credential and checks it.
 */
export function credentialOperation<S extends z.ZodType, A>(
  contract: S,
  input: unknown,
  work: (tx: Transaction, body: z.output<S>) => Promise<A>,
) {
  return Effect.flatMap(
    Effect.try({ try: () => parse(contract, input), catch: knownFailure }),
    (body) => databaseTransaction((tx) => work(tx, body)),
  );
}

/** Like `operation`, for work in the principal's Workspace before a Project exists. */
export function workspaceOperation<S extends z.ZodType, A>(
  contract: S,
  principal: Principal,
  input: unknown,
  work: (tx: Transaction, body: z.output<S>) => Promise<A>,
) {
  return Effect.flatMap(
    Effect.try({ try: () => parse(contract, input), catch: knownFailure }),
    (body) =>
      databaseTransaction(async (tx) => {
        const [workspace] = await tx
          .select({ id: schema.workspace.id })
          .from(schema.workspace)
          .where(eq(schema.workspace.id, principal.workspaceId));
        if (!workspace || !principal.id)
          fail("not_found", "Workspace not found.");
        return work(tx, body);
      }),
  );
}

export type SourceNamespace = typeof schema.sourceNamespace.$inferSelect;

/** The business key of a Project's API source. */
export const apiSourceKey = { provider: "api", accountKey: "default" } as const;

/**
 * The source of the facts that the Project's backend sends through the API.
 * RefRef creates it at its first use, dated at the creation
 * of the Project, so a signup from before the Project predates its source.
 * The caller's `transaction()` has checked the Project.
 */
export async function apiSource(
  tx: Transaction,
  projectId: string,
): Promise<SourceNamespace> {
  const source = { projectId, ...apiSourceKey };
  const find = async () =>
    (
      await tx
        .select()
        .from(schema.sourceNamespace)
        .where(
          and(
            eq(schema.sourceNamespace.projectId, projectId),
            eq(schema.sourceNamespace.provider, source.provider),
            eq(schema.sourceNamespace.accountKey, source.accountKey),
          ),
        )
    )[0];
  const found = await find();
  if (found) return found;
  await tx
    .insert(schema.sourceNamespace)
    .values({
      ...source,
      // `project.created_at` has no time zone: `now()` wrote it in the time
      // zone of the session. The database reads it in that time zone, and
      // keeps its microseconds.
      createdAt: sql`(SELECT ${schema.project.createdAt}::timestamptz FROM ${schema.project} WHERE ${schema.project.id} = ${projectId})`,
    })
    .onConflictDoNothing({
      target: [
        schema.sourceNamespace.projectId,
        schema.sourceNamespace.provider,
        schema.sourceNamespace.accountKey,
      ],
    });
  const created = await find();
  if (!created) throw new Error("API source not found");
  return created;
}

/**
 * The next attempt after an attempt that had `attemptCount` (n) earlier
 * attempts: 2^n seconds later. The wait is 1 second after the first attempt
 * and doubles up to a cap of one hour after the 13th and later attempts. A
 * wake can make an item due earlier.
 */
export function retryAt(now: Date, attemptCount: number) {
  return new Date(
    now.getTime() + Math.min(3_600_000, 1000 * 2 ** Math.min(attemptCount, 12)),
  );
}
