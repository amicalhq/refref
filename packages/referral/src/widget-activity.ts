import { schema } from "@refref/coredb";
import {
  participantRefSchema,
  rewardCustomSchema,
  rewardDiscountSchema,
  widgetActivityQuerySchema,
  type WidgetReferral,
  type WidgetReward,
  type WidgetRewardsSummary,
} from "@refref/api-contracts/v1";
import {
  referralIdentifierSchema,
  type FulfillmentStatus,
  type WidgetRewardStatus,
} from "@refref/types";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { adjustedAmountSql, rewardLedger } from "./ledger.js";
import { participantByRef } from "./participants.js";
import { findProgram } from "./programs.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";

/**
 * The Rewards tab of the Widget: the referrals where the participant that
 * the Widget JWT names is the referrer, and the Rewards that credit it, in
 * the referral Program of the token. A miss of the participant gives empty
 * lists; the reads never create one. The API route builds the principal
 * `system:widget`, the Program with its Project, and the participant from
 * the token.
 */
const widgetActivitySchema = widgetActivityQuerySchema.extend({
  projectId: referralIdentifierSchema,
  programId: referralIdentifierSchema,
  participant: participantRefSchema,
});

type LedgerRow = Awaited<ReturnType<typeof rewardLedger>>[number];

/**
 * The Widget status of a fulfillment status: the operator delivers a Reward,
 * so a delivery that has not happened stays `pending` for the end user.
 */
const statusOf: Record<FulfillmentStatus, WidgetRewardStatus> = {
  pending: "pending",
  fulfilled: "completed",
  cancelled: "cancelled",
  revocation_pending: "cancelled",
  revoked: "cancelled",
};

/**
 * The Widget status of a Reward. A void and a refund to zero win over every
 * fulfillment state.
 */
export function widgetRewardStatus(row: {
  amountMinor: bigint | null;
  netAmountMinor: bigint | null;
  fulfillmentStatus: FulfillmentStatus;
  void: { id: string } | null;
}): WidgetRewardStatus {
  if (row.void) return "cancelled";
  if (row.amountMinor !== null && row.netAmountMinor === 0n) return "cancelled";
  return statusOf[row.fulfillmentStatus];
}

/** "Maya Rao" → "Maya R."; one word stays whole. */
export function shortName(name: string | null) {
  const words = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  const [first] = words;
  if (!first) return null;
  const last = words.length > 1 ? words.at(-1) : undefined;
  return last ? `${first} ${[...last][0]?.toUpperCase() ?? ""}.` : first;
}

/** The cursor of a list: its scope and the ID of the last item. */
const cursorPosition = z.strictObject({
  scope: z.string(),
  id: referralIdentifierSchema,
});

/** The Program and the participant of a read, or null for an unknown one. */
async function activityScope(
  tx: Transaction,
  body: z.output<typeof widgetActivitySchema>,
) {
  const program = await findProgram(tx, body.projectId, body.programId);
  // The Widget shows only a referral Program.
  if (program?.kind !== "referral") fail("not_found", "Program not found.");
  const participant = await participantByRef(
    tx,
    body.projectId,
    body.participant,
  );
  return participant ? { participantId: participant.id } : null;
}

/**
 * The keyset boundary of a page: the rows after the cursor's last item, by
 * (`createdAt` desc, `id` desc). It reads the time of the last item as text,
 * because a JS Date drops the microseconds of PostgreSQL.
 */
async function pageBoundary(
  tx: Transaction,
  table: typeof schema.referral | typeof schema.earnedReward,
  own: SQL | undefined,
  scope: string,
  cursor: string | undefined,
) {
  if (!cursor) return undefined;
  const position = decodeCursor(cursor, cursorPosition);
  if (position.scope !== scope) fail("invalid", "The cursor is not valid.");
  const [boundary] = await tx
    .select({ at: sql<string>`${table.createdAt}::text` })
    .from(table)
    .where(and(own, eq(table.id, position.id)));
  if (!boundary) fail("invalid", "The cursor is not valid.");
  return sql`(${table.createdAt}, ${table.id}) < (${boundary.at}::timestamptz, ${position.id})`;
}

/** The page and its `nextCursor`, from `limit + 1` rows. */
function page<T extends { id: string }>(
  rows: T[],
  limit: number,
  scope: string,
) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      rows.length > limit && last ? encodeCursor({ scope, id: last.id }) : null,
  };
}

/** The Rewards of the participant in the Program that are not voided. */
const activeRewards = (
  projectId: string,
  programId: string,
  participantId: string,
) =>
  and(
    eq(schema.earnedReward.projectId, projectId),
    eq(schema.earnedReward.programId, programId),
    eq(schema.earnedReward.beneficiaryParticipantId, participantId),
    isNull(schema.rewardVoid.id),
  );

