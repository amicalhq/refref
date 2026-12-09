import { schema } from "@refref/coredb";
import { allowedDestination, landingPageOf } from "@refref/types";
import { and, eq } from "drizzle-orm";
import { fail, type Transaction } from "./service.js";

type Queryable = Pick<Transaction, "select">;

/**
 * The origins of a link destination or a `to` deep link of a code's Program:
 * the Project's website (`project.url`) and the Program landing page.
 * Only these hosts run the Project's landing script, and only a page there
 * receives the referral handoff.
 */
async function destinationOrigins(
  tx: Queryable,
  projectId: string,
  programId: string,
) {
  const [row] = await tx
    .select({ url: schema.project.url, config: schema.program.config })
    .from(schema.program)
    .innerJoin(schema.project, eq(schema.project.id, schema.program.projectId))
    .where(
      and(
        eq(schema.program.projectId, projectId),
        eq(schema.program.id, programId),
      ),
    );
  if (!row) return [];
  const origins = new Set<string>();
  for (const page of [row.url, landingPageOf(row.config)])
    if (page && URL.canParse(page)) origins.add(new URL(page).origin);
  return [...origins];
}

/**
 * The destination of a link write: null or absent stays so; any other value
 * must be a page of the Project (`destinationOrigins`), else `invalid`.
 */
export async function checkedDestination(
  tx: Queryable,
  projectId: string,
  programId: string,
  destinationUrl: string | null | undefined,
) {
  if (destinationUrl === null || destinationUrl === undefined)
    return destinationUrl;
  const allowed = allowedDestination(
    destinationUrl,
    await destinationOrigins(tx, projectId, programId),
  );
  if (!allowed)
    fail(
      "invalid",
      "The destination must be a page of the website or the landing page of the program.",
      [
        {
          path: "destinationUrl",
          message: "Use a page of the website or the landing page.",
        },
      ],
    );
  return allowed;
}

/**
 * The page of an arrival: the first candidate that is a page of the
 * Project, in order (the `to` deep link, then the link destination), or
 * null for the usual landing page. A candidate on another host is ignored,
 * so the redirect service is never an open redirect.
 */
export async function arrivalDestination(
  tx: Queryable,
  projectId: string,
  programId: string,
  candidates: readonly (string | null | undefined)[],
) {
  const present = candidates.filter((value) => typeof value === "string");
  if (present.length === 0) return null;
  const origins = await destinationOrigins(tx, projectId, programId);
  for (const candidate of present) {
    const allowed = allowedDestination(candidate, origins);
    if (allowed) return allowed;
  }
  return null;
}
