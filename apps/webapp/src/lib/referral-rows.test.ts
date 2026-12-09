import { describe, expect, it } from "vitest";
import {
  joinReferralRows,
  paidShare,
  purchasesCoveredFrom,
  referralStage,
} from "./referral-rows";
import {
  programOf,
  purchaseOf,
  referralOf,
  rewardOf,
} from "./row-fixtures.test-utils";

const day = (n: number) => new Date(Date.UTC(2026, 8, n, 12));

/** `count` purchases of other customers, one an hour back from Sep 30. */
const newestPurchases = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    purchaseOf(
      `p-${index}`,
      `buyer-${index}`,
      new Date(day(30).getTime() - index * 3600_000),
    ),
  );

describe("referralStage", () => {
  it("knows the stage while every purchase is loaded", () => {
    const coveredFrom = purchasesCoveredFrom(newestPurchases(3));
    expect(coveredFrom).toBe(Number.NEGATIVE_INFINITY);
    expect(referralStage(day(1), 0, coveredFrom)).toBe("Signed up");
    expect(referralStage(day(1), 1, coveredFrom)).toBe("Purchased");
  });

  it("does not know the stage of a referral older than every loaded purchase", () => {
    const purchases = newestPurchases(100);
    const coveredFrom = purchasesCoveredFrom(purchases);
    expect(coveredFrom).toBe(purchases.at(-1)?.paidAt.getTime());
    // Newer than the oldest loaded purchase: a purchase would be loaded.
    expect(referralStage(day(30), 0, coveredFrom)).toBe("Signed up");
    expect(referralStage(day(1), 0, coveredFrom)).toBe("Signed up or later");
    expect(referralStage(day(1), 2, coveredFrom)).toBe("Purchased");
  });
});

describe("joinReferralRows", () => {
  it("joins stages, purchases, and rewards, without repeated rows", () => {
    const old = referralOf("r-old", "old-referee", day(1));
    const fresh = referralOf("r-fresh", "fresh-referee", day(30));
    const buyer = referralOf("r-buyer", "buyer-0", day(2));
    const rows = joinReferralRows(
      [old, fresh, buyer, old],
      new Map(),
      [programOf("program-a", { name: "Friends" })],
      newestPurchases(100),
      [rewardOf("w-1", { participantId: "buyer-0" })],
    );
    expect(rows.map((row) => [row.referral.id, row.stage])).toEqual([
      ["r-old", "Signed up or later"],
      ["r-fresh", "Signed up"],
      ["r-buyer", "Purchased"],
    ]);
    expect(rows[2]?.programName).toBe("Friends");
    expect(rows[2]?.rewards.map((reward) => reward.id)).toEqual(["w-1"]);
  });
});

describe("paidShare", () => {
  it("leaves referrals of unknown stage out of signup to paid", () => {
    expect(
      paidShare([
        { stage: "Purchased" },
        { stage: "Signed up" },
        { stage: "Signed up or later" },
        { stage: "Signed up or later" },
      ]),
    ).toEqual({ paid: 1, known: 2 });
  });
});