/** The Rewards joined with their void, for the filter of `activeRewards`. */
const voidJoin = and(
  eq(schema.rewardVoid.projectId, schema.earnedReward.projectId),
  eq(schema.rewardVoid.rewardId, schema.earnedReward.id),
);

/**
 * The newest Reward of the participant in the Program that is not voided,
 * as an ISO string, or null. Widget init sends it for the new-Reward dot.
 */
export async function latestRewardAt(
  tx: Transaction,
  projectId: string,
  programId: string,
  participantId: string,
) {
  const [row] = await tx
    .select({ at: max(schema.earnedReward.createdAt) })
    .from(schema.earnedReward)
    .leftJoin(schema.rewardVoid, voidJoin)
    .where(activeRewards(projectId, programId, participantId));
  return row?.at?.toISOString() ?? null;
}

/**
 * `GET /v1/widget/referrals`: the referrals where the participant is the
 * referrer in the Program, newest first. The label is a short form of the
 * referee's name, unless the Program turned names off.
 */
export function widgetReferrals(principal: Principal, input: unknown) {
  return operation(widgetActivitySchema, principal, input, async (tx, body) => {
    const scope = await activityScope(tx, body);
    if (!scope) return { items: [], nextCursor: null };
    const { participantId } = scope;
    const referral = schema.referral;
    const own = and(
      eq(referral.projectId, body.projectId),
      eq(referral.programId, body.programId),
      eq(referral.referrerParticipantId, participantId),
    );
    const listScope = `${body.projectId}:${body.programId}:${participantId}:referrals`;
    const boundary = await pageBoundary(
      tx,
      referral,
      own,
      listScope,
      body.cursor,
    );
    const referee = schema.participant;
    const [rows, [program]] = await Promise.all([
      tx
        .select({
          id: referral.id,
          date: referral.bindingOccurredAt,
          refereeId: referral.refereeParticipantId,
          name: referee.name,
        })
        .from(referral)
        .innerJoin(
          referee,
          and(
            eq(referee.projectId, referral.projectId),
            eq(referee.id, referral.refereeParticipantId),
          ),
        )
        .where(and(own, boundary))
        .orderBy(desc(referral.createdAt), desc(referral.id))
        .limit(body.limit + 1),
      tx
        .select({ config: schema.program.config })
        .from(schema.program)
        .where(
          and(
            eq(schema.program.projectId, body.projectId),
            eq(schema.program.id, body.programId),
          ),
        ),
    ]);
    const listed = page(rows, body.limit, listScope);
    // The Rewards of the participant for each referee of the page.
    const reward = schema.earnedReward;
    const counts =
      listed.items.length === 0
        ? []
        : await tx
            .select({
              refereeId: reward.participantId,
              all: count(),
              active:
                sql<number>`count(*) FILTER (WHERE ${schema.rewardVoid.id} IS NULL)`.mapWith(
                  Number,
                ),
            })
            .from(reward)
            .leftJoin(schema.rewardVoid, voidJoin)
            .where(
              and(
                eq(reward.projectId, body.projectId),
                eq(reward.programId, body.programId),
                eq(reward.beneficiaryParticipantId, participantId),
                inArray(
                  reward.participantId,
                  listed.items.map((row) => row.refereeId),
                ),
              ),
            )
            .groupBy(reward.participantId);
    const countOf = new Map(counts.map((row) => [row.refereeId, row]));
    const names = program?.config?.widgetConfig.showRefereeNames !== false;
    return {
      items: listed.items.map((row): WidgetReferral => {
        const rewards = countOf.get(row.refereeId);
        const active = rewards?.active ?? 0;
        return {
          id: row.id,
          date: row.date.toISOString(),
          label: names ? shortName(row.name) : null,
          status: active > 0 ? "rewarded" : rewards ? "cancelled" : "joined",
          rewardCount: active,
        };
      }),
      nextCursor: listed.nextCursor,
    };
  });
}

/** A Reward of the participant, without a referee, Purchase, or void detail. */
function widgetReward(row: LedgerRow, referralId: string | null): WidgetReward {
  return {
    id: row.id,
    date: row.createdAt.toISOString(),
    role: row.beneficiaryRole === "referee" ? "referee" : "referrer",
    referralId,
    benefitKind: row.benefitKind,
    money:
      row.amountMinor === null ||
      row.currency === null ||
      row.currencyExponent === null
        ? null
        : {
            amountMinor: row.amountMinor.toString(),
            netAmountMinor: row.netAmountMinor.toString(),
            currency: row.currency,
            currencyExponent: row.currencyExponent,
          },
    discount:
      row.benefitKind === "discount"
        ? rewardDiscountSchema.parse(row.typedBenefitSnapshot)
        : null,
    custom:
      row.benefitKind === "custom"
        ? rewardCustomSchema.parse(row.typedBenefitSnapshot)
        : null,
    status: widgetRewardStatus(row),
  };
}

