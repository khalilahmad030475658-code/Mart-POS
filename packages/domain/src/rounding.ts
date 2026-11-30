/**
 * Module invariants:
 * - Exact integer half-up division on bigint operands only (zero floating-point arithmetic).
 * - Half-away-from-zero symmetry for negative numerators so reversals mirror original entries.
 * - Denominator must be strictly positive.
 */
import { DomainError } from "./errors.js";

export function divMod(
  numerator: bigint,
  denominator: bigint,
): { readonly quotient: bigint; readonly remainder: bigint } {
  if (denominator <= 0n) {
    throw new DomainError("INVALID_DENOMINATOR", "Division denominator must be greater than zero.");
  }
  return {
    quotient: numerator / denominator,
    remainder: numerator % denominator,
  };
}

export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new DomainError("INVALID_DENOMINATOR", "Division denominator must be greater than zero.");
  }
  if (numerator === 0n) {
    return 0n;
  }

  const isNegative = numerator < 0n;
  const absNum = isNegative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;

  return isNegative ? -rounded : rounded;
}
