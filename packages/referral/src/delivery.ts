import { schema } from "@refref/coredb";
import {
  fulfillRewardSchema,
  getRewardSchema,
  listRewardsSchema,
  type PublicReward,
} from "@refref/api-contracts/v1";
import type { RewardEventType } from "@refref/types";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { CustomRewardSnapshot } from "./calculations.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { participantByRef } from "./participants.js";
import { serverNow } from "./programs.js";
import {
  fulfillmentStatusSql,
  ledgerDeliveryMethod,
  rewardLedger,
} from "./ledger.js";
import { lockFulfillment, transitionFulfillment } from "./fulfillment.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";
import { participantSummaries, recordWebhookEvent } from "./webhook-events.js";

type LedgerRow = Awaited<ReturnType<typeof rewardLedger>>[number];

const iso = (value: Date) => value.toISOString();
/**
 * Who made a statement, without internal IDs: a Console user (`console`),
 * an API key (`api`), or a webhook delivery (`webhook`).
 */
const source = (
  actor: string,
): NonNullable<PublicReward["fulfillment"]>["actor"] =>
  actor.startsWith("user:")
    ? "console"
    : actor.startsWith("api_key:")
      ? "api"
      : actor === "system:webhook"
        ? "webhook"
        : "system";
const statement = (row: LedgerRow["fulfillment"]) =>
  row && {
    id: row.id,
    externalReference: row.externalReference,
    occurredAt: iso(row.occurredAt),
    actor: source(row.actor),
  };

/**
 * The public form of `rewardLedger` rows, as `/v1`
 * and the reward events give them, in the order of `rows`.
 */
async function publicForm(
  tx: Transaction,
  projectId: string,
  rows: LedgerRow[],
): Promise<PublicReward[]> {
  if (rows.length === 0) return [];
  const [beneficiary, evaluations] = await Promise.all([
    participantSummaries(
      tx,
      projectId,
      rows.map((row) => row.beneficiaryParticipantId),
    ),
    tx
      .select({
        id: schema.rewardEvaluation.id,
        eventId: schema.rewardEvaluation.eventId,
      })
      .from(schema.rewardEvaluation)
      .where(
        and(
          eq(schema.rewardEvaluation.projectId, projectId),
          inArray(
            schema.rewardEvaluation.id,
            rows.map((row) => row.evaluationId),
          ),
        ),
      ),
  ]);
  const events = new Map(evaluations.map((row) => [row.id, row.eventId]));
  return rows.map((row) => {
    const eventId = events.get(row.evaluationId);
    if (!eventId || !row.delivery)
      throw new Error(
        "A Reward lost its evaluation or its fulfillment record.",
      );
    const snapshot = row.typedBenefitSnapshot;
    return {
      id: row.id,
      projectId: row.projectId,
      programId: row.programId,
      ruleId: row.ruleId,
      termsVersionId: row.termsVersionId,
      eventId,
      beneficiaryRole: row.beneficiaryRole,
      beneficiary: beneficiary(row.beneficiaryParticipantId),
      benefitKind: row.benefitKind,
      money:
        row.amountMinor === null
          ? null
          : {
              amountMinor: row.amountMinor.toString(),
              netAmountMinor: row.netAmountMinor.toString(),
              currency: row.currency!,
              currencyExponent: row.currencyExponent!,
            },
      discount:
        row.benefitKind === "discount"
          ? { rateBps: Number(snapshot?.rateBps) }
          : null,
      custom:
        row.benefitKind === "custom"
          ? (({ kind: _kind, ...custom }) => custom)(
              snapshot as CustomRewardSnapshot,
            )
          : null,
      earnedAt: iso(row.createdAt),
      fulfillmentStatus: row.fulfillmentStatus,
      fulfillment: statement(row.fulfillment),
      revocation: statement(row.revocation),
      delivery: {
        method: row.delivery.method,
        status: row.delivery.status,
        reason: row.delivery.reason,
      },
      void: row.void && {
        id: row.void.id,
        reasonCode: row.void.reasonCode,
        reason: row.void.reason,
        voidedAt: iso(row.void.voidedAt),
      },
    };
  });
}

/** One Reward in its public form, or `not_found`. */
async function publicReward(
  tx: Transaction,
  projectId: string,
  rewardId: string,
) {
  const rows = await rewardLedger(
    tx,
    projectId,
    eq(schema.earnedReward.id, rewardId),
  );
  const [reward] = await publicForm(tx, projectId, rows);
  if (!reward) fail("not_found", "Reward not found.");
  return reward;
}

