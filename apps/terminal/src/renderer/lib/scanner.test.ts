import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCALE_BARCODE_CONFIG,
  exceedsQuantityGuard,
  HidScannerDetector,
  parseScanInput,
  parseScaleBarcode,
} from "./scanner.js";

describe("HID Scanner detector, quantity prefix (3*), and scale barcodes (Blueprint M1 & 7.6)", () => {
  it("distinguishes fast HID scanner bursts (<=35ms inter-key) from human typing", () => {
    const detector = new HidScannerDetector({ maxInterKeyMs: 35, minLength: 6 });

    // Simulated scanner: 8961000000001 at 10ms intervals + Enter
    let now = 1000;
    const barcode = "8961000000001";
    for (const ch of barcode) {
      expect(detector.feedKey(ch, now)).toBeNull();
      now += 10;
    }
    const scanResult = detector.feedKey("Enter", now);
    expect(scanResult).toEqual({ kind: "scan", code: barcode });

    // Simulated slow human typing: 120ms intervals
    now = 5000;
    for (const ch of barcode) {
      expect(detector.feedKey(ch, now)).toBeNull();
      now += 120;
    }
    expect(detector.feedKey("Enter", now)).toBeNull();
  });

  it("parses standalone 3* quantity prefix and combined 3*barcode input into exact milli-units", () => {
    expect(parseScanInput("3*")).toEqual({ kind: "prefix_only", qtyMilli: 3_000n });
    expect(parseScanInput("2.5*")).toEqual({ kind: "prefix_only", qtyMilli: 2_500n });
    expect(parseScanInput("3*8961000000001")).toEqual({
      kind: "item_with_qty",
      qtyMilli: 3_000n,
      code: "8961000000001",
    });
    expect(parseScanInput("8961000000001")).toEqual({
      kind: "code_only",
      code: "8961000000001",
    });
  });

  it("decodes configurable EAN-13 scale barcodes for embedded weight (20) and embedded price (21)", () => {
    // Prefix 20 + item code 00105 + weight 01250 grams (1.250 kg) + check digit 4
    const weighted = parseScaleBarcode("2000105012504", DEFAULT_SCALE_BARCODE_CONFIG);
    expect(weighted).toEqual({
      mode: "weight",
      itemCode: "00105",
      weightMilli: 1_250n,
    });

    // Prefix 21 + item code 00108 + price 45000 paisa (Rs 450.00) + check digit 7
    const priced = parseScaleBarcode("2100108450007", DEFAULT_SCALE_BARCODE_CONFIG);
    expect(priced).toEqual({
      mode: "price",
      itemCode: "00108",
      totalPricePaisa: 45_000n,
    });

    // Standard EAN-13 barcode should return null
    expect(parseScaleBarcode("8961000000001", DEFAULT_SCALE_BARCODE_CONFIG)).toBeNull();
  });

  it("flags quantities exceeding the configurable quantity guard threshold (default 100)", () => {
    expect(exceedsQuantityGuard(100_000n)).toBe(false);
    expect(exceedsQuantityGuard(100_001n)).toBe(true);
    expect(exceedsQuantityGuard(50_001n, 50_000n)).toBe(true);
  });
});
