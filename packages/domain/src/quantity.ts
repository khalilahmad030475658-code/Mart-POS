/**
 * Module invariants:
 * - Quantity represents integer milli-units (1000 = 1.000 base unit, Blueprint 5.1).
 * - Unit conversions use exact integer scaling (half-up when converting fractional packs).
 * - No floating-point arithmetic is used to parse or scale quantities.
 */
import { DomainError } from "./errors.js";
import { divRoundHalfUp } from "./rounding.js";

export const QUANTITY_SCALE = 1_000n;
const DECIMAL_QUANTITY_REGEX = /^(-?)(\d+)(?:\.(\d{1,3}))?$/;

export class Quantity {
  public readonly milli: bigint;

  private constructor(value: bigint) {
    this.milli = value;
  }

  public static zero(): Quantity {
    return ZERO_QUANTITY;
  }

  public static fromMilli(value: bigint): Quantity {
    if (value === 0n) return ZERO_QUANTITY;
    return new Quantity(value);
  }

  public static fromSafeIntMilli(value: number): Quantity {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new DomainError(
        "INVALID_QUANTITY_INPUT",
        "Quantity milli-unit input must be a safe integer.",
      );
    }
    return Quantity.fromMilli(BigInt(value));
  }

  public static fromDecimalString(raw: string): Quantity {
    const trimmed = raw.trim();
    const match = DECIMAL_QUANTITY_REGEX.exec(trimmed);
    if (!match) {
      throw new DomainError(
        "INVALID_QUANTITY_STRING",
        "Quantity must be a valid decimal number with at most three decimal places.",
      );
    }
    const sign = match[1] === "-" ? -1n : 1n;
    const wholePart = BigInt(match[2] ?? "0");
    const fracRaw = (match[3] ?? "").padEnd(3, "0");
    const fracPart = BigInt(fracRaw);
    return Quantity.fromMilli(sign * (wholePart * QUANTITY_SCALE + fracPart));
  }

  public add(other: Quantity): Quantity {
    return Quantity.fromMilli(this.milli + other.milli);
  }

  public subtract(other: Quantity): Quantity {
    return Quantity.fromMilli(this.milli - other.milli);
  }

  public negate(): Quantity {
    return Quantity.fromMilli(-this.milli);
  }

  public isZero(): boolean {
    return this.milli === 0n;
  }

  public isNegative(): boolean {
    return this.milli < 0n;
  }

  public isPositive(): boolean {
    return this.milli > 0n;
  }

  public equals(other: Quantity): boolean {
    return this.milli === other.milli;
  }

  public compare(other: Quantity): -1 | 0 | 1 {
    if (this.milli < other.milli) return -1;
    if (this.milli > other.milli) return 1;
    return 0;
  }

  public convertToBase(factorToBase: Quantity): Quantity {
    if (factorToBase.milli <= 0n) {
      throw new DomainError(
        "INVALID_UNIT_FACTOR",
        "Unit conversion factor must be greater than zero.",
      );
    }
    return Quantity.fromMilli(divRoundHalfUp(this.milli * factorToBase.milli, QUANTITY_SCALE));
  }
}

const ZERO_QUANTITY = new (Quantity as unknown as { new (value: bigint): Quantity })(0n);
