import { describe, expect, it } from "vitest";
import { mainCurrencyTotal } from "@refref/ui/lib/format";
import { moneyRank, uniqueById } from "./customer-rows";

describe("uniqueById", () => {
  it("keeps the first row of each ID, in order", () => {
    expect(
      uniqueById([
        { id: "a", page: 0 },
        { id: "b", page: 0 },
        { id: "a", page: 1 },
        { id: "c", page: 1 },
      ]),
    ).toEqual([
      { id: "a", page: 0 },
      { id: "b", page: 0 },
      { id: "c", page: 1 },
    ]);
  });
});

describe("moneyRank", () => {
  const yen = [{ amount: 10000n, currency: "JPY", exponent: 0 }];
  const dollars = [{ amount: 50000n, currency: "USD", exponent: 2 }];
  const mixed = [
    { amount: 20000n, currency: "USD", exponent: 2 },
    { amount: 5000n, currency: "JPY", exponent: 0 },
  ];

  it("ranks within the main currency of the list", () => {
    const currency = mainCurrencyTotal([...dollars, ...mixed])?.currency;
    expect(currency).toBe("USD");
    // ¥10,000 does not outrank $500.
    expect(moneyRank(dollars, currency)).toBe(500);
    expect(moneyRank(yen, currency)).toBe(0);
    expect(moneyRank(mixed, currency)).toBe(200);
  });

  it("ranks by the item's own main currency without one", () => {
    expect(moneyRank(dollars)).toBe(500);
    expect(moneyRank([])).toBe(0);
  });
});
