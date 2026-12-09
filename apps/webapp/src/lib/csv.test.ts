import { describe, expect, it } from "vitest";
import { csvMoney, toCsv } from "./csv";

describe("toCsv", () => {
  it("quotes cells with commas, quotes, and line breaks", () => {
    expect(
      toCsv([
        ["Name", "Note"],
        ['Ana "A" Ruiz', "one, two"],
        ["Ben", "line\nbreak"],
      ]),
    ).toBe('Name,Note\r\n"Ana ""A"" Ruiz","one, two"\r\nBen,"line\nbreak"');
  });

  it("keeps a spreadsheet from running a name as a formula", () => {
    expect(toCsv([["=SUM(A1)", "-12.5", -3, "@home", "-x", "+1+1"]])).toBe(
      "'=SUM(A1),-12.5,-3,'@home,'-x,'+1+1",
    );
  });

  it("leaves an unknown value empty", () => {
    expect(toCsv([["Ana", "-", 0, "-"]])).toBe("Ana,,0,");
  });
});

describe("csvMoney", () => {
  it("writes exact totals, one per currency", () => {
    expect(
      csvMoney([
        { amount: 24000n, currency: "USD", exponent: 2 },
        { amount: 5n, currency: "USD", exponent: 2 },
        { amount: 900n, currency: "JPY", exponent: 0 },
      ]),
    ).toBe("USD 240.05; JPY 900");
    expect(csvMoney([{ amount: -50n, currency: "EUR", exponent: 2 }])).toBe(
      "EUR -0.50",
    );
    expect(csvMoney([])).toBe("");
  });

  it("exports a negative total without a formula quote", () => {
    const total = csvMoney([{ amount: -50n, currency: "USD", exponent: 2 }]);
    expect(toCsv([[total]])).toBe("USD -0.50");
  });
});
