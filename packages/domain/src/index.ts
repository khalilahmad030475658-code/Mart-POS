/**
 * @mart-pos/domain — Pure TypeScript retail domain core (Blueprint 4.4, 5.1, 5.3).
 *
 * Invariants:
 * - Zero runtime dependencies, zero I/O, zero floating-point money math.
 * - Money is signed 64-bit integer paisa; Quantity is integer milli-units (1000 = 1.000).
 * - All time flows through Clock; tax rates are data (TaxCode); invoice total = sum of lines.
 */
export { BUSINESS_TIMEZONE, FakeClock, SystemClock, type Clock } from "./clock.js";
export { DomainError } from "./errors.js";
export {
  formatPkr,
  formatQuantity,
  type DigitStyle,
  type FormatPkrOptions,
  type GroupingStyle,
} from "./format.js";
export { MAX_PAISA_I64, MIN_PAISA_I64, maxMoney, minMoney, Money, sumMoney } from "./money.js";
export {
  allocateBillDiscount,
  applyLineDiscount,
  computeCashRounding,
  computeInvoiceTotals,
  computeLineValue,
  type ComputedInvoiceLine,
  type ComputedInvoiceTotals,
  type InvoiceLineInput,
  type InvoiceTotalsInput,
} from "./pricing.js";
export { QUANTITY_SCALE, Quantity } from "./quantity.js";
export { divRoundHalfUp } from "./rounding.js";
export {
  BASIS_POINTS_SCALE,
  computeLineTax,
  findActiveTaxCode,
  validateTaxCodes,
  type LineTaxResult,
  type TaxCode,
  type TaxKind,
} from "./tax.js";
