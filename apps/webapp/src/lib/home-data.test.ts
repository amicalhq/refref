import { describe, expect, it } from "vitest";
import { summarizeHome, type HomeRecords } from "./home-data";
import { joinReferralRows } from "./referral-rows";
import {
  participantOf,
  programOf,
  purchaseOf,
  referralOf,
  rewardOf,
} from "./row-fixtures.test-utils";

const local = (day: number, hour = 12) => new Date(2026, 8, day, hour);
const now = local(30, 15).getTime();

/** The records of Home: referrals joined as the Referrals page joins them. */
function records({
  referrals = [],
  purchases = [],
  rewards = [],
  referralsTruncated = false,
}: Partial<
  Pick<HomeRecords, "purchases" | "rewards" | "referralsTruncated">
> & { referrals?: Parameters<typeof joinReferralRows>[0] }): HomeRecords {
  const programs = [programOf("program-a")];
  const people = new Map([["referrer-a", participantOf("referrer-a")]]);
  return {
    rows: joinReferralRows(referrals, people, programs, purchases, rewards),
    referralsTruncated,
    purchases,
    rewards,
    programs,
    people,
  };
}

describe("summarizeHome", () => {
  it("counts the period and compares with the previous one when it is loaded", () => {
    const summary = summarizeHome(
      records({
        referrals: [
          referralOf("r1", "a", local(29)),
          referralOf("r2", "b", local(28)),
          referralOf("r3", "c", local(20)),
        ],
      }),
      now,
      7,
    );
    expect(summary.signups).toMatchObject({ count: 2, complete: true });
    expect(summary.signups.previous).toBe(1);
    expect(summary.signups.daily).toEqual([0, 0, 0, 0, 1, 1, 0]);
  });

  it("shows no purchase change when the purchases miss the previous period", () => {
    // 100 purchases, all of the last two days: the list is full, so older
    // purchases are not loaded.
    const purchases = Array.from({ length: 100 }, (_, index) =>
      purchaseOf(`p${index}`, "a", new Date(local(29).getTime() + index)),
    );
    const summary = summarizeHome(
      records({
        referrals: [
          referralOf("r1", "a", local(29)),
          referralOf("r2", "b", local(10)),
        ],
        purchases,
      }),
      now,
      7,
    );
    expect(summary.signups.previous).toBe(0);
    expect(summary.purchases.count).toBe(100);
    expect(summary.purchases.complete).toBe(false);
    expect(summary.purchases.since).toEqual(local(29));
    expect(summary.purchases.previous).toBeUndefined();
    expect(summary.revenue.complete).toBe(false);
  });

  it("says when the rewards do not cover the period", () => {
    const rewards = Array.from({ length: 250 }, (_, index) =>
      rewardOf(`w${index}`, { createdAt: local(28) }),
    );
    const summary = summarizeHome(records({ rewards }), now, 7);
    expect(summary.rewards.complete).toBe(false);
    expect(summary.rewards.since).toEqual(local(28));
    expect(
      summarizeHome(records({ rewards: [] }), now, 7).rewards.complete,
    ).toBe(true);
  });

  it("weighs and ranks money in the main currency only", () => {
    const summary = summarizeHome(
      records({
        referrals: [
          referralOf("r1", "dollar-buyer", local(29)),
          referralOf("r2", "yen-buyer", local(29), {
            referrerParticipantId: "referrer-b",
          }),
        ],
        purchases: [
          purchaseOf("p1", "dollar-buyer", local(29), {
            paidAmountMinor: 50000n,
          }),
          purchaseOf("p2", "dollar-buyer", local(28), {
            paidAmountMinor: 30000n,
          }),
          purchaseOf("p3", "yen-buyer", local(29), {
            currency: "JPY",
            currencyExponent: 0,
            paidAmountMinor: 10000n,
          }),
        ],
      }),
      now,
      7,
    );
    // ¥10,000 is more minor units than $500 but does not outrank it.
    expect(summary.topReferrers.map((r) => [r.id, r.mainRevenue])).toEqual([
      ["referrer-a", 80000],
      ["referrer-b", 0],
    ]);
    expect(summary.revenue.daily.slice(-3)).toEqual([30000, 50000, 0]);
  });

  it("leaves referrals of unknown stage out of signup to paid", () => {
    const purchases = Array.from({ length: 100 }, (_, index) =>
      purchaseOf(`p${index}`, index === 0 ? "a" : `other-${index}`, local(29)),
    );
    const summary = summarizeHome(
      records({
        referrals: [
          referralOf("r1", "a", local(29, 10)),
          referralOf("r2", "b", local(29, 13)),
          referralOf("r3", "c", local(27)),
        ],
        purchases,
      }),
      now,
      7,
    );
    expect(summary.funnel).toEqual([
      {
        programId: "program-a",
        name: "Program program-a",
        signups: 3,
        paid: 1,
        known: 2,
      },
    ]);
  });
});
