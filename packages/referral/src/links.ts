import { consoleContracts } from "@refref/api-contracts/apps/v1";
import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { checkedDestination } from "./link-destinations.js";
import { lockProgramParticipant } from "./participants.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";
import { hasPostgresCode } from "./transaction-retry.js";

/*
 * The Console reads and edits of vanity links. A link names one referral
 * code, and its slug is unique in the Project; it never changes its code. A
 * click through a link records the link on its touch (`createTouch`), so its
 * clicks are the accepted arrivals through it.
 */

const projectScope = { projectId: referralIdentifierSchema };
const pageSize = 50;
const consoleListSchema = z.strictObject({
  ...projectScope,
  offset: z.int().min(0).default(0),
});
const consoleUpdateSchema =
  consoleContracts["links.update"].request.safeExtend(projectScope);

type LinkRow = typeof schema.referralLink.$inferSelect;

/** The click touches of each link, by link ID. */
async function linkClicks(
  tx: Transaction,
  projectId: string,
  linkIds: readonly string[],
) {
  if (linkIds.length === 0) return new Map<string, number>();
  const rows = await tx
    .select({ linkId: schema.touch.referralLinkId, clicks: count() })
    .from(schema.touch)
    .where(
      and(
        eq(schema.touch.projectId, projectId),
        inArray(schema.touch.referralLinkId, [...linkIds]),
      ),
    )
    .groupBy(schema.touch.referralLinkId);
  return new Map(
    rows.flatMap(({ linkId, clicks }) => (linkId ? [[linkId, clicks]] : [])),
  );
}

/**
 * A new slug and destination of a link, under the Program lock of the code
 * owner. A slug of another link is a `conflict`.
 */
async function writeLink(
  tx: Transaction,
  link: LinkRow,
  programId: string,
  change: { slug?: string; destinationUrl?: string | null },
) {
  const destinationUrl = await checkedDestination(
    tx,
    link.projectId,
    programId,
    change.destinationUrl,
  );
  const [row] = await tx
    .update(schema.referralLink)
    // An absent field keeps its value: Drizzle leaves out undefined.
    .set({ slug: change.slug, destinationUrl, updatedAt: new Date() })
    .where(
      and(
        eq(schema.referralLink.projectId, link.projectId),
        eq(schema.referralLink.id, link.id),
      ),
    )
    .returning()
    .catch((error: unknown) => {
      if (hasPostgresCode(error, ["23505"], "referral_link_slug_unique"))
        fail("conflict", "This slug is taken. Choose another one.", [
          { path: "slug", message: "This slug is taken." },
        ]);
      throw error;
    });
  if (!row) throw new Error("Link update returned no row.");
  return row;
}

/** A link of the Project with its code, locked for an edit, or `not_found`. */
async function lockedLink(tx: Transaction, projectId: string, linkId: string) {
  const [found] = await linkWithCode(tx, linkId, projectId);
  if (!found) fail("not_found", "Link not found.");
  await lockProgramParticipant(tx, projectId, found.code.participantId);
  // The link row after the lock: another edit may have changed its slug or
  // page. A link never changes its code.
  const [link] = await tx
    .select()
    .from(schema.referralLink)
    .where(
      and(
        eq(schema.referralLink.projectId, projectId),
        eq(schema.referralLink.id, linkId),
      ),
    );
  if (!link) fail("not_found", "Link not found.");
  return { link, code: found.code };
}

/** A link and its code, in `projectId` when given. */
const linkWithCode = (tx: Transaction, linkId: string, projectId?: string) =>
  tx
    .select({ link: schema.referralLink, code: schema.referralCode })
    .from(schema.referralLink)
    .innerJoin(
      schema.referralCode,
      and(
        eq(schema.referralCode.projectId, schema.referralLink.projectId),
        eq(schema.referralCode.id, schema.referralLink.refCodeId),
      ),
    )
    .where(
      and(
        eq(schema.referralLink.id, linkId),
        projectId ? eq(schema.referralLink.projectId, projectId) : undefined,
      ),
    );

/** A Console link row: the link, its code, owner, Program, and clicks. */
async function consoleRows(
  tx: Transaction,
  projectId: string,
  where: ReturnType<typeof and>,
  offset = 0,
) {
  const rows = await tx
    .select({
      link: schema.referralLink,
      refCode: schema.referralCode.code,
      programId: schema.referralCode.programId,
      programName: schema.program.name,
      participantId: schema.participant.id,
      participantName: schema.participant.name,
      participantExternalId: schema.participant.externalId,
    })
    .from(schema.referralLink)
    .innerJoin(
      schema.referralCode,
      and(
        eq(schema.referralCode.projectId, schema.referralLink.projectId),
        eq(schema.referralCode.id, schema.referralLink.refCodeId),
      ),
    )
    .innerJoin(
      schema.program,
      and(
        eq(schema.program.projectId, schema.referralCode.projectId),
        eq(schema.program.id, schema.referralCode.programId),
      ),
    )
    .innerJoin(
      schema.participant,
      and(
        eq(schema.participant.projectId, schema.referralCode.projectId),
        eq(schema.participant.id, schema.referralCode.participantId),
      ),
    )
    .where(and(eq(schema.referralLink.projectId, projectId), where))
    .orderBy(desc(schema.referralLink.createdAt), desc(schema.referralLink.id))
    .limit(pageSize)
    .offset(offset);
  const clicks = await linkClicks(
    tx,
    projectId,
    rows.map(({ link }) => link.id),
  );
  return rows.map(({ link, ...row }) => ({
    ...row,
    id: link.id,
    createdAt: link.createdAt,
    slug: link.slug,
    destinationUrl: link.destinationUrl,
    refCodeId: link.refCodeId,
    clicks: clicks.get(link.id) ?? 0,
  }));
}

/** `links.getAll`: a page of the vanity links of the Project, newest first. */
export function listLinks(principal: Principal, input: unknown) {
  return operation(consoleListSchema, principal, input, (tx, body) =>
    consoleRows(tx, body.projectId, undefined, body.offset),
  );
}

/** `links.update`: a new slug or destination of a link of the Project. */
export function updateLink(principal: Principal, input: unknown) {
  return operation(consoleUpdateSchema, principal, input, async (tx, body) => {
    const { link, code } = await lockedLink(tx, body.projectId, body.linkId);
    await writeLink(tx, link, code.programId, body);
    const [row] = await consoleRows(
      tx,
      body.projectId,
      eq(schema.referralLink.id, link.id),
    );
    if (!row) throw new Error("The updated link has no row.");
    return row;
  });
}
