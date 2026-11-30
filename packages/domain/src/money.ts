/**
 * Module invariants:
 * - Money represents signed 64-bit integer paisa (Rs 1 = 100 paisa, Blueprint 5.1).
 * - No floating-point values or JS Number arithmetic are permitted on money.
 * - All Money instances are immutable and bounds-checked against signed 64-bit integer limits.
 */
import { DomainError } from "./errors.js";

export const MIN_PAISA_I64 = -(1n << 63n);
export const MAX_PAISA_I64 = (1n << 63n) - 1n;

function assertValidI64(value: bigint): void {
  if (value < MIN_PAISA_I64 || value > MAX_PAISA_I64) {
    throw new DomainError(
      "MONEY_OVERFLOW",
      "Monetary amount exceeds signed 64-bit integer paisa bounds.",
    );
  }
}

export class Money {
  public readonly paisa: bigint;

  private constructor(value: bigint) {
    assertValidI64(value);
    this.paisa = value;
  }

  public static zero(): Money {
    return ZERO_MONEY;
  }

  public static fromPaisa(value: bigint): Money {
    if (value === 0n) return ZERO_MONEY;
    return new Money(value);
  }

  public static fromSafeIntPaisa(value: number): Money {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new DomainError(
        "INVALID_MONEY_INPUT",
        "Monetary paisa input must be a safe integer without decimals.",
      );
    }
    return Money.fromPaisa(BigInt(value));
  }

  public add(other: Money): Money {
    return Money.fromPaisa(this.paisa + other.paisa);
  }

  public subtract(other: Money): Money {
    return Money.fromPaisa(this.paisa - other.paisa);
  }

  public negate(): Money {
    return Money.fromPaisa(-this.paisa);
  }

  public abs(): Money {
    return this.paisa < 0n ? Money.fromPaisa(-this.paisa) : this;
  }

  public isZero(): boolean {
    return this.paisa === 0n;
  }

  public isNegative(): boolean {
    return this.paisa < 0n;
  }

  public isPositive(): boolean {
    return this.paisa > 0n;
  }

  public equals(other: Money): boolean {
    return this.paisa === other.paisa;
  }

  public compare(other: Money): -1 | 0 | 1 {
    if (this.paisa < other.paisa) return -1;
    if (this.paisa > other.paisa) return 1;
    return 0;
  }

  public toSafeIntPaisa(): number {
    const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
    const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
    if (this.paisa > maxSafe || this.paisa < minSafe) {
      throw new DomainError(
        "MONEY_SAFE_INT_RANGE",
        "Monetary paisa value exceeds JavaScript safe integer range.",
      );
    }
    return parseInt(this.paisa.toString(10), 10);
  }
}

const ZERO_MONEY = new (Money as unknown as { new (value: bigint): Money })(0n);

export function sumMoney(values: readonly Money[]): Money {
  let acc = 0n;
  for (const item of values) {
    acc += item.paisa;
    assertValidI64(acc);
  }
  return Money.fromPaisa(acc);
}

export function minMoney(a: Money, b: Money): Money {
  return a.compare(b) <= 0 ? a : b;
}

export function maxMoney(a: Money, b: Money): Money {
  return a.compare(b) >= 0 ? a : b;
}
