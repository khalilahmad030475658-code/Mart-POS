/**
 * Module invariants:
 * - Tax rules are data (TaxCode rows, Blueprint 2.3 & 5.2); no rate literals exist in code.
 * - Tax is computed per line and rounded half-up to integer paisa (Blueprint 5.3).
 * - Tax is never negative for non-negative line values and non-negative rates.
 * - Effective periods for the same tax code must never overlap.
 */
import { DomainError } from "./errors.js";
import { Money } from "./money.js";
import { divRoundHalfUp } from "./rounding.js";

export const BASIS_POINTS_SCALE = 10_000n;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export type TaxKind = "standard" | "reduced" | "exempt" | "zero_rated" | "retail_price";

export interface TaxCode {
  readonly code: string;
  readonly label: string;
  readonly rateBp: bigint;
  readonly kind: TaxKind;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly flags: Readonly<Record<string, boolean>>;
}

export interface LineTaxResult {
  readonly taxableNet: Money;
  readonly tax: Money;
  readonly lineTotal: Money;
}

function assertValidTaxCode(tc: TaxCode): void {
  if (!tc.code.trim()) {
    throw new DomainError("INVALID_TAX_CODE", "Tax code identifier must not be empty.");
  }
  if (tc.rateBp < 0n || tc.rateBp > BASIS_POINTS_SCALE) {
    throw new DomainError(
      "INVALID_TAX_RATE",
      "Tax rate in basis points must be between 0 and 10000.",
    );
  }
  if ((tc.kind === "exempt" || tc.kind === "zero_rated") && tc.rateBp !== 0n) {
    throw new DomainError(
      "INVALID_TAX_KIND_RATE",
      "Exempt and zero-rated tax codes must have a basis-point rate of 0.",
    );
  }
  if (!ISO_DATE_REGEX.test(tc.effectiveFrom)) {
    throw new DomainError(
      "INVALID_TAX_DATE",
      "Tax code effectiveFrom must use YYYY-MM-DD date format.",
    );
  }
  if (tc.effectiveTo !== null) {
    if (!ISO_DATE_REGEX.test(tc.effectiveTo)) {
      throw new DomainError(
        "INVALID_TAX_DATE",
        "Tax code effectiveTo must use YYYY-MM-DD date format or null.",
      );
    }
    if (tc.effectiveTo < tc.effectiveFrom) {
      throw new DomainError(
        "INVALID_TAX_DATE_RANGE",
        "Tax code effectiveTo cannot precede effectiveFrom.",
      );
    }
  }
}

export function validateTaxCodes(codes: readonly TaxCode[]): void {
  const byCode = new Map<string, TaxCode[]>();
  for (const tc of codes) {
    assertValidTaxCode(tc);
    const list = byCode.get(tc.code) ?? [];
    list.push(tc);
    byCode.set(tc.code, list);
  }

  for (const [code, group] of byCode.entries()) {
    const sorted = [...group].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (!prev || !curr) continue;
      if (prev.effectiveTo === null || prev.effectiveTo >= curr.effectiveFrom) {
        throw new DomainError(
          "OVERLAPPING_TAX_CODE",
          `Tax code ${code} has overlapping effective periods.`,
        );
      }
    }
  }
}

export function findActiveTaxCode(
  codes: readonly TaxCode[],
  code: string,
  businessDate: string,
): TaxCode | undefined {
  if (!ISO_DATE_REGEX.test(businessDate)) {
    throw new DomainError(
      "INVALID_BUSINESS_DATE",
      "Business date must use YYYY-MM-DD date format.",
    );
  }
  return codes.find(
    (tc) =>
      tc.code === code &&
      tc.effectiveFrom <= businessDate &&
      (tc.effectiveTo === null || businessDate <= tc.effectiveTo),
  );
}

export function computeLineTax(
  netLineValue: Money,
  taxCode: TaxCode,
  priceIncludesTax: boolean,
): LineTaxResult {
  assertValidTaxCode(taxCode);
  if (netLineValue.isNegative()) {
    throw new DomainError(
      "NEGATIVE_TAXABLE_LINE",
      "Line value for tax calculation must not be negative.",
    );
  }
  if (taxCode.rateBp === 0n || netLineValue.isZero()) {
    return {
      taxableNet: netLineValue,
      tax: Money.zero(),
      lineTotal: netLineValue,
    };
  }

  if (priceIncludesTax) {
    const taxPaisa = divRoundHalfUp(
      netLineValue.paisa * taxCode.rateBp,
      BASIS_POINTS_SCALE + taxCode.rateBp,
    );
    const tax = Money.fromPaisa(taxPaisa);
    return {
      taxableNet: netLineValue.subtract(tax),
      tax,
      lineTotal: netLineValue,
    };
  }

  const taxPaisa = divRoundHalfUp(netLineValue.paisa * taxCode.rateBp, BASIS_POINTS_SCALE);
  const tax = Money.fromPaisa(taxPaisa);
  return {
    taxableNet: netLineValue,
    tax,
    lineTotal: netLineValue.add(tax),
  };
}
