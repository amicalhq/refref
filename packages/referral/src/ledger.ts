import { schema, type DBType } from "@refref/coredb";
import type { FulfillmentStatus } from "@refref/types";
import {
  and,
  eq,
  getTableColumns,
  isNotNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/**
 * The one fulfillment record of a Reward in `rewardLedger`.
 * It joins three times: the whole record as the delivery, and the record
 * again only when it holds a grant or a revocation, so each of those two is
 * null until it happens.
 */
const ledgerDelivery = alias(schema.rewardFulfillment, "delivery");
const ledgerFulfillment = alias(schema.rewardFulfillment, "fulfillment");
const ledgerRevocation = alias(schema.rewardFulfillment, "revocation");

/** The fulfillment status of a `rewardLedger` row: the status of its record. */
export const fulfillmentStatusSql = sql<FulfillmentStatus>`coalesce(${ledgerDelivery.status}, 'pending')`;

/** The delivery method of a `rewardLedger` row: the method of its record. */
export const ledgerDeliveryMethod = ledgerDelivery.method;

/**
 * The amount of an `earnedReward` row with its adjustments, without its void;
 * null for a Reward without an amount.
 */
export const adjustedAmountSql = sql<
  bigint | null
>`(${schema.earnedReward.amountMinor} + coalesce((SELECT sum(${schema.rewardAdjustment.signedAmountMinor}) FROM ${schema.rewardAdjustment}
  WHERE ${schema.rewardAdjustment.projectId} = ${schema.earnedReward.projectId} AND ${schema.rewardAdjustment.rewardId} = ${schema.earnedReward.id}), 0))`;

/**
 * The net amount of a Reward: null without an
 * amount, 0 after a void, else the amount plus its adjustments. It reads the
 * `earned_reward` row and the left-joined `reward_void` row of the query.
 */
const netAmountSql = sql<bigint | null>`(CASE
  WHEN ${schema.earnedReward.amountMinor} IS NULL THEN NULL
  WHEN ${schema.rewardVoid.id} IS NOT NULL THEN 0
  ELSE ${adjustedAmountSql}
  END)::bigint`;

/**
 * The one read projection of earned Rewards: each
 * Reward of the Project with its void, or null, its net amount, and its
 * delivery. A voided monetary Reward nets to 0; otherwise the net is the
 * amount plus its adjustments. A discount Reward and a custom Reward
 * have no amount; they are active or voided. `filter` narrows the Rewards;
 * the caller adds order and paging.
 */
export function rewardLedger(
  db: Pick<DBType, "select">,
  projectId: string,
  filter?: SQL,
) {
  const reward = schema.earnedReward;
  const voided = schema.rewardVoid;
  return db
    .select({
      ...getTableColumns(reward),
      void: {
        id: voided.id,
        reasonCode: voided.reasonCode,
        reason: voided.reason,
        actor: voided.actor,
        voidedAt: voided.createdAt,
      },
      netAmountMinor: netAmountSql.mapWith(reward.amountMinor),
      fulfillmentStatus: fulfillmentStatusSql.as("fulfillment_status"),
      delivery: {
        method: ledgerDelivery.method,
        status: ledgerDelivery.status,
        reason: ledgerDelivery.reason,
      },
      // The join sets these columns; the expressions only drop the null type.
      fulfillment: {
        id: ledgerFulfillment.id,
        externalReference: ledgerFulfillment.externalReference,
        occurredAt: sql<Date>`${ledgerFulfillment.fulfilledAt}`.mapWith(
          ledgerFulfillment.fulfilledAt,
        ),
        actor: sql<schema.PrincipalRef>`${ledgerFulfillment.fulfilledBy}`,
      },
      revocation: {
        id: ledgerRevocation.id,
        externalReference: ledgerRevocation.revocationReference,
        occurredAt: sql<Date>`${ledgerRevocation.revokedAt}`.mapWith(
          ledgerRevocation.revokedAt,
        ),
        actor: sql<schema.PrincipalRef>`${ledgerRevocation.revokedBy}`,
      },
    })
    .from(reward)
    .leftJoin(
      voided,
      and(
        eq(voided.projectId, reward.projectId),
        eq(voided.rewardId, reward.id),
      ),
    )
    .leftJoin(
      ledgerDelivery,
      and(
        eq(ledgerDelivery.projectId, reward.projectId),
        eq(ledgerDelivery.rewardId, reward.id),
      ),
    )
    .leftJoin(
      ledgerFulfillment,
      and(
        eq(ledgerFulfillment.projectId, reward.projectId),
        eq(ledgerFulfillment.rewardId, reward.id),
        isNotNull(ledgerFulfillment.fulfilledAt),
      ),
    )
    .leftJoin(
      ledgerRevocation,
      and(
        eq(ledgerRevocation.projectId, reward.projectId),
        eq(ledgerRevocation.rewardId, reward.id),
        isNotNull(ledgerRevocation.revokedAt),
      ),
    )
    .where(and(eq(reward.projectId, projectId), filter))
    .$dynamic();
}
