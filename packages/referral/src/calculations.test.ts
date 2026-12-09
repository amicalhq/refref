import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { halfUp } from "@refref/types";
import {
  addUtcMonthsClamped,
  calculateBenefit,
  type CalculationTerms,
} from "./calculations.js";

const percentage: CalculationTerms = {
  calculation: "percentage",
  fixedAmountMinor: null,
  currency: null,
  currencyExponent: null,
  rateBps: 5000,
  quantity: null,
  validityDays: null,
};

describe("exact benefit calculations", () => {
  it("gives a custom reward its fixed quantity and validity, with no money", () => {
    const custom: CalculationTerms = {
      ...percentage,
      calculation: "fixed_quantity",
      rateBps: null,
      quantity: 500,
      validityDays: 365,
    };
    expect(calculateBenefit(custom)).toEqual({
      supported: true,
      typedBenefitSnapshot: {
        kind: "fixed_quantity",
        quantity: 500,
        validityDays: 365,
      },
    });
    for (const quantity of [null, 0, 1.5])
      expect(calculateBenefit({ ...custom, quantity })).toEqual({
        supported: false,
        reason: "unsupported_quantity",
      });
  });
  it("rounds half minor units upward with bigint precision", () => {
    expect(halfUp(49n, 100n)).toBe(0n);
    expect(halfUp(50n, 100n)).toBe(1n);
    expect(halfUp(149n, 100n)).toBe(1n);
    expect(halfUp(150n, 100n)).toBe(2n);
    expect(halfUp(9223372036854775807n * 10000n, 10000n)).toBe(
      9223372036854775807n,
    );
    expect(() => halfUp(-1n, 1n)).toThrow(RangeError);
    expect(() => halfUp(1n, 0n)).toThrow(RangeError);
  });
  it("preserves UTC time and clamps leap-year/month-end boundaries", () => {
    const anchor = new Date("2024-01-31T23:59:59.123Z");
    expect(addUtcMonthsClamped(anchor, 1).toISOString()).toBe(
      "2024-02-29T23:59:59.123Z",
    );
    expect(addUtcMonthsClamped(anchor, 2).toISOString()).toBe(
      "2024-03-31T23:59:59.123Z",
    );
    expect(
      addUtcMonthsClamped(new Date("2024-02-29T12:30:00Z"), 12).toISOString(),
    ).toBe("2025-02-28T12:30:00.000Z");
    expect(
      addUtcMonthsClamped(new Date("2026-08-31T12:30:00Z"), 1).toISOString(),
    ).toBe("2026-09-30T12:30:00.000Z");
    expect(anchor.toISOString()).toBe("2024-01-31T23:59:59.123Z");
    expect(() => addUtcMonthsClamped(anchor, 1201)).toThrow(RangeError);
  });
  it("returns supported zero and full precision monetary results", () => {
    const purchase = {
      commissionableAmountMinor: 1n,
      currency: "JPY",
      currencyExponent: 0,
    };
    expect(calculateBenefit({ ...percentage, rateBps: 1 }, purchase)).toEqual({
      supported: true,
      amountMinor: 0n,
      currency: "JPY",
      currencyExponent: 0,
    });
    expect(calculateBenefit(percentage, purchase)).toEqual({
      supported: true,
      amountMinor: 1n,
      currency: "JPY",
      currencyExponent: 0,
    });
    expect(
      calculateBenefit(
        { ...percentage, rateBps: 10000 },
        { ...purchase, commissionableAmountMinor: 9223372036854775807n },
      ),
    ).toMatchObject({ amountMinor: 9223372036854775807n });
    expect(calculateBenefit(percentage)).toEqual({
      supported: false,
      reason: "purchase_required",
    });
  });
  it("rejects fixed currency or exponent mismatches without conversion", () => {
    const fixed = {
      ...percentage,
      calculation: "fixed",
      fixedAmountMinor: 250n,
      currency: "USD",
      currencyExponent: 2,
      rateBps: null,
    };
    expect(calculateBenefit(fixed)).toEqual({
      supported: true,
      amountMinor: 250n,
      currency: "USD",
      currencyExponent: 2,
    });
    expect(
      calculateBenefit(fixed, {
        commissionableAmountMinor: 100n,
        currency: "EUR",
        currencyExponent: 2,
      }),
    ).toEqual({ supported: false, reason: "incompatible_currency" });
    expect(
      calculateBenefit(fixed, {
        commissionableAmountMinor: 100n,
        currency: "USD",
        currencyExponent: 0,
      }),
    ).toEqual({ supported: false, reason: "incompatible_currency" });
  });
  it("represents discounts as typed benefits without inventing money", () => {
    expect(
      calculateBenefit({
        ...percentage,
        calculation: "percentage_discount",
        rateBps: 1000,
      }),
    ).toEqual({
      supported: true,
      typedBenefitSnapshot: { kind: "percentage_discount", rateBps: 1000 },
    });
    expect(calculateBenefit({ ...percentage, calculation: "unknown" })).toEqual(
      { supported: false, reason: "unsupported_calculation" },
    );
  });
});

// adjustments.ts computes each proportional target as
// halfUp(reward * remainingBase, originalBase). With 0 <= remainingBase <=
// originalBase, monotonicity and exact multiples keep it in [0, reward].
// test/adjustments.integration.test.ts checks the stored targets themselves.
describe("halfUp properties for proportional adjustment", () => {
  const bigintMax = 9223372036854775807n;
  it("rounds to the nearest integer and a half upward", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: bigintMax * 10000n }),
        fc.bigInt({ min: 1n, max: bigintMax }),
        (numerator, denominator) => {
          const quotient = halfUp(numerator, denominator);
          expect(2n * quotient * denominator - denominator).toBeLessThanOrEqual(
            2n * numerator,
          );
          expect(2n * numerator).toBeLessThan(
            2n * quotient * denominator + denominator,
          );
        },
      ),
    );
  });
  it("is monotonic in the numerator and exact on whole multiples", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: bigintMax * bigintMax }),
        fc.bigInt({ min: 0n, max: bigintMax * bigintMax }),
        fc.bigInt({ min: 1n, max: bigintMax }),
        fc.bigInt({ min: 0n, max: bigintMax }),
        (first, second, denominator, multiple) => {
          const [low, high] =
            first <= second ? [first, second] : [second, first];
          expect(halfUp(low, denominator)).toBeLessThanOrEqual(
            halfUp(high, denominator),
          );
          expect(halfUp(multiple * denominator, denominator)).toBe(multiple);
        },
      ),
    );
  });
});
