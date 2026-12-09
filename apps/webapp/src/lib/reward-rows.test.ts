import { describe, expect, it } from "vitest";
import { voidedNetMoney, type RewardRow } from "./reward-rows";
import { rewardOf } from "./row-fixtures.test-utils";

const at = new Date("2026-09-10T00:00:00.000Z");
const rowOf = (
  reward: RewardRow["reward"],
  refunds: bigint[] = [],
): RewardRow => ({
  reward,
  beneficiary: undefined,
  subject: undefined,
  programName: "Program",
  programKind: "referral",
  purchase: undefined,
  adjustments: refunds.map((signedAmountMinor, index) => ({
    id: `adjustment-${index}`,
    projectId: "project-a",
    createdAt: at,
    updatedAt: at,
    purchaseAdjustmentId: `purchase-adjustment-${index}`,
    rewardId: reward.id,
    purchaseId: "purchase-a",
    currency: "USD",
    signedAmountMinor,
    calculationSnapshot: {},
  })),
  adjustmentsComplete: true,
});
const voided = {
  id: "void-a",
  reasonCode: "fraud" as const,
  reason: "Test",
  actor: "user:user-a",
  voidedAt: at,
};

describe("voidedNetMoney", () => {
  it("is the net just before the void: earned plus refunds", () => {
    // $25 earned, $5 refunded, then voided: the void took $20, and the
    // refund adjustment holds the other $5.
    const row = rowOf(rewardOf("w", { void: voided, netAmountMinor: 0n }), [
      -500n,
    ]);
    expect(voidedNetMoney(row)).toEqual({
      amount: 2000n,
      currency: "USD",
      exponent: 2,
    });
  });

  it("is undefined for a live reward or a discount", () => {
    expect(voidedNetMoney(rowOf(rewardOf("w")))).toBeUndefined();
    expect(
      voidedNetMoney(
        rowOf(
          rewardOf("w", {
            void: voided,
            benefitKind: "discount",
            amountMinor: null,
            currency: null,
            netAmountMinor: null,
          }),
        ),
      ),
    ).toBeUndefined();
  });
});
