/**
 * Module invariants:
 * - Pure integer string formatting for PKR money and milli-unit quantities (zero float math).
 * - Supports international (1,250,000) and south-asian (12,50,000) grouping (Blueprint 7.4).
 * - Optional Eastern Arabic-Indic digits for Urdu display.
 */
import { type Money } from "./money.js";
import { QUANTITY_SCALE, type Quantity } from "./quantity.js";
import { divMod, divRoundHalfUp } from "./rounding.js";

const RUPEE_PAISA = 100n;
const ARABIC_INDIC_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;

export type GroupingStyle = "international" | "south-asian";
export type DigitStyle = "latin" | "arabic-indic";

export interface FormatPkrOptions {
  readonly grouping?: GroupingStyle;
  readonly showDecimals?: boolean;
  readonly digits?: DigitStyle;
  readonly symbol?: string;
}

function groupIntegerDigits(digits: string, grouping: GroupingStyle): string {
  if (digits.length <= 3) return digits;

  if (grouping === "international") {
    const parts: string[] = [];
    for (let end = digits.length; end > 0; end -= 3) {
      const start = Math.max(0, end - 3);
      parts.unshift(digits.slice(start, end));
    }
    return parts.join(",");
  }

  // South Asian (Pakistani) grouping: last 3 digits, then pairs of 2 digits (12,50,000)
  const lastThree = digits.slice(-3);
  const leading = digits.slice(0, -3);
  const leadParts: string[] = [];
  for (let end = leading.length; end > 0; end -= 2) {
    const start = Math.max(0, end - 2);
    leadParts.unshift(leading.slice(start, end));
  }
  return `${leadParts.join(",")},${lastThree}`;
}

function localizeDigits(input: string, digits: DigitStyle): string {
  if (digits === "latin") return input;
  let out = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0) - 48;
    out += code >= 0 && code <= 9 ? (ARABIC_INDIC_DIGITS[code] ?? ch) : ch;
  }
  return out;
}

export function formatPkr(money: Money, options: FormatPkrOptions = {}): string {
  const grouping = options.grouping ?? "international";
  const showDecimals = options.showDecimals ?? true;
  const digits = options.digits ?? "latin";
  const symbol = options.symbol ?? "Rs";

  const isNegative = money.isNegative();
  const absPaisa = isNegative ? -money.paisa : money.paisa;

  let formattedNumber: string;
  if (showDecimals) {
    const { quotient: rupees, remainder: minorRem } = divMod(absPaisa, RUPEE_PAISA);
    const grouped = groupIntegerDigits(rupees.toString(10), grouping);
    const frac = minorRem.toString(10).padStart(2, "0");
    formattedNumber = `${grouped}.${frac}`;
  } else {
    const roundedRupees = divRoundHalfUp(absPaisa, RUPEE_PAISA);
    formattedNumber = groupIntegerDigits(roundedRupees.toString(10), grouping);
  }

  const localized = localizeDigits(formattedNumber, digits);
  const sign = isNegative ? "-" : "";
  return `${sign}${symbol} ${localized}`;
}

export function formatQuantity(quantity: Quantity, digits: DigitStyle = "latin"): string {
  const isNegative = quantity.isNegative();
  const absMilli = isNegative ? -quantity.milli : quantity.milli;
  const whole = absMilli / QUANTITY_SCALE;
  const frac = absMilli % QUANTITY_SCALE;

  let raw: string;
  if (frac === 0n) {
    raw = whole.toString(10);
  } else {
    const fracTrimmed = frac.toString(10).padStart(3, "0").replace(/0+$/, "");
    raw = `${whole.toString(10)}.${fracTrimmed}`;
  }

  const sign = isNegative ? "-" : "";
  return `${sign}${localizeDigits(raw, digits)}`;
}
