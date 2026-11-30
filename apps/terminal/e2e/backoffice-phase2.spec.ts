import { expect, test } from "@playwright/test";
import { FakeClock } from "@mart-pos/domain";
import { createE2eEnvironment, type E2eEnvironment } from "./e2e-harness.js";

test.describe("Phase 2 Back-Office E2E — Purchasing, Stock Control, Customers/Khata, Expenses & Bulk Import (Scenarios 11-14)", () => {
  let env: E2eEnvironment;

  test.beforeEach(async () => {
    env = await createE2eEnvironment({
      clock: new FakeClock("2026-11-30T07:00:00.000Z"),
    });
  });

  test.afterEach(async () => {
    await env.dispose();
  });

  test("enforces RBAC on Phase 2 nav and exercises GRN, Stock Take, Khata payment, Expenses, and Bulk Import + Undo", async ({
    page,
  }) => {
    await page.goto(env.appUrl());
    await expect(page.getByTestId("scan-input")).toBeFocused();

    // Cashier must NOT see Phase 2 back-office nav buttons
    await expect(page.getByTestId("nav-purchasing")).toHaveCount(0);
    await expect(page.getByTestId("nav-stock")).toHaveCount(0);
    await expect(page.getByTestId("nav-customers")).toHaveCount(0);
    await expect(page.getByTestId("nav-expenses")).toHaveCount(0);
    await expect(page.getByTestId("nav-import")).toHaveCount(0);

    // Switch to Owner (owner / 0000)
    await page.getByTestId("switch-user-btn").click();
    await expect(page.getByTestId("switch-user-form")).toBeVisible();
    await page.getByTestId("switch-login-input").fill("owner");
    await page.getByTestId("switch-secret-input").fill("0000");
    await page.getByTestId("switch-submit-btn").click();

    await expect(page.getByTestId("nav-purchasing")).toBeVisible();
    await expect(page.getByTestId("nav-stock")).toBeVisible();
    await expect(page.getByTestId("nav-customers")).toBeVisible();
    await expect(page.getByTestId("nav-expenses")).toBeVisible();
    await expect(page.getByTestId("nav-import")).toBeVisible();

    // 1. Purchasing: Receive goods (GRN) with batch + expiry & verify GRN history + supplier payable
    await page.getByTestId("nav-purchasing").click();
    await expect(page.getByTestId("purchasing-view")).toBeVisible();
    await page.getByTestId("grn-invoice-no").fill("E2E-INV-100");
    await page.getByTestId("grn-qty").fill("4");
    await page.getByTestId("grn-cost").fill("300");
    await page.getByTestId("grn-batch").fill("E2E-B01");
    await page.getByTestId("grn-expiry").fill("2026-12-20");
    await page.getByTestId("grn-submit-btn").click();
    await expect(page.getByTestId("grn-history-table")).toContainText("E2E-INV-100");
    await expect(page.getByTestId("suppliers-table")).toContainText("1,200");

    // 2. Stock Control: Start stock take, enter variance count, save & approve + verify Expiry alert
    await page.getByTestId("nav-stock").click();
    await expect(page.getByTestId("stock-view")).toBeVisible();
    await expect(page.getByTestId("expiry-table")).toContainText("E2E-B01");
    await page.getByTestId("create-stock-take-btn").click();
    await expect(page.getByTestId("stock-take-table")).toBeVisible();
    await page.getByTestId("stock-count-input-0").fill("201");
    await page.getByTestId("save-counts-btn").click();
    await page.getByTestId("approve-stock-take-btn").click();
    await expect(page.getByTestId("stock-view")).toContainText("Stock ledger reconciled");

    // 3. Customers / Khata: Create customer, receive khata payment, see receipt preview
    await page.getByTestId("nav-customers").click();
    await expect(page.getByTestId("customers-view")).toBeVisible();
    await page.getByTestId("new-customer-name").fill("Nadeem Traders");
    await page.getByTestId("new-customer-phone").fill("0301-4455667");
    await page.getByTestId("new-customer-limit").fill("10000");
    await page.getByTestId("create-customer-btn").click();
    await expect(page.getByTestId("customers-table")).toContainText("Nadeem Traders");

    await page.getByTestId("khata-pay-amount").fill("500");
    await page.getByTestId("khata-pay-submit-btn").click();
    await expect(page.getByTestId("khata-receipt-preview")).toContainText("KHATA PAYMENT RECEIPT");

    // 4. Expenses & Day Book: Record expense & verify total + Day Book entry
    await page.getByTestId("nav-expenses").click();
    await expect(page.getByTestId("expenses-view")).toBeVisible();
    await page.getByTestId("expense-category").fill("Generator Fuel");
    await page.getByTestId("expense-amount").fill("1250");
    await page.getByTestId("expense-note").fill("5L petrol");
    await page.getByTestId("save-expense-btn").click();
    await expect(page.getByTestId("expenses-total-value")).toContainText("1,250");
    await expect(page.getByTestId("daybook-table")).toContainText("Generator Fuel");

    // 5. Bulk Item Import: Preview (shows 1 valid, 1 error) -> Apply -> Undo cleanly
    await page.getByTestId("nav-import").click();
    await expect(page.getByTestId("import-view")).toBeVisible();
    await page.getByTestId("import-preview-btn").click();
    await expect(page.getByTestId("import-preview-summary")).toContainText("Valid: 1 | Errors: 1");
    await expect(page.getByTestId("import-errors-table")).toContainText("UNKNOWN_TAX");
    await page.getByTestId("import-apply-btn").click();
    await expect(page.getByTestId("import-batches-table")).toContainText("APPLIED");
    const undoBtn = page.locator("[data-testid^='undo-import-']").first();
    await undoBtn.click();
    await expect(page.getByTestId("import-batches-table")).toContainText("UNDONE");
  });
});
