import { schema } from "@refref/coredb";
import { and, eq, lt, sql } from "drizzle-orm";
import type { Transaction } from "./service.js";

type Slot = {
  projectId: string;
  ruleId: string;
  beneficiaryParticipantId: string;
};

const ofSlot = (slot: Slot) =>
  and(
    eq(schema.benefitCapUsage.projectId, slot.projectId),
    eq(schema.benefitCapUsage.ruleId, slot.ruleId),
    eq(
      schema.benefitCapUsage.beneficiaryParticipantId,
      slot.beneficiaryParticipantId,
    ),
  );

/**
 * Takes one slot of the beneficiary's cap for the rule: the
 * counter grows by one unless it has reached `cap`. The row lock holds until
 * commit, so concurrent earning of one beneficiary waits and then sees the
 * new count. Lock order R4: after the allowance rows, before the Reward rows.
 */
export async function takeCapSlot(
  tx: Transaction,
  slot: Slot,
  cap: number | null,
) {
  const usage = schema.benefitCapUsage;
  await tx
    .insert(usage)
    .values(slot)
    .onConflictDoNothing({
      target: [usage.projectId, usage.ruleId, usage.beneficiaryParticipantId],
    });
  const [taken] = await tx
    .update(usage)
    .set({ rewardCount: sql`${usage.rewardCount} + 1`, updatedAt: sql`now()` })
    .where(
      and(ofSlot(slot), cap === null ? undefined : lt(usage.rewardCount, cap)),
    )
    .returning({ id: usage.id });
  return taken !== undefined;
}

/** A void frees the slot of its Reward. */
export async function releaseCapSlot(tx: Transaction, slot: Slot) {
  await tx
    .update(schema.benefitCapUsage)
    .set({
      rewardCount: sql`${schema.benefitCapUsage.rewardCount} - 1`,
      updatedAt: sql`now()`,
    })
    .where(ofSlot(slot));
}
