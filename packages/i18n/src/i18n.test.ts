import { describe, expect, it } from "vitest";
import {
  createTranslator,
  EN_CATALOG,
  formatBusinessDate,
  formatShiftTime,
  getLocaleDirection,
  UR_CATALOG,
} from "./index.js";

describe("@mart-pos/i18n catalogs and locale helpers (Blueprint 7.8 & Appendix E)", () => {
  it("keeps 100% key parity between English and Urdu catalogs and marks all Urdu entries needs-review", () => {
    const enKeys = Object.keys(EN_CATALOG).sort();
    const urKeys = Object.keys(UR_CATALOG).sort();

    expect(enKeys.length).toBeGreaterThan(60);
    expect(urKeys).toEqual(enKeys);

    for (const key of urKeys) {
      const entry = UR_CATALOG[key as keyof typeof UR_CATALOG];
      expect(entry.message.trim().length, `Urdu key ${key} must not be empty`).toBeGreaterThan(0);
      expect(entry.status, `Urdu key ${key} must be flagged needs-review`).toBe("needs-review");
    }
  });

  it("formats ICU messages with pluralization and parameters in both EN (LTR) and UR (RTL)", () => {
    expect(getLocaleDirection("en")).toBe("ltr");
    expect(getLocaleDirection("ur")).toBe("rtl");

    const tEn = createTranslator("en");
    const tUr = createTranslator("ur");

    expect(tEn("checkout.pay")).toBe("Pay");
    expect(tEn("checkout.heldCount", { count: 1 })).toContain("1");
    expect(tEn("checkout.heldCount", { count: 3 })).toContain("3");
    expect(tEn("error.unknownBarcode", { barcode: "8961009999999" })).toContain("8961009999999");
    expect(tEn("error.unknownBarcode", { barcode: "8961009999999" })).not.toContain("!");

    expect(tUr("checkout.pay").length).toBeGreaterThan(0);
    expect(tUr("error.unknownBarcode", { barcode: "8961009999999" })).toContain("8961009999999");
    expect(tUr("error.unknownBarcode", { barcode: "8961009999999" })).not.toContain("!");
  });

  it("formats Gregorian DD/MM/YYYY dates and 12h/24h shift times in Asia/Karachi", () => {
    expect(formatBusinessDate("2026-11-30")).toBe("30/11/2026");
    // 2026-11-30T04:12:00.000Z === 09:12 Asia/Karachi (+05:00)
    expect(formatShiftTime("2026-11-30T04:12:00.000Z", "24h")).toBe("09:12");
    expect(formatShiftTime("2026-11-30T13:42:00.000Z", "24h")).toBe("18:42");
    expect(formatShiftTime("2026-11-30T13:42:00.000Z", "12h")).toBe("06:42 PM");
  });
});
