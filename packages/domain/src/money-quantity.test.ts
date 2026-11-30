import { describe, expect, it } from "vitest";
import { DomainError, FakeClock, Money, Quantity, sumMoney } from "./index.js";

describe("Money (signed 64-bit integer paisa)", () => {
  it("constructs exact integer paisa values and performs exact arithmetic", () => {
    const a = Money.fromPaisa(25_000n);
    const b = Money.fromSafeIntPaisa(10_550);

    expect(a.paisa).toBe(25_000n);
    expect(b.paisa).toBe(10_550n);
    expect(a.add(b).paisa).toBe(35_550n);
    expect(a.subtract(b).paisa).toBe(14_450n);
    expect(b.subtract(a).paisa).toBe(-14_450n);
    expect(b.subtract(a).abs().paisa).toBe(14_450n);
    expect(a.negate().paisa).toBe(-25_000n);
    expect(Money.zero().isZero()).toBe(true);
    expect(a.compare(b)).toBe(1);
    expect(b.compare(a)).toBe(-1);
    expect(a.equals(Money.fromPaisa(25_000n))).toBe(true);
    expect(sumMoney([a, b, Money.fromPaisa(450n)]).paisa).toBe(36_000n);
  });

  it("rejects floats, NaN, Infinity, and unsafe integers", () => {
    expect(() => Money.fromSafeIntPaisa(12.5)).toThrow(DomainError);
    expect(() => Money.fromSafeIntPaisa(Number.NaN)).toThrow(DomainError);
    expect(() => Money.fromSafeIntPaisa(Number.POSITIVE_INFINITY)).toThrow(DomainError);
    expect(() => Money.fromSafeIntPaisa(Number.MAX_SAFE_INTEGER + 1)).toThrow(DomainError);
  });

  it("rejects 64-bit signed integer overflow", () => {
    const maxI64 = (1n << 63n) - 1n;
    const maxMoney = Money.fromPaisa(maxI64);
    expect(() => Money.fromPaisa(maxI64 + 1n)).toThrow(DomainError);
    expect(() => maxMoney.add(Money.fromPaisa(1n))).toThrow(DomainError);
  });
});

describe("Quantity (integer milli-units, 1000 = 1.000 base unit)", () => {
  it("parses exact decimal strings and converts packs/cartons to base milli-units", () => {
    const weight = Quantity.fromDecimalString("2.5");
    expect(weight.milli).toBe(2_500n);

    const fineWeight = Quantity.fromDecimalString("0.333");
    expect(fineWeight.milli).toBe(333n);

    const cartons = Quantity.fromDecimalString("2");
    const factorCarton12 = Quantity.fromSafeIntMilli(12_000);
    const basePieces = cartons.convertToBase(factorCarton12);
    expect(basePieces.milli).toBe(24_000n);

    const halfCarton = Quantity.fromDecimalString("0.5");
    expect(halfCarton.convertToBase(factorCarton12).milli).toBe(6_000n);
  });

  it("rejects floats, malformed strings, and precision beyond 3 decimal places", () => {
    expect(() => Quantity.fromSafeIntMilli(1.5)).toThrow(DomainError);
    expect(() => Quantity.fromDecimalString("1.2345")).toThrow(DomainError);
    expect(() => Quantity.fromDecimalString("abc")).toThrow(DomainError);
    expect(() => Quantity.fromDecimalString("")).toThrow(DomainError);
    expect(() => Quantity.fromMilli(1_000n).convertToBase(Quantity.fromMilli(0n))).toThrow(
      DomainError,
    );
  });
});

describe("Clock and FakeClock (UTC timestamps + Asia/Karachi business date)", () => {
  it("computes Asia/Karachi business date across UTC midnight rollover", () => {
    // 2026-11-30 18:59:59 UTC == 2026-11-30 23:59:59 Asia/Karachi (UTC+05:00)
    const clock = new FakeClock("2026-11-30T18:59:59.000Z");
    expect(clock.nowUtcIso()).toBe("2026-11-30T18:59:59.000Z");
    expect(clock.todayBusinessDate()).toBe("2026-11-30");

    // Advance 1 second -> 2026-12-01 00:00:00 Asia/Karachi
    clock.advanceMs(1_000);
    expect(clock.nowUtcIso()).toBe("2026-11-30T19:00:00.000Z");
    expect(clock.todayBusinessDate()).toBe("2026-12-01");

    clock.advanceDays(2);
    expect(clock.todayBusinessDate()).toBe("2026-12-03");
  });
});
