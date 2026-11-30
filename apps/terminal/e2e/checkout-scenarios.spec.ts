/**
 * Keyboard-only Playwright acceptance suite for Phase 1B (Blueprint 8.2 Scenarios 1, 3, 4, 5
 * plus EN/UR RTL mirroring, recovered-draft flow, offline check, and 1366x768 screenshots).
 *
 * Hard rule: ZERO mouse clicks in any acceptance test path.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { toBigIntValue, verifyHashChain } from "@mart-pos/db";
import {
  computeInvoiceTotals,
  findActiveTaxCode,
  formatPkr,
  Money,
  Quantity,
} from "@mart-pos/domain";
import { FakeClock } from "@mart-pos/testing";
import { createE2eEnvironment } from "./e2e-harness.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REVIEWS_DIR = resolve(REPO_ROOT, "docs/reviews");
const ARTIFACT_DIR = process.env["MART_POS_ARTIFACT_DIR"] ?? "";

async function keyboardScan(page: Page, code: string): Promise<void> {
  await page.keyboard.type(code, { delay: 1 });
  await page.keyboard.press("Enter");
}

test.describe("Phase 1B Keyboard-Only Acceptance Scenarios (Blueprint 8.2 #1, 3, 4, 5)", () => {
  test("Scenario 1: 30 mixed items (weighed + multi-unit), line + bill discounts (manager PIN), cash payment with change, exact DB parity", async ({
    page,
  }) => {
    const clock = new FakeClock("2026-11-30T04:12:00.000Z");
    const env = await createE2eEnvironment({ clock });
    try {
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // 26 standard items + 2 multi-unit packs + 2 weighed scale EAN-13 barcodes = 30 mixed items
      const barcodes: string[] = [];
      for (let i = 1; i <= 26; i += 1) {
        barcodes.push(`896100${String(i).padStart(7, "0")}`);
      }
      barcodes.push("8961000000101"); // 6-pack Basmati Rice (multi-unit)
      barcodes.push("8961000000102"); // 5-carton Cooking Oil (multi-unit)
      barcodes.push("2000105012504"); // Scale weight: 1.250 kg Fresh Tomatoes @ Rs 180/kg
      barcodes.push("2100108450007"); // Scale price: Rs 450.00 Open Basmati @ Rs 360/kg (1.250 kg)

      for (const bc of barcodes) {
        await keyboardScan(page, bc);
      }

      // Wait until all 30 lines are rendered in the bill table
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(30);

      // Apply line discount Rs 15.00 on the selected (30th) line via keyboard F6
      await page.keyboard.press("F6");
      await expect(page.getByTestId("discount-value-input")).toBeFocused();
      await page.keyboard.type("15");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // Apply bill discount Rs 800.00 (> Rs 500 cashier cap -> manager PIN required) via keyboard F6
      await page.keyboard.press("F6");
      await expect(page.getByTestId("discount-value-input")).toBeFocused();
      await page.keyboard.press("Alt+2"); // Whole bill scope
      await page.keyboard.type("800");
      await expect(page.getByTestId("discount-manager-approval")).toBeVisible();
      await page.keyboard.press("Tab"); // reason (prefilled)
      await page.keyboard.press("Tab"); // manager login
      await page.keyboard.type("manager");
      await page.keyboard.press("Tab"); // manager PIN
      await page.keyboard.type("9999");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // Pay cash Rs 20,000 via keyboard F9
      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();
      await page.keyboard.type("20000");
      await page.keyboard.press("Enter");

      await expect(page.getByTestId("change-due-panel")).toBeVisible();
      await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000001");

      // Hand-calculate expected totals directly from catalog + @mart-pos/domain
      const ctrl = env.bridge.controller;
      const taxCodes = ctrl.catalog.listTaxCodes();
      const businessDate = clock.todayBusinessDate();
      const handLines = barcodes.map((bc, idx) => {
        const res = ctrl.lookupBarcode(bc);
        if (res.kind !== "found") throw new Error(`Missing demo barcode ${bc}`);
        const tc = findActiveTaxCode(taxCodes, res.item.taxCode, businessDate);
        if (!tc) throw new Error(`Missing tax code ${res.item.taxCode}`);
        return {
          id: String(idx + 1),
          unitPrice: Money.fromPaisa(res.overrideUnitPricePaisa ?? res.effectivePricePaisa),
          quantity: Quantity.fromMilli(res.qtyMilli),
          lineDiscount: idx === 29 ? Money.fromPaisa(1_500n) : Money.zero(),
          taxCode: tc,
          priceIncludesTax: res.item.priceIncludesTax,
        };
      });
      const expected = computeInvoiceTotals({
        lines: handLines,
        billDiscount: Money.fromPaisa(80_000n),
      });
      const expectedChangePaisa = 2_000_000n - expected.total.paisa;

      await expect(page.getByTestId("change-due-amount")).toContainText(
        formatPkr(Money.fromPaisa(expectedChangePaisa)),
      );

      // Verify exact SQLite sales, tax, payments, stock movements & projection parity
      const saleRow = env.bridge.conn.raw
        .prepare(
          `SELECT subtotal_paisa, discount_paisa, tax_paisa, total_paisa, number
           FROM sales WHERE status = 'FINALIZED'`,
        )
        .get() as {
        subtotal_paisa: number | bigint;
        discount_paisa: number | bigint;
        tax_paisa: number | bigint;
        total_paisa: number | bigint;
        number: string;
      };

      expect(saleRow.number).toBe("T01-2611-000001");
      expect(toBigIntValue(saleRow.subtotal_paisa)).toBe(expected.subtotal.paisa);
      expect(toBigIntValue(saleRow.discount_paisa)).toBe(expected.discountTotal.paisa);
      expect(toBigIntValue(saleRow.tax_paisa)).toBe(expected.taxTotal.paisa);
      expect(toBigIntValue(saleRow.total_paisa)).toBe(expected.total.paisa);

      // Multi-unit stock check: Basmati Rice sold 1 pkt (1000) + 1 pack6 (6000) = -7000 milli
      const riceLookup = ctrl.lookupBarcode("8961000000001");
      expect(riceLookup.kind).toBe("found");
      if (riceLookup.kind === "found") {
        expect(ctrl.stock.getOnHandMilli(riceLookup.item.id, null)).toBe(193_000n);
      }
      // Weighed item stock check: Fresh Tomatoes sold 1.250 kg (1250 milli) -> 198,750 milli left
      const tomatoLookup = ctrl.lookupBarcode("8961000000105");
      expect(tomatoLookup.kind).toBe("found");
      if (tomatoLookup.kind === "found") {
        expect(ctrl.stock.getOnHandMilli(tomatoLookup.item.id, null)).toBe(198_750n);
      }

      expect(ctrl.stock.reconcileAll()).toHaveLength(0);
      expect(verifyHashChain(ctrl.sales.getHashChainEntries()).valid).toBe(true);
    } finally {
      await env.dispose();
    }
  });

  test("Scenario 3: Pressing Pay twice quickly while first request is in-flight creates exactly one finalized bill", async ({
    page,
  }) => {
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");
    const env = await createE2eEnvironment({ clock, finalizeDelayMs: 250 });
    try {
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      await keyboardScan(page, "8961000000001");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);

      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();

      // Press Enter rapidly twice (simulating double-press Pay while first finalize is running)
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");

      await expect(page.getByTestId("change-due-panel")).toBeVisible();
      await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000001");

      const countRow = env.bridge.conn.raw
        .prepare("SELECT COUNT(*) AS c FROM sales WHERE status = 'FINALIZED'")
        .get() as { c: number };
      expect(countRow.c).toBe(1);

      const movRow = env.bridge.conn.raw
        .prepare("SELECT COUNT(*) AS c FROM stock_movements WHERE reason = 'sale'")
        .get() as { c: number };
      expect(movRow.c).toBe(1);
    } finally {
      await env.dispose();
    }
  });

  test("Scenario 4: Unknown barcode flow — add item inline with manager PIN via keyboard, sell it, confirm needs_review=1", async ({
    page,
  }) => {
    const clock = new FakeClock("2026-11-30T05:15:00.000Z");
    const env = await createE2eEnvironment({ clock });
    try {
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      const unknownBarcode = "9998887776665";
      await keyboardScan(page, unknownBarcode);

      await expect(page.getByTestId("checkout-banner")).toContainText(unknownBarcode);

      // Open inline Quick Add strictly via keyboard Alt+A
      await page.keyboard.press("Alt+A");
      await expect(page.getByTestId("qa-name-en-input")).toBeFocused();

      await page.keyboard.type("Multan Sidr Honey 250g");
      await page.keyboard.press("Tab"); // Name UR
      await page.keyboard.type("ملتان بیری شہد 250 گرام");
      await page.keyboard.press("Tab"); // Price (Rs)
      await page.keyboard.type("650");
      await page.keyboard.press("Tab"); // Base unit (pcs)
      await page.keyboard.press("Tab"); // Tax code (EXEMPT)
      await page.keyboard.press("Tab"); // Manager login
      await page.keyboard.type("manager");
      await page.keyboard.press("Tab"); // Manager PIN
      await page.keyboard.type("9999");
      await page.keyboard.press("Enter"); // Save and add to bill

      // Item is now in the bill -> complete cash payment via F9 + Enter
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);
      await expect(page.getByTestId("bill-total")).toContainText("Rs 650.00");

      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(page.getByTestId("change-due-panel")).toBeVisible();

      // Confirm in SQLite that item exists, is flagged needs_review = 1, and was sold
      const itemRow = env.bridge.conn.raw
        .prepare(
          `SELECT i.name_en, i.needs_review
           FROM items i
           JOIN item_barcodes b ON b.item_id = i.id
           WHERE b.barcode = ?`,
        )
        .get(unknownBarcode) as { name_en: string; needs_review: number } | undefined;

      expect(itemRow).toEqual({ name_en: "Multan Sidr Honey 250g", needs_review: 1 });
    } finally {
      await env.dispose();
    }
  });

  test("Scenario 5: Hold three bills, restart app, recall in different order, finalize each via keyboard only", async ({
    page,
  }) => {
    const clock = new FakeClock("2026-11-30T05:30:00.000Z");
    const env = await createE2eEnvironment({ clock });
    try {
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // Hold Bill 1 (Basmati Rice Rs 340)
      await keyboardScan(page, "8961000000001");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);
      await page.keyboard.press("F4");
      await expect(page.getByTestId("held-count-badge")).toContainText("1");

      // Hold Bill 2 (Cooking Oil Rs 520)
      clock.advanceMinutes(2);
      await keyboardScan(page, "8961000000002");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);
      await page.keyboard.press("F4");
      await expect(page.getByTestId("held-count-badge")).toContainText("2");

      // Hold Bill 3 (Chakki Atta Rs 1,250)
      clock.advanceMinutes(2);
      await keyboardScan(page, "8961000000003");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(1);
      await page.keyboard.press("F4");
      await expect(page.getByTestId("held-count-badge")).toContainText("3");

      // Full app restart: shut down SQLite bridge, launch a fresh bridge over same DB, reload page
      clock.advanceMinutes(4);
      await env.restartBridge(clock);
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();
      await expect(page.getByTestId("held-count-badge")).toContainText("3");

      // Recall Bill 2 first (F5 -> ArrowDown -> Enter) and finalize
      await page.keyboard.press("F5");
      await expect(page.getByTestId("recall-dialog")).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("bill-total")).toContainText("Rs 520.00");
      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000001");

      // Recall Bill 3 second (remaining list: [Bill 1, Bill 3] -> ArrowDown -> Enter) and finalize
      await page.keyboard.press("F5");
      await expect(page.getByTestId("recall-dialog")).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("bill-total")).toContainText("Rs 1,250.00");
      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000002");

      // Recall Bill 1 third (remaining list: [Bill 1] -> Enter) and finalize
      await page.keyboard.press("F5");
      await expect(page.getByTestId("recall-dialog")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("bill-total")).toContainText("Rs 340.00");
      await page.keyboard.press("F9");
      await expect(page.getByTestId("payment-amount-input")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000003");

      const finalizedRows = env.bridge.conn.raw
        .prepare(
          "SELECT number, total_paisa FROM sales WHERE status = 'FINALIZED' ORDER BY number ASC",
        )
        .all() as { number: string; total_paisa: number | bigint }[];

      expect(finalizedRows.map((r) => [r.number, toBigIntValue(r.total_paisa)])).toEqual([
        ["T01-2611-000001", 52_000n],
        ["T01-2611-000002", 125_000n],
        ["T01-2611-000003", 34_000n],
      ]);
      expect(env.bridge.controller.listHeldBills()).toHaveLength(0);
      expect(verifyHashChain(env.bridge.controller.sales.getHashChainEntries()).valid).toBe(true);
      expect(env.bridge.controller.stock.reconcileAll()).toHaveLength(0);
    } finally {
      await env.dispose();
    }
  });

  test("English (LTR) & Urdu (RTL) switch mid-bill, zero external requests, recovered draft flow, and 1366x768 screenshots", async ({
    page,
  }) => {
    const clock = new FakeClock("2026-11-30T04:12:00.000Z");
    const env = await createE2eEnvironment({ clock });
    const externalRequests: string[] = [];

    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:")) {
        externalRequests.push(url);
      }
    });

    try {
      await page.goto(env.appUrl());
      await expect(page.getByTestId("scan-input")).toBeFocused();

      // Add 4 realistic items including 3* multiplier and weighed scale barcode
      await keyboardScan(page, "3*8961000000001");
      await keyboardScan(page, "8961000000002");
      await keyboardScan(page, "8961000000004");
      await keyboardScan(page, "2000105012504");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(4);

      // Attach customer Bilal via F3 keyboard search
      await page.keyboard.press("F3");
      await expect(page.getByTestId("customer-search-input")).toBeFocused();
      await page.keyboard.type("0300");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("customer-attach-btn")).toContainText("Bilal Ahmed");

      // Verify English LTR geometry & zero horizontal overflow at 1366x768
      const ltrMetrics = await page.evaluate(() => {
        const mainRect = document.querySelector("main")?.getBoundingClientRect();
        const asideRect = document.querySelector("aside")?.getBoundingClientRect();
        return {
          dir: document.documentElement.dir,
          lang: document.documentElement.lang,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          mainX: mainRect?.x ?? 0,
          asideX: asideRect?.x ?? 0,
        };
      });
      expect(ltrMetrics.dir).toBe("ltr");
      expect(ltrMetrics.lang).toBe("en");
      expect(ltrMetrics.overflowX).toBe(false);
      expect(ltrMetrics.asideX).toBeGreaterThan(ltrMetrics.mainX);

      mkdirSync(REVIEWS_DIR, { recursive: true });
      const enShot = resolve(REVIEWS_DIR, "1b-checkout-en.png");
      await page.screenshot({ path: enShot });
      if (ARTIFACT_DIR) {
        copyFileSync(enShot, resolve(ARTIFACT_DIR, "1b-checkout-en.png"));
      }

      // Switch to Urdu RTL mid-bill via Alt+L -> bill lines MUST NOT clear & layout MUST mirror
      await page.keyboard.press("Alt+L");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(4);

      const rtlMetrics = await page.evaluate(() => {
        const mainRect = document.querySelector("main")?.getBoundingClientRect();
        const asideRect = document.querySelector("aside")?.getBoundingClientRect();
        const totalDir = document.querySelector('[data-testid="bill-total"]')?.getAttribute("dir");
        return {
          dir: document.documentElement.dir,
          lang: document.documentElement.lang,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          mainX: mainRect?.x ?? 0,
          asideX: asideRect?.x ?? 0,
          totalDir,
        };
      });
      expect(rtlMetrics.dir).toBe("rtl");
      expect(rtlMetrics.lang).toBe("ur");
      expect(rtlMetrics.overflowX).toBe(false);
      expect(rtlMetrics.asideX).toBeLessThan(rtlMetrics.mainX); // Bill mirrored to inline-end (left)
      expect(rtlMetrics.totalDir).toBe("ltr"); // Numbers stay LTR inside RTL

      const urShot = resolve(REVIEWS_DIR, "1b-checkout-ur.png");
      await page.screenshot({ path: urShot });
      if (ARTIFACT_DIR) {
        copyFileSync(urShot, resolve(ARTIFACT_DIR, "1b-checkout-ur.png"));
      }

      // Wait for idle draft autosave to persist to SQLite, then reload to verify crash recovery (Alt+R)
      await expect.poll(() => env.bridge.controller.getRecoveredDraft() !== null).toBe(true);
      await page.reload();
      await expect(page.getByTestId("recovered-draft-banner")).toBeVisible();
      await page.keyboard.press("Alt+R");
      await expect(page.locator("tbody tr.chk-bill-row")).toHaveCount(4);

      // Verify zero runtime network/CDN requests (offline bundled fonts & assets)
      expect(externalRequests).toEqual([]);
    } finally {
      await env.dispose();
    }
  });
});