/**
 * Appends a reward event in the transaction of its fact, with
 * the Reward as the fact left it.
 */
export async function recordRewardEvent(
  tx: Transaction,
  projectId: string,
  rewardId: string,
  type: RewardEventType,
) {
  const reward = await publicReward(tx, projectId, rewardId);
  return recordWebhookEvent(tx, projectId, type, rewardId, { reward });
}

// A Reward page ends at a Reward ID; its exact created_at (microseconds, which
// a JavaScript Date drops) comes from the database.
const rewardPosition = z.tuple([z.string().min(1)]);

/** `GET /v1/rewards`: a page of Rewards, newest first. */
export function listPublicRewards(principal: Principal, input: unknown) {
  return operation(listRewardsSchema, principal, input, async (tx, body) => {
    const reward = schema.earnedReward;
    const filters: (SQL | undefined)[] = [
      body.programId ? eq(reward.programId, body.programId) : undefined,
      body.benefitKind ? eq(reward.benefitKind, body.benefitKind) : undefined,
      body.fulfillmentStatus
        ? sql`${fulfillmentStatusSql} = ${body.fulfillmentStatus}`
        : undefined,
      body.deliveryMethod
        ? eq(ledgerDeliveryMethod, body.deliveryMethod)
        : undefined,
      body.beneficiaryParticipantId
        ? eq(reward.beneficiaryParticipantId, body.beneficiaryParticipantId)
        : undefined,
    ];
    if (body.beneficiaryExternalId !== undefined) {
      if (!body.beneficiaryKind)
        fail("invalid", "beneficiaryExternalId needs beneficiaryKind.");
      const beneficiary = await participantByRef(tx, body.projectId, {
        kind: body.beneficiaryKind,
        externalId: body.beneficiaryExternalId,
      });
      if (!beneficiary) return { rewards: [], next: null };
      filters.push(eq(reward.beneficiaryParticipantId, beneficiary.id));
    }
    if (body.after) {
      const [id] = decodeCursor(body.after, rewardPosition);
      // A cursor of a missing Reward would end the pages without a word.
      const [position] = await tx
        .select({ id: reward.id })
        .from(reward)
        .where(and(eq(reward.projectId, body.projectId), eq(reward.id, id)));
      if (!position) fail("invalid", "The cursor is not valid.");
      filters.push(
        sql`(${reward.createdAt}, ${reward.id}) < (SELECT created_at, id FROM earned_reward WHERE project_id = ${body.projectId} AND id = ${id})`,
      );
    }
    // One row more than the page tells whether a next page exists.
    const rows = await rewardLedger(tx, body.projectId, and(...filters))
      .orderBy(desc(reward.createdAt), desc(reward.id))
      .limit(body.limit + 1);
    const page = rows.slice(0, body.limit);
    const last = page.at(-1);
    return {
      rewards: await publicForm(tx, body.projectId, page),
      next: rows.length > body.limit && last ? encodeCursor([last.id]) : null,
    };
  });
}

/** `GET /v1/rewards/{rewardId}`. */
export function getPublicReward(principal: Principal, input: unknown) {
  return operation(getRewardSchema, principal, input, (tx, body) =>
    publicReward(tx, body.projectId, body.rewardId),
  );
}

type FulfillmentInput = {
  projectId: string;
  rewardId: string;
  externalReference?: string;
  occurredAt?: string;
};

/**
 * Records that the product granted a Reward (`fulfilled`) or took a voided
 * or fully refunded Reward back (`revoked`). The Reward ID is the
 * idempotency key: a repeat with the same facts, or any repeat of a
 * fulfillment that a webhook delivery recorded, returns the existing record;
 * other facts are a `conflict`. A void before the grant cancels the delivery,
 * and a cancelled record is final, so a later fulfillment is a `conflict`.
 */
