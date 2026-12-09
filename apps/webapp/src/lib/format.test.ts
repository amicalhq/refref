import { describe, expect, it } from "vitest";
import {
  formatMinor,
  formatTotals,
  mainCurrencyTotal,
  quantityText,
} from "@refref/ui/lib/format";

// The symbols depend on the locale; the test pins en-US.
const locale = Intl.NumberFormat().resolvedOptions().locale;

describe.runIf(locale === "en-US")("formatMinor", () => {
  it("keeps the locale's own currency tidy", () => {
    expect(formatMinor(2000n, "USD", 2)).toBe("$20.00");
    expect(formatMinor(900n, "JPY", 0)).toBe("¥900");
  });

  it("tells dollar currencies apart", () => {
    expect(
      formatTotals([
        { amount: 24000n, currency: "USD", exponent: 2 },
        { amount: 9000n, currency: "CAD", exponent: 2 },
        { amount: 100n, currency: "AUD", exponent: 2 },
        { amount: 100n, currency: "MXN", exponent: 2 },
      ]),
    ).toBe("$240.00 + CA$90.00 + A$1.00 + MX$1.00");
  });
});

describe("mainCurrencyTotal", () => {
  it("is the total of the currency with the largest total", () => {
    expect(
      mainCurrencyTotal([
        { amount: 500n, currency: "EUR", exponent: 2 },
        { amount: 300n, currency: "USD", exponent: 2 },
        { amount: 400n, currency: "USD", exponent: 2 },
      ]),
    ).toEqual({ amount: 700n, currency: "USD", exponent: 2 });
    expect(mainCurrencyTotal([])).toBeUndefined();
  });
});

describe("quantityText", () => {
  const seat = { name: "seat", namePlural: "seats" };
  const storage = { name: "MB of storage", namePlural: "MB of storage" };

  it("uses the name for one and the plural for others", () => {
    expect(quantityText(1, seat)).toBe("1 seat");
    expect(quantityText(2, seat)).toBe("2 seats");
    expect(quantityText(500, storage)).toBe("500 MB of storage");
  });

  it("formats the number for the reader", () => {
    expect(quantityText(1500, seat)).toBe(`${(1500).toLocaleString()} seats`);
  });
});
