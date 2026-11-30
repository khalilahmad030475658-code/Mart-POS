import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { FakeClock } from "@mart-pos/domain";
import { createE2eEnvironment, type E2eEnvironment } from "./e2e-harness.js";

test.describe("Phase 1C Hardware Diagnostics, Print Queue & Golden Thermal Receipts (Scenario 6)", () => {
  let env: E2eEnvironment;

  test.beforeEach(async () => {
    env = await createE2eEnvironment({
      clock: new FakeClock("2026-11-30T06:00:00.000Z"),
    });
  });

  test.afterEach(async () => {
    await env.dispose();
  });

  test("Scenario 6: unplugged printer at payment saves bill, warns calmly without blocking, retries cleanly, and captures EN/UR 80mm receipt golden screenshots", async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:")) {
        externalRequests.push(url);
      }
    });

    await page.goto(env.appUrl());
    await expect(page.getByTestId("scan-input")).toBeFocused();

    // Unplug simulated printer before completing checkout
    env.bridge.controller.hardware.setSimulatedFault("unplugged");

    // Scan item and complete cash payment strictly via keyboard
    await page.keyboard.type("8961000000001");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bill-total")).toContainText("340");

    await page.keyboard.press("F9");
    await expect(page.getByTestId("payment-dialog-form")).toBeVisible();
    await page.keyboard.press("Enter");

    // Bill saved cleanly + Change Due shown + calm printer-problem banner with Retry button
    await expect(page.getByTestId("change-due-panel")).toBeVisible();
    await expect(page.getByTestId("saved-bill-number")).toContainText("T01-2611-000001");
    await expect(page.getByTestId("checkout-banner")).toContainText("Printer problem");
    await expect(page.getByTestId("retry-print-banner-btn")).toBeVisible();

    // Verify checkout is NOT blocked: scan next item immediately works or reconnect & retry works
    env.bridge.controller.hardware.setSimulatedFault("ok");
    await page.getByTestId("retry-print-banner-btn").click();
    await expect(page.getByTestId("checkout-toast")).toContainText("T01-2611-000001");

    // Open Hardware Diagnostics screen
    await page.getByTestId("nav-hardware").click();
    await expect(page.getByTestId("hardware-view")).toBeVisible();
    await expect(page.getByTestId("print-queue-table")).toContainText("T01-2611-000001");
    await expect(page.getByTestId("print-queue-table")).toContainText("PRINTED");

    // Test weighing scale decoder, drawer kick, test print & zero-PII support bundle
    await page.getByTestId("hw-scale-test-btn").click();
    await expect(page.getByTestId("hw-scale-result")).toContainText("PLU: 00105");

    await page.getByTestId("hw-test-drawer-btn").click();
    await page.getByTestId("hw-test-print-btn").click();
    await page.getByTestId("hw-support-bundle-btn").click();
    const bundleText = await page.getByTestId("hw-support-bundle-output").textContent();
    expect(bundleText).toContain('"includesSalesOrCustomerData": false');
    expect(bundleText).not.toContain("T01-2611-000001");

    // Capture golden-image thermal receipt previews (80mm EN LTR & 80mm UR RTL with bundled Noto Naskh Arabic)
    await page.setViewportSize({ width: 1366, height: 1500 });
    await page.getByTestId("preview-lang-en").click();
    await expect(page.getByTestId("receipt-preview-paper")).toContainText("Al-Madina Super Mart");
    const receiptPaper = page.getByTestId("receipt-preview-paper");
    await receiptPaper.screenshot({
      path: resolve(import.meta.dirname, "../../../docs/reviews/1c-receipt-en-80mm.png"),
    });

    await page.getByTestId("preview-lang-ur").click();
    await expect(page.getByTestId("receipt-preview-paper")).toContainText("المدینہ سپر مارٹ");
    await receiptPaper.screenshot({
      path: resolve(import.meta.dirname, "../../../docs/reviews/1c-receipt-ur-80mm.png"),
    });

    expect(externalRequests).toEqual([]);
  });
});