async function recordFulfillment(
  tx: Transaction,
  actor: schema.PrincipalRef,
  body: FulfillmentInput,
  kind: "fulfilled" | "revoked",
) {
  // The Reward lock orders fulfillments with voids of the Reward.
  const [reward] = await tx
    .select({ id: schema.earnedReward.id })
    .from(schema.earnedReward)
    .where(
      and(
        eq(schema.earnedReward.projectId, body.projectId),
        eq(schema.earnedReward.id, body.rewardId),
      ),
    )
    .for("update");
  if (!reward) fail("not_found", "Reward not found.");
  const record = await lockFulfillment(tx, body.projectId, body.rewardId);
  const now = await serverNow(tx);
  const occurredAt = body.occurredAt ? new Date(body.occurredAt) : now;
  const reference = body.externalReference ?? null;
  const sameTime = (recorded: Date) =>
    body.occurredAt === undefined ||
    occurredAt.getTime() === recorded.getTime();
  if (kind === "fulfilled") {
    if (record.fulfilledAt) {
      if (
        record.fulfilledBy !== "system:webhook" &&
        (reference !== record.externalReference ||
          !sameTime(record.fulfilledAt))
      )
        fail("conflict", "The Reward is already fulfilled with other facts.");
      return;
    }
    if (record.status === "cancelled")
      fail(
        "conflict",
        "The Reward was voided before its grant, so its fulfillment is cancelled.",
      );
  } else {
    if (record.revokedAt) {
      if (
        reference !== record.revocationReference ||
        !sameTime(record.revokedAt)
      )
        fail("conflict", "The Reward is already revoked with other facts.");
      return;
    }
    if (record.status !== "revocation_pending")
      fail(
        "invalid",
        record.benefitKind === "cash"
          ? "A cash Reward is never revoked."
          : "Only a fulfilled Reward that was voided or fully refunded can be revoked.",
      );
  }
  if (occurredAt > now) fail("invalid", "occurredAt is in the future.");
  await transitionFulfillment(
    tx,
    {
      projectId: body.projectId,
      rewardId: body.rewardId,
      to: kind,
      actor,
      occurredAt,
      ...(kind === "fulfilled"
        ? { externalReference: body.externalReference }
        : { reference: body.externalReference }),
    },
    record,
  );
}

/**
 * Records the fulfillment that a 2xx to a `reward.earned` delivery gives on an
 * `on_delivery` endpoint. Only a pending or failed record of the method
 * `operator` takes it: a delivery never replaces a statement of the product,
 * and the operator records a `manual` grant by hand.
 */
export async function fulfillOnDelivery(
  tx: Transaction,
  projectId: string,
  rewardId: string,
  deliveryId: string,
) {
  // The Reward lock first, in the order of recordFulfillment, so an API
  // fulfillment of the same Reward waits instead of deadlocking.
  await tx
    .select({ id: schema.earnedReward.id })
    .from(schema.earnedReward)
    .where(
      and(
        eq(schema.earnedReward.projectId, projectId),
        eq(schema.earnedReward.id, rewardId),
      ),
    )
    .for("update");
  const record = await lockFulfillment(tx, projectId, rewardId);
  if (record.method !== "operator" || record.status !== "pending") return;
  await transitionFulfillment(
    tx,
    {
      projectId: projectId,
      rewardId: rewardId,
      to: "fulfilled",
      actor: "system:webhook",
      externalReference: deliveryId,
    },
    record,
  );
}

/** A fulfillment or a revocation, answered in the form of its caller. */
const fulfillmentOperation =
  <A>(
    kind: "fulfilled" | "revoked",
    answer: (
      tx: Transaction,
      projectId: string,
      rewardId: string,
    ) => Promise<A>,
  ) =>
  (principal: Principal, input: unknown) =>
    operation(fulfillRewardSchema, principal, input, async (tx, body) => {
      await recordFulfillment(tx, principalRef(principal), body, kind);
      return answer(tx, body.projectId, body.rewardId);
    });
/** One `rewardLedger` row, or `not_found`: the Console form of a Reward. */
async function ledgerRow(tx: Transaction, projectId: string, rewardId: string) {
  const [row] = await rewardLedger(
    tx,
    projectId,
    eq(schema.earnedReward.id, rewardId),
  );
  if (!row) fail("not_found", "Reward not found.");
  return row;
}

/** `POST /v1/rewards/{rewardId}/fulfillment`. */
export const fulfillReward = fulfillmentOperation("fulfilled", publicReward);
/** `POST /v1/rewards/{rewardId}/revocation`. */
export const revokeReward = fulfillmentOperation("revoked", publicReward);
/** `rewards.fulfill`: an operator records a grant by hand. */
export const fulfillRewardInConsole = fulfillmentOperation(
  "fulfilled",
  ledgerRow,
);
/** `rewards.revoke`: an operator records a removal by hand. */
export const revokeRewardInConsole = fulfillmentOperation("revoked", ledgerRow);
