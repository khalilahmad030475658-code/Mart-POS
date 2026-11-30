import { describe, expect, it } from "vitest";
import { formatPkr, formatQuantity, Money, Quantity } from "./index.js";

describe("PKR and Quantity formatting helpers (Blueprint 7.4 & Playbook 0B)", () => {
  it("formats Rs amounts with international (1,250,000) and south-asian (12,50,000) grouping", () => {
    const amount = Money.fromPaisa(125_000_000n); // Rs 1,250,000.00

    expect(formatPkr(amount, { grouping: "international", showDecimals: false })).toBe(
      "Rs 1,250,000",
    );
    expect(formatPkr(amount, { grouping: "south-asian", showDecimals: false })).toBe(
      "Rs 12,50,000",
    );
    expect(formatPkr(amount, { grouping: "international", showDecimals: true })).toBe(
      "Rs 1,250,000.00",
    );
    expect(formatPkr(amount, { grouping: "south-asian", showDecimals: true })).toBe(
      "Rs 12,50,000.00",
    );
  });

  it("handles zero, paisa-only, crores, negative values, and Arabic-Indic digits cleanly", () => {
    expect(formatPkr(Money.zero())).toBe("Rs 0.00");
    expect(formatPkr(Money.fromPaisa(5n))).toBe("Rs 0.05");
    expect(formatPkr(Money.fromPaisa(50n))).toBe("Rs 0.50");
    expect(formatPkr(Money.fromPaisa(-125_050n))).toBe("-Rs 1,250.50");
    expect(formatPkr(Money.fromPaisa(12_345_678_950n), { grouping: "south-asian" })).toBe(
      "Rs 12,34,56,789.50",
    );
    expect(
      formatPkr(Money.fromPaisa(125_000_000n), {
        grouping: "south-asian",
        showDecimals: false,
        digits: "arabic-indic",
      }),
    ).toBe("Rs ۱۲,۵۰,۰۰۰");
  });

  it("formats milli-unit quantities cleanly without floating-point artifacts", () => {
    expect(formatQuantity(Quantity.fromMilli(1_000n))).toBe("1");
    expect(formatQuantity(Quantity.fromMilli(2_500n))).toBe("2.5");
    expect(formatQuantity(Quantity.fromMilli(333n))).toBe("0.333");
    expect(formatQuantity(Quantity.fromMilli(0n))).toBe("0");
    expect(formatQuantity(Quantity.fromMilli(-1_250n))).toBe("-1.25");
  });
});