/** The totals of the first page of `widgetRewards`. */
async function rewardsSummary(
  tx: Transaction,
  projectId: string,
  programId: string,
  participantId: string,
): Promise<WidgetRewardsSummary> {
  const reward = schema.earnedReward;
  const referral = schema.referral;
  const active = activeRewards(projectId, programId, participantId);
  const [[totals], earned, [referrals]] = await Promise.all([
    tx
      .select({ rewardCount: count(), latest: max(reward.createdAt) })
      .from(reward)
      .leftJoin(schema.rewardVoid, voidJoin)
      .where(active),
    // The net amounts of the money Rewards, by currency.
    tx
      .select({
        currency: sql<string>`${reward.currency}`,
        currencyExponent: sql<number>`max(${reward.currencyExponent})`.mapWith(
          Number,
        ),
        netAmountMinor: sql<string>`sum(${adjustedAmountSql})::text`,
      })
      .from(reward)
      .leftJoin(schema.rewardVoid, voidJoin)
      .where(and(active, isNotNull(reward.amountMinor)))
      .groupBy(reward.currency)
      .orderBy(reward.currency),
    tx
      .select({ referralCount: count() })
      .from(referral)
      .leftJoin(
        schema.referralVoid,
        and(
          eq(schema.referralVoid.projectId, referral.projectId),
          eq(schema.referralVoid.referralId, referral.id),
        ),
      )
      .where(
        and(
          eq(referral.projectId, projectId),
          eq(referral.programId, programId),
          eq(referral.referrerParticipantId, participantId),
          // A voided referral is not counted.
          isNull(schema.referralVoid.id),
        ),
      ),
  ]);
  return {
    referralCount: referrals?.referralCount ?? 0,
    rewardCount: totals?.rewardCount ?? 0,
    earned,
    latestRewardAt: totals?.latest?.toISOString() ?? null,
  };
}

/**
 * `GET /v1/widget/rewards`: the Rewards that credit the participant in the
 * Program, as the referrer or as the referee, newest first, each with its
 * Widget status. The first page also has the summary.
 */
export function widgetRewards(principal: Principal, input: unknown) {
  return operation(widgetActivitySchema, principal, input, async (tx, body) => {
    const scope = await activityScope(tx, body);
    const empty = {
      summary: body.cursor
        ? null
        : {
            referralCount: 0,
            rewardCount: 0,
            earned: [],
            latestRewardAt: null,
          },
      items: [],
      nextCursor: null,
    };
    if (!scope) return empty;
    const { participantId } = scope;
    const reward = schema.earnedReward;
    const own = and(
      eq(reward.projectId, body.projectId),
      eq(reward.programId, body.programId),
      eq(reward.beneficiaryParticipantId, participantId),
    );
    const listScope = `${body.projectId}:${body.programId}:${participantId}:rewards`;
    const boundary = await pageBoundary(
      tx,
      reward,
      own,
      listScope,
      body.cursor,
    );
    const [rows, summary] = await Promise.all([
      rewardLedger(
        tx,
        body.projectId,
        and(
          eq(reward.programId, body.programId),
          eq(reward.beneficiaryParticipantId, participantId),
          boundary,
        ),
      )
        .orderBy(desc(reward.createdAt), desc(reward.id))
        .limit(body.limit + 1),
      body.cursor
        ? null
        : rewardsSummary(tx, body.projectId, body.programId, participantId),
    ]);
    const listed = page(rows, body.limit, listScope);
    // A referee has one referral in the Project (referral_referee_unique):
    // the referral of a Reward is the one of the participant of its Event.
    const refereeIds = [
      ...new Set(listed.items.map((row) => row.participantId)),
    ];
    const referrals =
      refereeIds.length === 0
        ? []
        : await tx
            .select({
              id: schema.referral.id,
              refereeId: schema.referral.refereeParticipantId,
            })
            .from(schema.referral)
            .where(
              and(
                eq(schema.referral.projectId, body.projectId),
                eq(schema.referral.programId, body.programId),
                inArray(schema.referral.refereeParticipantId, refereeIds),
              ),
            );
    const referralOf = new Map(referrals.map((row) => [row.refereeId, row.id]));
    return {
      summary,
      items: listed.items.map((row) =>
        widgetReward(row, referralOf.get(row.participantId) ?? null),
      ),
      nextCursor: listed.nextCursor,
    };
  });
}
