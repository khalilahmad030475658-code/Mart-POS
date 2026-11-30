/**
 * Module invariants (Blueprint 5.3):
 * 1. Line value = quantity * unit price, scaled from milli-units and rounded half-up to paisa.
 * 2. Line discounts apply first; bill-level discounts allocate across lines via largest remainder
 *    so SUM(allocated) === billDiscount with deterministic tie-breaking (lowest line index).
 * 3. Tax is computed per line after discounts using tax_codes data (inclusive or exclusive).
 * 4. Invoice tax === SUM(line.tax); invoice total === SUM(line.lineTotal) (never recomputed).
 * 5. Cash rounding to nearest rupee (100 paisa) is a separate signed adjustment on cash only.
 */
import { DomainError } from "./errors.js";
import { Money, sumMoney } from "./money.js";
import { QUANTITY_SCALE, type Quantity } from "./quantity.js";
import { divRoundHalfUp } from "./rounding.js";
import { computeLineTax, type TaxCode } from "./tax.js";

const RUPEE_PAISA = 100n;

export interface InvoiceLineInput {
  readonly id: string;
  readonly unitPrice: Money;
  readonly quantity: Quantity;
  readonly lineDiscount: Money;
  readonly taxCode: TaxCode;
  readonly priceIncludesTax: boolean;
}

export interface ComputedInvoiceLine {
  readonly id: string;
  readonly grossValue: Money;
  readonly lineDiscount: Money;
  readonly allocatedBillDiscount: Money;
  readonly totalDiscount: Money;
  readonly netBeforeTax: Money;
  readonly taxableNet: Money;
  readonly tax: Money;
  readonly lineTotal: Money;
}

export interface InvoiceTotalsInput {
  readonly lines: readonly InvoiceLineInput[];
  readonly billDiscount: Money;
}

export interface ComputedInvoiceTotals {
  readonly lines: readonly ComputedInvoiceLine[];
  readonly subtotal: Money;
  readonly lineDiscountTotal: Money;
  readonly billDiscountTotal: Money;
  readonly discountTotal: Money;
  readonly taxableNetTotal: Money;
  readonly taxTotal: Money;
  readonly total: Money;
}

export function computeLineValue(unitPrice: Money, quantity: Quantity): Money {
  if (unitPrice.isNegative()) {
    throw new DomainError("NEGATIVE_UNIT_PRICE", "Unit price must not be negative.");
  }
  if (quantity.isNegative()) {
    throw new DomainError("NEGATIVE_QUANTITY", "Line quantity must not be negative.");
  }
  return Money.fromPaisa(divRoundHalfUp(unitPrice.paisa * quantity.milli, QUANTITY_SCALE));
}

export function applyLineDiscount(lineValue: Money, lineDiscount: Money): Money {
  if (lineDiscount.isNegative()) {
    throw new DomainError("NEGATIVE_DISCOUNT", "Line discount must not be negative.");
  }
  if (lineDiscount.compare(lineValue) > 0) {
    throw new DomainError("DISCOUNT_EXCEEDS_LINE", "Line discount cannot exceed the line value.");
  }
  return lineValue.subtract(lineDiscount);
}

