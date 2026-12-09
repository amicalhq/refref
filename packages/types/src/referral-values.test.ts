import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  currencyExponent,
  fulfillmentMethods,
  fulfillmentMethodsByKind,
  majorToMinor,
  referralFactKeySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  referralSlugSchema,
  referralLinkSlugSchema,
  refCodePattern,
} from "./referral-values";

describe("referral values", () => {
  it("gives each benefit kind only known fulfillment methods", () => {
    for (const methods of Object.values(fulfillmentMethodsByKind))
      for (const method of methods)
        expect(fulfillmentMethods).toContain(method);
    expect(fulfillmentMethodsByKind.cash).toEqual(["manual"]);
  });
  it("keeps the non-blank ID rule in JSON Schema", () => {
    const cases = [
      [referralIdentifierSchema, "Identifier must not contain only whitespace"],
      [referralFactKeySchema, "Fact key must not contain only whitespace"],
    ] as const;
    for (const [schema, message] of cases) {
      expect(z.toJSONSchema(schema)).toMatchObject({ pattern: "\\S" });
      // Each character that trim() removes, not only ASCII spaces.
      expect(schema.safeParse(" \t\n  ﻿").error?.issues).toEqual([
        expect.objectContaining({ message }),
      ]);
    }
  });
  it("accepts only routable Project and referral link slugs", () => {
    for (const value of ["a", "a-1-b", "a".repeat(128)])
      expect(referralSlugSchema.safeParse(value).success).toBe(true);
    for (const value of ["", "A", "a/b", "-a", "a--b", "a".repeat(129)])
      expect(referralSlugSchema.safeParse(value).success).toBe(false);
  });
  it("keeps the paths of the redirect service and the code format from slugs", () => {
    for (const value of ["health"]) {
      expect(referralSlugSchema.safeParse(value).success).toBe(false);
      expect(referralLinkSlugSchema.safeParse(value).success).toBe(false);
    }
    // A code has 10 letters and digits; a link slug never does.
    for (const value of ["abcde12345", "0123456789"]) {
      expect(refCodePattern.test(value)).toBe(true);
      expect(referralSlugSchema.safeParse(value).success).toBe(true);
      expect(referralLinkSlugSchema.safeParse(value).success).toBe(false);
    }
    for (const value of ["abcde-1234", "abcde123456", "abcde1234", "healthy"])
      expect(referralLinkSlugSchema.safeParse(value).success).toBe(true);
  });
  it("accepts only UTC instants with seconds and a valid date", () => {
    for (const value of [
      "2026-09-22",
      "2026-09-22T10:00:00+01:00",
      "2026-02-30T10:00:00Z",
      "2026-09-22T10:00:00.0001Z",
    ])
      expect(referralInstantSchema.safeParse(value).success).toBe(false);
    expect(
      referralInstantSchema.safeParse("2026-09-22T10:00:00Z").success,
    ).toBe(true);
  });
});

describe("currency amounts", () => {
  it("gives the minor-unit exponent of a currency, and 2 for an unknown one", () => {
    expect(["USD", "JPY", "KWD", "not a code"].map(currencyExponent)).toEqual([
      2, 0, 3, 2,
    ]);
  });

  it.each([
    ["49", 2, "4900"],
    ["25.5", 2, "2550"],
    [" 49. ", 2, "4900"],
    ["0.99", 2, "99"],
    ["0", 2, "0"],
    ["1000", 0, "1000"],
    ["1.234", 3, "1234"],
  ])(
    "reads %j with %i decimals as %s minor units",
    (major, exponent, minor) => {
      expect(majorToMinor(major, exponent)).toBe(minor);
    },
  );

  it.each([
    ["49.999", 2],
    ["1000.5", 0],
    ["49,99", 2],
    ["-5", 2],
    [".5", 2],
    ["4.9e1", 2],
    ["", 2],
  ])("reads no amount in %j with %i decimals", (major, exponent) => {
    expect(majorToMinor(major, exponent)).toBeUndefined();
  });
});
