import { z } from "zod";
import { type ConsoleContract, count, id } from "./common";

export const analyticsContracts = {
  "analytics.summary": {
    request: z.strictObject({ programId: id }),
    // A voided Reward is not counted.
    response: z.object({
      enrollments: count,
      referrals: count,
      earnedRewards: count,
      // Custom rewards by unit; units never add up.
      customTotals: z.array(
        z.object({
          customUnitId: id,
          unitKey: z.string(),
          name: z.string(),
          namePlural: z.string(),
          rewardCount: count,
          earnedQuantity: count,
          fulfilledQuantity: count,
          pendingQuantity: count,
          voidedQuantity: count,
        }),
      ),
    }),
  },
} satisfies Record<string, ConsoleContract>;
