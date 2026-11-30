import { expect, test } from "@playwright/test";
import { FakeClock } from "@mart-pos/domain";
import { createE2eEnvironment, type E2eEnvironment } from "./e2e-harness.js";

test.describe("Phase 1D RBAC Enforcement, Blind Shift Variance Close, Reports & Encrypted Backup (Scenarios 10, 15, 20)", () => {
  let env: E2eEnvironment;

  test.beforeEach(async () => {
    env = await createE2eEnvironment({
      clock: new FakeClock("2026-11-30T07:00:00.000Z"),
    });
  });

  test.afterEach(async () => {
    await env.dispose();
  });

  test("enforces Cashier permission boundaries, closes shift via blind count with manager variance PIN, and verifies Owner reports, users, and backup drill", async ({
    page,
  }) => {
    await page.goto(env.appUrl());
    await expect(page.getByTestId("scan-input")).toBeFocused();

    // Scenario 15 (UI gate): Cashier MUST NOT see Reports, Users, or Backup navigation buttons
    await expect(page.getByTestId("nav-reports")).toHaveCount(0);
    await expect(page.getByTestId("nav-users")).toHaveCount(0);
    await expect(page.getByTestId("nav-backup")).toHaveCount(0);

    // Complete a Rs 340 cash sale so expected cash = Rs 5,000 float + Rs 340 = Rs 5,340
    await page.keyboard.type("8961000000001");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bill-total")).toContainText("340");
    await page.keyboard.press("F9");
    await expect(page.getByTestId("payment-dialog-form")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("change-due-panel")).toBeVisible();

    // Scenario 10: Open Shifts screen, enter deliberate blind count of Rs 5,000 (variance -Rs 340)
    await page.getByTestId("nav-shifts").click();
    await expect(page.getByTestId("shifts-view")).toBeVisible();
    await page.getByTestId("denom-100000").fill("5");
    await expect(page.getByTestId("blind-counted-total")).toContainText("5,000");

    // Submit without manager approval -> triggers inline Manager PIN approval box
    await page.getByTestId("blind-close-submit-btn").click();
    await expect(page.getByTestId("variance-approval-box")).toBeVisible();

    await page.getByTestId("var-mgr-login").fill("manager");
    await page.getByTestId("var-mgr-pin").fill("9999");
    await page.getByTestId("var-mgr-reason").fill("Short Rs 340 verified");
    await page.getByTestId("blind-close-submit-btn").click();

    await expect(page.getByTestId("active-shift-report")).toBeVisible();
    await expect(page.getByTestId("z-expected-cash")).toContainText("5,340");
    await expect(page.getByTestId("z-counted-cash")).toContainText("5,000");
    await expect(page.getByTestId("z-variance")).toContainText("-Rs 340");

    // Switch user via Counter PIN to Owner (login: owner, pin: 0000)
    await page.getByTestId("switch-user-btn").click();
    await expect(page.getByTestId("switch-user-form")).toBeVisible();
    await page.getByTestId("switch-login-input").fill("owner");
    await page.getByTestId("switch-secret-input").fill("0000");
    await page.getByTestId("switch-submit-btn").click();

    // Owner now sees Reports, Users, and Backup screens
    await expect(page.getByTestId("nav-reports")).toBeVisible();
    await expect(page.getByTestId("nav-users")).toBeVisible();
    await expect(page.getByTestId("nav-backup")).toBeVisible();

    // Verify Sales Report reconciles exact Rs 340 sale
    await page.getByTestId("nav-reports").click();
    await expect(page.getByTestId("report-result-table")).toContainText("340");

    // Verify Users & Roles screen lists staff + audit trail
    await page.getByTestId("nav-users").click();
    await expect(page.getByTestId("users-table")).toContainText("Ali Raza");
    await expect(page.getByTestId("audit-table")).toContainText("SHIFT_CLOSE");

    // Verify Backup screen creates encrypted backup & runs Restore Drill
    await page.getByTestId("nav-backup").click();
    await page.getByTestId("create-backup-btn").click();
    await expect(page.getByTestId("backup-history-table")).toContainText("manual");
    const firstDrillBtn = page.locator("[data-testid^='drill-backup-']").first();
    await firstDrillBtn.click();
    await expect(page.getByTestId("backup-history-table")).toContainText("Verified");
  });
});
