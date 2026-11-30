/**
 * Module invariants (Blueprint M1, M13, 7.6):
 * - Distinguishes HID keyboard-wedge barcode scanners from manual typing via inter-key timing.
 * - Parses quantity prefix expressions (3*, 2.5*, 3*barcode) strictly into integer milli-units.
 * - Decodes configurable EAN-13 weighing-scale barcodes (embedded weight or embedded price)
 *   using exact BigInt arithmetic (never floating point).
 */
import { Quantity } from "@mart-pos/domain";

export interface HidScannerOptions {
  readonly maxInterKeyMs?: number;
  readonly minLength?: number;
  readonly prefix?: string;
  readonly suffix?: string;
}

export type HidScanEvent = { readonly kind: "scan"; readonly code: string };

export class HidScannerDetector {
  private readonly maxInterKeyMs: number;
  private readonly minLength: number;
  private readonly prefix: string;
  private readonly suffix: string;
  private buffer = "";
  private lastKeyAtMs: number | null = null;

  public constructor(options: HidScannerOptions = {}) {
    this.maxInterKeyMs = options.maxInterKeyMs ?? 35;
    this.minLength = options.minLength ?? 4;
    this.prefix = options.prefix ?? "";
    this.suffix = options.suffix ?? "Enter";
  }

  public reset(): void {
    this.buffer = "";
    this.lastKeyAtMs = null;
  }

  public feedKey(key: string, timestampMs: number): HidScanEvent | null {
    if (key === this.suffix) {
      const candidate = this.buffer;
      const lastMs = this.lastKeyAtMs;
      this.reset();
      if (
        lastMs !== null &&
        timestampMs - lastMs <= this.maxInterKeyMs * 2 &&
        candidate.length >= this.minLength
      ) {
        const stripped =
          this.prefix && candidate.startsWith(this.prefix)
            ? candidate.slice(this.prefix.length)
            : candidate;
        if (stripped.length >= this.minLength) {
          return { kind: "scan", code: stripped };
        }
      }
      return null;
    }

    if (key.length !== 1) {
      return null;
    }

    if (this.lastKeyAtMs !== null && timestampMs - this.lastKeyAtMs > this.maxInterKeyMs) {
      this.buffer = key;
    } else {
      this.buffer += key;
    }
    this.lastKeyAtMs = timestampMs;
    return null;
  }
}

export type ParsedScanInput =
  | { readonly kind: "empty" }
  | { readonly kind: "prefix_only"; readonly qtyMilli: bigint }
  | { readonly kind: "item_with_qty"; readonly qtyMilli: bigint; readonly code: string }
  | { readonly kind: "code_only"; readonly code: string };

export function parseScanInput(raw: string): ParsedScanInput {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "empty" };

  const starIndex = trimmed.indexOf("*");
  if (starIndex > 0) {
    const qtyPart = trimmed.slice(0, starIndex).trim();
    const rest = trimmed.slice(starIndex + 1).trim();
    if (/^\d+(?:\.\d{1,3})?$/.test(qtyPart)) {
      const qtyMilli = Quantity.fromDecimalString(qtyPart).milli;
      if (qtyMilli > 0n) {
        if (!rest) {
          return { kind: "prefix_only", qtyMilli };
        }
        return { kind: "item_with_qty", qtyMilli, code: rest };
      }
    }
  }

  return { kind: "code_only", code: trimmed };
}

export interface ScaleBarcodePattern {
  readonly prefix: string;
  readonly mode: "weight" | "price";
  readonly codeStart: number;
  readonly codeLength: number;
  readonly valueStart: number;
  readonly valueLength: number;
}

export interface ScaleBarcodeConfig {
  readonly enabled: boolean;
  readonly totalLength: number;
  readonly patterns: readonly ScaleBarcodePattern[];
}

export const DEFAULT_SCALE_BARCODE_CONFIG: ScaleBarcodeConfig = {
  enabled: true,
  totalLength: 13,
  patterns: [
    // Prefix 20 + 5-digit PLU/item code + 5-digit weight in grams (01250 -> 1.250 kg) + check digit
    { prefix: "20", mode: "weight", codeStart: 2, codeLength: 5, valueStart: 7, valueLength: 5 },
    // Prefix 21 + 5-digit PLU/item code + 5-digit total price in paisa (45000 -> Rs 450.00) + check digit
    { prefix: "21", mode: "price", codeStart: 2, codeLength: 5, valueStart: 7, valueLength: 5 },
  ],
};

export type DecodedScaleBarcode =
  | { readonly mode: "weight"; readonly itemCode: string; readonly weightMilli: bigint }
  | { readonly mode: "price"; readonly itemCode: string; readonly totalPricePaisa: bigint };

export function parseScaleBarcode(
  barcode: string,
  config: ScaleBarcodeConfig = DEFAULT_SCALE_BARCODE_CONFIG,
): DecodedScaleBarcode | null {
  if (!config.enabled) return null;
  const trimmed = barcode.trim();
  if (trimmed.length !== config.totalLength || !/^\d+$/.test(trimmed)) {
    return null;
  }

  for (const pat of config.patterns) {
    if (!trimmed.startsWith(pat.prefix)) continue;
    const itemCode = trimmed.slice(pat.codeStart, pat.codeStart + pat.codeLength);
    const rawValue = trimmed.slice(pat.valueStart, pat.valueStart + pat.valueLength);
    if (!/^\d+$/.test(rawValue)) continue;
    const numericVal = BigInt(rawValue);
    if (numericVal <= 0n) continue;

    if (pat.mode === "weight") {
      // Grams equal milli-kilograms (1 g = 1 milli-kg, 1000 g = 1000 milli = 1.000 kg)
      return { mode: "weight", itemCode, weightMilli: numericVal };
    }
    return { mode: "price", itemCode, totalPricePaisa: numericVal };
  }

  return null;
}

export const DEFAULT_QTY_GUARD_THRESHOLD_MILLI = 100_000n;

export function exceedsQuantityGuard(
  qtyMilli: bigint,
  thresholdMilli: bigint = DEFAULT_QTY_GUARD_THRESHOLD_MILLI,
): boolean {
  return qtyMilli > thresholdMilli;
}
