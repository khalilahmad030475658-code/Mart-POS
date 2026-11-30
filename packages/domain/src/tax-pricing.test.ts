import { describe, expect, it } from "vitest";
import {
  allocateBillDiscount,
  computeCashRounding,
  computeInvoiceTotals,
  computeLineTax,
  computeLineValue,
  DomainError,
  findActiveTaxCode,
  Money,
  Quantity,
  validateTaxCodes,
  type TaxCode,
} from "./index.js";

const GST_18: TaxCode = {
  code: "STD_18",
  label: "Standard 18%",
  rateBp: 1_800n,
  kind: "standard",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  flags: {},
};

const EXEMPT: TaxCode = {
  code: "EXEMPT",
  label: "Exempt",
  rateBp: 0n,
  kind: "exempt",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  flags: {},
};

describe("Blueprint 5.3 worked examples and tax/pricing rules", () => {
  it("passes the exact Blueprint 5.3 tax-inclusive worked example", () => {
    // Item price Rs 250.00 (25,000 paisa), tax inclusive, quantity 3, tax rate 18%
    const unitPrice = Money.fromPaisa(25_000n);
    const qty = Quantity.fromDecimalString("3");
    const lineValue = computeLineValue(unitPrice, qty);
    expect(lineValue.paisa).toBe(75_000n);

    const taxResult = computeLineTax(lineValue, GST_18, true);
    expect(taxResult.tax.paisa).toBe(11_441n); // Rs 114.41 (11,440.68 rounded half up)
    expect(taxResult.taxableNet.paisa).toBe(63_559n); // Rs 635.59
    expect(taxResult.lineTotal.paisa).toBe(75_000n);
  });

  it("passes the exact Blueprint 5.3 largest-remainder bill discount worked example", () => {
    // Bill discount Rs 30.00 (3,000 paisa) across two lines of 75,000 and 25,000 paisa
    const allocations = allocateBillDiscount(
      [Money.fromPaisa(75_000n), Money.fromPaisa(25_000n)],
      Money.fromPaisa(3_000n),
    );
    expect(allocations.map((m) => m.paisa)).toEqual([2_250n, 750n]);
  });

  it("breaks largest-remainder ties deterministically by lowest index and sums exactly", () => {
    const allocations = allocateBillDiscount(
      [Money.fromPaisa(10_000n), Money.fromPaisa(10_000n), Money.fromPaisa(10_000n)],
      Money.fromPaisa(100n),
    );
    expect(allocations.map((m) => m.paisa)).toEqual([34n, 33n, 33n]);
  });

  it("computes tax-exclusive and exempt lines and rejects invalid discounts/rates", () => {
    const excl = computeLineTax(Money.fromPaisa(10_000n), GST_18, false);
    expect(excl.taxableNet.paisa).toBe(10_000n);
    expect(excl.tax.paisa).toBe(1_800n);
    expect(excl.lineTotal.paisa).toBe(11_800n);

    const exempt = computeLineTax(Money.fromPaisa(10_000n), EXEMPT, true);
    expect(exempt.tax.paisa).toBe(0n);
    expect(exempt.taxableNet.paisa).toBe(10_000n);
    expect(exempt.lineTotal.paisa).toBe(10_000n);

    expect(() => allocateBillDiscount([Money.fromPaisa(5_000n)], Money.fromPaisa(5_001n))).toThrow(
      DomainError,
    );
  });

  it("computes full invoice totals from rounded lines with optional cash rounding", () => {
    const invoice = computeInvoiceTotals({
      lines: [
        {
          id: "line-1",
          unitPrice: Money.fromPaisa(25_000n),
          quantity: Quantity.fromDecimalString("3"),
          lineDiscount: Money.zero(),
          taxCode: GST_18,
          priceIncludesTax: true,
        },
        {
          id: "line-2",
          unitPrice: Money.fromPaisa(25_000n),
          quantity: Quantity.fromDecimalString("1"),
          lineDiscount: Money.zero(),
          taxCode: EXEMPT,
          priceIncludesTax: true,
        },
      ],
      billDiscount: Money.fromPaisa(3_000n),
    });

    expect(invoice.subtotal.paisa).toBe(100_000n);
    expect(invoice.billDiscountTotal.paisa).toBe(3_000n);
    expect(invoice.lines[0]?.allocatedBillDiscount.paisa).toBe(2_250n);
    expect(invoice.lines[1]?.allocatedBillDiscount.paisa).toBe(750n);
    expect(invoice.total.paisa).toBe(97_000n);
    expect(invoice.taxTotal.paisa).toBe(
      (invoice.lines[0]?.tax.paisa ?? 0n) + (invoice.lines[1]?.tax.paisa ?? 0n),
    );
  });

  it("computes nearest-rupee cash rounding adjustment for cash portion only", () => {
    expect(computeCashRounding(Money.fromPaisa(114_949n)).paisa).toBe(-49n);
    expect(computeCashRounding(Money.fromPaisa(114_950n)).paisa).toBe(50n);
    expect(computeCashRounding(Money.fromPaisa(115_000n)).paisa).toBe(0n);
    expect(computeCashRounding(Money.fromPaisa(0n)).paisa).toBe(0n);
  });

  it("validates non-overlapping effective periods on tax_codes and resolves by date", () => {
    const oldRate: TaxCode = {
      code: "STD",
      label: "Standard 17%",
      rateBp: 1_700n,
      kind: "standard",
      effectiveFrom: "2025-01-01",
      effectiveTo: "2025-12-31",
      flags: {},
    };
    const newRate: TaxCode = {
      code: "STD",
      label: "Standard 18%",
      rateBp: 1_800n,
      kind: "standard",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      flags: {},
    };

    expect(() => validateTaxCodes([oldRate, newRate])).not.toThrow();
    expect(findActiveTaxCode([oldRate, newRate], "STD", "2025-06-15")?.rateBp).toBe(1_700n);
    expect(findActiveTaxCode([oldRate, newRate], "STD", "2026-11-30")?.rateBp).toBe(1_800n);

    const overlapping: TaxCode = {
      ...newRate,
      effectiveFrom: "2025-12-01",
    };
    expect(() => validateTaxCodes([oldRate, overlapping])).toThrow(DomainError);
  });
});
