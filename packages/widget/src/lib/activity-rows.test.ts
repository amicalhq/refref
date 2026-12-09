import { describe, expect, it } from "vitest";
import { activityRows } from "@refref/ui/components/referral-widget/referral-widget-rewards";
import { sampleActivity } from "@refref/ui/lib/widget-samples";

// The Rewards tab lives in @refref/ui, which has no test runner; the Widget
// is its main user.

const { referrals, rewards } = sampleActivity("list", true);
const summary = (rows: ReturnType<typeof activityRows>) =>
  rows.map((row) => [row.title, row.value ?? null, row.status]);

describe("activityRows", () => {
  it("shows each friend once, with its Reward, and the welcome Reward", () => {
    const rows = activityRows(referrals, rewards);
    expect(summary(rows)).toEqual([
      ["Maya R.", "$50.00 cash", "Pending"],
      ["Jonas K.", "$50.00 cash", "Pending"],
      ["Friend", "$50.00 cash", "Paid"],
      ["Priya S.", null, "No reward yet"],
      ["Welcome reward", "20% off", "Applied"],
    ]);
    // Newest first.
    const dates = rows.map((row) => row.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("keeps a Reward whose friend is on a page that did not load", () => {
    const rows = activityRows(referrals.slice(1), rewards);
    const orphan = rows.find((row) => row.key === "demo-rwd-1");
    expect(orphan?.title).toBe("Friend");
    expect(orphan?.detail).toMatch(/^For referring a friend · /);
    expect(rows.some((row) => row.title === "Maya R.")).toBe(false);
  });

  it("gives a friend one row for each of its Rewards", () => {
    const [first] = rewards;
    if (!first) throw new Error("No sample Reward");
    const bonus = { ...first, id: "bonus", status: "pending" as const };
    const rows = activityRows(referrals, [...rewards, bonus]);
    expect(rows.filter((row) => row.title === "Maya R.")).toHaveLength(2);
  });

  it("is empty without referrals or Rewards", () => {
    expect(activityRows([], [])).toEqual([]);
  });
});
