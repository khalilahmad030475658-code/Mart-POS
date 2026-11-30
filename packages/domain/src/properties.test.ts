import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocateBillDiscount,
  computeInvoiceTotals,
  computeLineTax,
  divRoundHalfUp,
  Money,
  Quantity,
  sumMoney,
  type TaxCode,
} from "./index.js";

const arbLineValues = fc
  .array(fc.bigInt({ min: 0n, max: 10_000_000n }), { minLength: 1, maxLength: 25 })
  .map((vals) => vals.map((v) => Money.fromPaisa(v)));

describe("packages/domain property tests (fast-check, Blueprint 5.3 & 8.1)", () => {
  it("bill discount allocations always sum exactly to billDiscount and never exceed each line", () => {
    fc.assert(
      fc.property(
        arbLineValues.chain((lines) => {
          const maxDisc = sumMoney(lines).paisa;
          return fc.tuple(fc.constant(lines), fc.bigInt({ min: 0n, max: maxDisc }));
        }),
        ([lines, discPaisa]) => {
          const billDiscount = Money.fromPaisa(discPaisa);
          const allocations = allocateBillDiscount(lines, billDiscount);

          expect(allocations).toHaveLength(lines.length);
          expect(sumMoney(allocations).paisa).toBe(billDiscount.paisa);

          for (let i = 0; i < lines.length; i += 1) {
            const alloc = allocations[i];
            const line = lines[i];
            expect(alloc).toBeDefined();
            expect(line).toBeDefined();
            if (alloc && line) {
              expect(alloc.paisa >= 0n).toBe(true);
              expect(alloc.paisa <= line.paisa).toBe(true);
            }
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("half-up integer division always rounds exact .5 midpoints up and < .5 down", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.bigInt({ min: 1n, max: 10_000n }),
        (quotient, halfDenom) => {
          const denom = halfDenom * 2n;
          const exactHalf = quotient * denom + halfDenom;
          expect(divRoundHalfUp(exactHalf, denom)).toBe(quotient + 1n);

          const justBelowHalf = exactHalf - 1n;
          expect(divRoundHalfUp(justBelowHalf, denom)).toBe(quotient);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("tax is never negative and taxableNet + tax always equals lineTotal", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 50_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000n }),
        fc.boolean(),
        (linePaisa, rateBp, priceIncludesTax) => {
          const taxCode: TaxCode = {
            code: "TEST",
            label: "Test",
            rateBp,
            kind: rateBp === 0n ? "exempt" : "standard",
            effectiveFrom: "2026-01-01",
            effectiveTo: null,
            flags: {},
          };
          const res = computeLineTax(Money.fromPaisa(linePaisa), taxCode, priceIncludesTax);
          expect(res.tax.paisa >= 0n).toBe(true);
          expect(res.taxableNet.paisa >= 0n).toBe(true);
          expect(res.taxableNet.add(res.tax).paisa).toBe(res.lineTotal.paisa);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("invoice total always equals sum of rounded line totals and invoice tax equals sum of line taxes", () => {
    const arbLine = fc.record({
      unitPricePaisa: fc.bigInt({ min: 0n, max: 500_000n }),
      qtyMilli: fc.bigInt({ min: 1n, max: 50_000n }),
      lineDiscountBp: fc.bigInt({ min: 0n, max: 5_000n }),
      rateBp: fc.bigInt({ min: 0n, max: 3_000n }),
      priceIncludesTax: fc.boolean(),
    });

    fc.assert(
      fc.property(
        fc.array(arbLine, { minLength: 1, maxLength: 15 }),
        fc.bigInt({ min: 0n, max: 10_000n }),
        (rawLines, billDiscountShareBp) => {
          const prepared = rawLines.map((item, idx) => {
            const unitPrice = Money.fromPaisa(item.unitPricePaisa);
            const quantity = Quantity.fromMilli(item.qtyMilli);
            const gross = divRoundHalfUp(unitPrice.paisa * quantity.milli, 1_000n);
            const lineDisc = divRoundHalfUp(gross * item.lineDiscountBp, 10_000n);
            return {
              id: `l-${idx}`,
              unitPrice,
              quantity,
              lineDiscount: Money.fromPaisa(lineDisc),
              taxCode: {
                code: `T${idx}`,
                label: `Tax ${idx}`,
                rateBp: item.rateBp,
                kind: item.rateBp === 0n ? ("exempt" as const) : ("standard" as const),
                effectiveFrom: "2026-01-01",
                effectiveTo: null,
                flags: {},
              },
              priceIncludesTax: item.priceIncludesTax,
              postLineDisc: gross - lineDisc,
            };
          });

          const totalPostLine = prepared.reduce((acc, item) => acc + item.postLineDisc, 0n);
          const billDiscountPaisa = divRoundHalfUp(totalPostLine * billDiscountShareBp, 10_000n);

          const invoice = computeInvoiceTotals({
            lines: prepared,
            billDiscount: Money.fromPaisa(billDiscountPaisa),
          });

          const sumLineTotals = sumMoney(invoice.lines.map((l) => l.lineTotal));
          const sumLineTaxes = sumMoney(invoice.lines.map((l) => l.tax));
          const sumBillAllocs = sumMoney(invoice.lines.map((l) => l.allocatedBillDiscount));

          expect(invoice.total.paisa).toBe(sumLineTotals.paisa);
          expect(invoice.taxTotal.paisa).toBe(sumLineTaxes.paisa);
          expect(invoice.billDiscountTotal.paisa).toBe(sumBillAllocs.paisa);
          expect(invoice.taxTotal.paisa >= 0n).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });
});
