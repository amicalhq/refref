import { customUnitKeyPattern } from "@refref/types";
import { describe, expect, it } from "vitest";
import { unitKeyFromName } from "./custom-units";

describe("unitKeyFromName", () => {
  it("makes a lowercase key with one _ for each run of other characters", () => {
    expect(unitKeyFromName("MB of storage")).toBe("mb_of_storage");
    expect(unitKeyFromName("Seats")).toBe("seats");
    expect(unitKeyFromName("  API calls / month ")).toBe("api_calls_month");
  });

  it("starts the key with a letter", () => {
    expect(unitKeyFromName("100 GB bonus")).toBe("gb_bonus");
    expect(unitKeyFromName("_credits")).toBe("credits");
  });

  it("drops accents", () => {
    expect(unitKeyFromName("Café crédits")).toBe("cafe_credits");
  });

  it("gives an empty key for a name without a letter", () => {
    expect(unitKeyFromName("123")).toBe("");
    expect(unitKeyFromName("")).toBe("");
  });

  it("cuts a long key to a key that the pattern accepts", () => {
    const key = unitKeyFromName(`${"a".repeat(63)} b`);
    expect(key).toBe("a".repeat(63));
    expect(customUnitKeyPattern.test(key)).toBe(true);
    expect(unitKeyFromName("x".repeat(80))).toHaveLength(64);
    expect(customUnitKeyPattern.test(unitKeyFromName("x".repeat(80)))).toBe(
      true,
    );
  });
});