export function allocateBillDiscount(
  lineValues: readonly Money[],
  billDiscount: Money,
): readonly Money[] {
  if (billDiscount.isNegative()) {
    throw new DomainError("NEGATIVE_DISCOUNT", "Bill discount must not be negative.");
  }
  for (const val of lineValues) {
    if (val.isNegative()) {
      throw new DomainError(
        "NEGATIVE_LINE_VALUE",
        "Line values for allocation must not be negative.",
      );
    }
  }

  const denominator = sumMoney(lineValues).paisa;
  if (billDiscount.paisa > denominator) {
    throw new DomainError(
      "DISCOUNT_EXCEEDS_SUBTOTAL",
      "Bill discount cannot exceed the sum of post-line-discount line values.",
    );
  }

  if (lineValues.length === 0 || billDiscount.isZero() || denominator === 0n) {
    return lineValues.map(() => Money.zero());
  }

  const shares: bigint[] = [];
  const remainders: { index: number; remainder: bigint; cap: bigint }[] = [];
  let allocatedSum = 0n;

  for (let i = 0; i < lineValues.length; i += 1) {
    const lineVal = lineValues[i];
    if (!lineVal) continue;
    const numerator = lineVal.paisa * billDiscount.paisa;
    const baseShare = numerator / denominator;
    const rem = numerator % denominator;
    shares.push(baseShare);
    allocatedSum += baseShare;
    remainders.push({ index: i, remainder: rem, cap: lineVal.paisa });
  }

  let leftover = billDiscount.paisa - allocatedSum;

  remainders.sort((a, b) => {
    if (a.remainder > b.remainder) return -1;
    if (a.remainder < b.remainder) return 1;
    return a.index - b.index;
  });

  for (const entry of remainders) {
    if (leftover <= 0n) break;
    const current = shares[entry.index] ?? 0n;
    if (current < entry.cap) {
      shares[entry.index] = current + 1n;
      leftover -= 1n;
    }
  }

  return shares.map((v) => Money.fromPaisa(v));
}

export function computeInvoiceTotals(input: InvoiceTotalsInput): ComputedInvoiceTotals {
  const grossValues: Money[] = [];
  const postLineDiscountValues: Money[] = [];

  for (const line of input.lines) {
    const gross = computeLineValue(line.unitPrice, line.quantity);
    const afterLineDisc = applyLineDiscount(gross, line.lineDiscount);
    grossValues.push(gross);
    postLineDiscountValues.push(afterLineDisc);
  }

  const billAllocations = allocateBillDiscount(postLineDiscountValues, input.billDiscount);

  const computedLines: ComputedInvoiceLine[] = input.lines.map((line, i) => {
    const grossValue = grossValues[i] ?? Money.zero();
    const afterLineDisc = postLineDiscountValues[i] ?? Money.zero();
    const allocatedBillDiscount = billAllocations[i] ?? Money.zero();
    const netBeforeTax = afterLineDisc.subtract(allocatedBillDiscount);
    const taxResult = computeLineTax(netBeforeTax, line.taxCode, line.priceIncludesTax);

    return {
      id: line.id,
      grossValue,
      lineDiscount: line.lineDiscount,
      allocatedBillDiscount,
      totalDiscount: line.lineDiscount.add(allocatedBillDiscount),
      netBeforeTax,
      taxableNet: taxResult.taxableNet,
      tax: taxResult.tax,
      lineTotal: taxResult.lineTotal,
    };
  });

  const subtotal = sumMoney(computedLines.map((l) => l.grossValue));
  const lineDiscountTotal = sumMoney(computedLines.map((l) => l.lineDiscount));
  const billDiscountTotal = sumMoney(computedLines.map((l) => l.allocatedBillDiscount));
  const discountTotal = lineDiscountTotal.add(billDiscountTotal);
  const taxableNetTotal = sumMoney(computedLines.map((l) => l.taxableNet));
  const taxTotal = sumMoney(computedLines.map((l) => l.tax));
  const total = sumMoney(computedLines.map((l) => l.lineTotal));

  return {
    lines: computedLines,
    subtotal,
    lineDiscountTotal,
    billDiscountTotal,
    discountTotal,
    taxableNetTotal,
    taxTotal,
    total,
  };
}

export function computeCashRounding(cashPortion: Money): Money {
  if (cashPortion.isZero()) {
    return Money.zero();
  }
  const roundedRupees = divRoundHalfUp(cashPortion.paisa, RUPEE_PAISA);
  const roundedPaisa = roundedRupees * RUPEE_PAISA;
  return Money.fromPaisa(roundedPaisa - cashPortion.paisa);
}
