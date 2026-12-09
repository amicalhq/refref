import { describe, expect, it } from "vitest";
import { bucketIndex, calendarPeriod } from "./analytics-data";

// Local times, so the test holds in any time zone.
const local = (day: number, hour = 0, month = 8) =>
  new Date(2026, month, day, hour);

describe("calendarPeriod", () => {
  const now = local(30, 15).getTime();

  it("starts each day bucket at local midnight and ends the last one now", () => {
    const period = calendarPeriod(now, 7, "day");
    expect(new Date(period.start)).toEqual(local(24));
    expect(period.buckets).toHaveLength(7);
    expect(period.buckets[0]).toEqual({ start: local(24), end: local(25) });
    expect(period.buckets.at(-1)).toEqual({
      start: local(30),
      end: local(30, 15),
    });
  });

  it("compares with the same span before, as far into its last day", () => {
    const period = calendarPeriod(now, 7, "day");
    expect(new Date(period.previousStart)).toEqual(local(17));
    expect(new Date(period.previousEnd)).toEqual(local(23, 15));
    expect(period.previousBuckets[0]).toEqual({
      start: local(17),
      end: local(18),
    });
    expect(period.previousBuckets.at(-1)?.end).toEqual(local(23, 15));
  });

  it("builds weeks of seven days that never overlap", () => {
    const period = calendarPeriod(now, 30, "week");
    expect(period.buckets.map((bucket) => bucket.start)).toEqual([
      local(1),
      local(8),
      local(15),
      local(22),
      local(29),
    ]);
    for (const [index, bucket] of period.buckets.entries())
      expect(bucket.end).toEqual(
        period.buckets[index + 1]?.start ?? local(30, 15),
      );
  });

  it("finds the bucket of a moment, or none", () => {
    const { buckets } = calendarPeriod(now, 7, "day");
    // Just before midnight belongs to the day before.
    expect(bucketIndex(buckets, local(25, 0))).toBe(1);
    expect(bucketIndex(buckets, new Date(local(25).getTime() - 1))).toBe(0);
    expect(bucketIndex(buckets, local(23, 23))).toBe(-1);
    expect(bucketIndex(buckets, local(30, 16))).toBe(-1);
  });
});
