import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openLocalDatabase, runMigrations, verifyHashChain } from "@mart-pos/db";
import { computeLineValue, Money, Quantity } from "@mart-pos/domain";
import { FakeClock } from "@mart-pos/testing";
import { buildElectronWindowConfig, ELECTRON_STRICT_CSP } from "../electron-main.js";
import { CheckoutController } from "./checkout-controller.js";

const tempDirs: string[] = [];

function createTempDbPath(): { dir: string; dbPath: string; backupDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-1b-"));
  tempDirs.push(dir);
  return { dir, dbPath: join(dir, "shop.sqlite"), backupDir: join(dir, "backups") };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 1B CheckoutController, migration 0002, draft recovery, hold/recall & Electron hardening", () => {
  it("enforces AGENTS.md Rule 13 Electron hardening configuration", () => {
    const cfg = buildElectronWindowConfig("/app/preload.js");
    expect(cfg.webPreferences.contextIsolation).toBe(true);
    expect(cfg.webPreferences.nodeIntegration).toBe(false);
    expect(cfg.webPreferences.sandbox).toBe(true);
    expect(cfg.webPreferences.webSecurity).toBe(true);
    expect(ELECTRON_STRICT_CSP).toContain("default-src 'self'");
    expect(ELECTRON_STRICT_CSP).not.toContain("unsafe-inline");
    expect(ELECTRON_STRICT_CSP).not.toContain("https://");
  });

  it("persists autosaved drafts across restart, holds 3 bills and recalls in different order, then finalizes atomically", () => {
    const { dbPath, backupDir } = createTempDbPath();
    const clock = new FakeClock("2026-11-30T04:12:00.000Z");

    const conn1 = openLocalDatabase(dbPath);
    const mig = runMigrations(conn1, { clock, backupDir });
    expect(mig.appliedVersions).toContain("0002_checkout_draft_meta");

    const ctrl1 = CheckoutController.bootstrapDemoShop(conn1, clock);
    const boot = ctrl1.getBootstrapState();
    const itemA = ctrl1.lookupBarcode("8961000000001");
    const itemB = ctrl1.lookupBarcode("8961000000002");
    expect(itemA.kind).toBe("found");
    expect(itemB.kind).toBe("found");
    if (itemA.kind !== "found" || itemB.kind !== "found") return;

    // Autosave an open draft and verify crash recovery after reopen
    ctrl1.saveDraft({
      draftId: "draft-recover-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      paymentStarted: false,
      lines: [
        {
          lineId: "l1",
          itemId: itemA.item.id,
          unitId: itemA.unit.id,
          batchId: null,
          qtyMilli: 2_000n,
          unitPricePaisa: itemA.effectivePricePaisa,
          lineDiscountPaisa: 0n,
          priceOverrideReason: null,
        },
      ],
    });

    // Hold 3 bills at staggered times
    for (let i = 1; i <= 3; i += 1) {
      clock.advanceMinutes(2);
      ctrl1.holdBill({
        draftId: `held-bill-${i}`,
        shiftId: boot.shift.id,
        cashierId: boot.cashier.userId,
        customerId: null,
        billDiscountPaisa: 0n,
        paymentStarted: false,
        note: `Customer ${i}`,
        lines: [
          {
            lineId: `hl-${i}`,
            itemId: i % 2 === 0 ? itemB.item.id : itemA.item.id,
            unitId: i % 2 === 0 ? itemB.unit.id : itemA.unit.id,
            batchId: null,
            qtyMilli: BigInt(i) * 1_000n,
            unitPricePaisa: i % 2 === 0 ? itemB.effectivePricePaisa : itemA.effectivePricePaisa,
            lineDiscountPaisa: 0n,
            priceOverrideReason: null,
          },
        ],
      });
    }
    conn1.close();

    // Simulate app restart with fresh DB connection
    clock.advanceMinutes(3);
    const conn2 = openLocalDatabase(dbPath);
    const ctrl2 = new CheckoutController(
      conn2,
      clock,
      boot.tenantId,
      boot.branchId,
      boot.terminalCode,
    );

    const recovered = ctrl2.getRecoveredDraft();
    expect(recovered?.draftId).toBe("draft-recover-1");
    expect(recovered?.lines).toHaveLength(1);
    ctrl2.discardDraft("draft-recover-1");
    expect(ctrl2.getRecoveredDraft()).toBeNull();

    const heldList = ctrl2.listHeldBills();
    expect(heldList).toHaveLength(3);
    expect(heldList[0]?.ageSeconds).toBeGreaterThan(0);

    // Recall in different order: 2 -> 3 -> 1, and finalize each
    const recallOrder = ["held-bill-2", "held-bill-3", "held-bill-1"] as const;
    const billNumbers: string[] = [];
    for (const id of recallOrder) {
      const recalled = ctrl2.recallHeldBill(id);
      expect(recalled.draftId).toBe(id);
      const line = recalled.lines[0];
      expect(line).toBeDefined();
      if (!line) continue;
      const lineValue = computeLineValue(
        Money.fromPaisa(line.unitPricePaisa),
        Quantity.fromMilli(line.qtyMilli),
      ).paisa;
      const finalized = ctrl2.finalizeBill({
        draftId: recalled.draftId,
        shiftId: boot.shift.id,
        cashierId: boot.cashier.userId,
        customerId: null,
        lines: [
          {
            itemId: line.itemId,
            unitId: line.unitId,
            batchId: null,
            qtyMilli: line.qtyMilli,
            unitPricePaisa: line.unitPricePaisa,
            lineDiscountPaisa: 0n,
          },
        ],
        billDiscountPaisa: 0n,
        payments: [
          {
            method: "cash",
            amountPaisa: lineValue,
            tenderedPaisa: lineValue,
            changePaisa: 0n,
            reference: null,
          },
        ],
      });
      billNumbers.push(finalized.number);
    }

    expect(billNumbers).toEqual(["T01-2611-000001", "T01-2611-000002", "T01-2611-000003"]);
    expect(ctrl2.listHeldBills()).toHaveLength(0);
    expect(verifyHashChain(ctrl2.sales.getHashChainEntries()).valid).toBe(true);
    expect(ctrl2.stock.reconcileAll()).toHaveLength(0);
    conn2.close();
  });

  it("supports inline unknown-barcode quick add (needs_review=1), customer credit limit checks, and post-payment void logging", () => {
    const { dbPath, backupDir } = createTempDbPath();
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");

    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();

    // Unknown barcode returns not_found
    expect(ctrl.lookupBarcode("9990001112223")).toEqual({
      kind: "not_found",
      barcode: "9990001112223",
    });

    // Cashier lacks edit_items permission -> rejected without manager approval
    expect(() =>
      ctrl.quickAddItem({
        requesterUserId: boot.cashier.userId,
        barcode: "9990001112223",
        nameEn: "Local Honey 250g",
        nameUr: "شہد 250 گرام",
        baseUnit: "jar",
        taxCode: "EXEMPT",
        pricePaisa: 65_000n,
        priceIncludesTax: true,
      }),
    ).toThrow(/permission/i);

    // With manager PIN approval -> creates item flagged needs_review = 1
    const added = ctrl.quickAddItem({
      requesterUserId: boot.cashier.userId,
      barcode: "9990001112223",
      nameEn: "Local Honey 250g",
      nameUr: "شہد 250 گرام",
      baseUnit: "jar",
      taxCode: "EXEMPT",
      pricePaisa: 65_000n,
      priceIncludesTax: true,
      managerApproval: {
        approverLogin: "manager",
        approverPin: "9999",
        reason: "New delivery not in catalog",
      },
    });
    expect(added.needsReview).toBe(true);

    const dbFlag = conn.raw
      .prepare("SELECT needs_review FROM items WHERE id = ?")
      .get(added.item.id) as { needs_review: number };
    expect(dbFlag.needs_review).toBe(1);

    // Customer credit limit block + manager override
    const customer = ctrl.customers.searchCustomers("0300")[0];
    expect(customer).toBeDefined();
    if (!customer) return;

    // Customer credit limit is Rs 500 (50_000n); try Rs 650 credit -> blocked
    expect(() =>
      ctrl.finalizeBill({
        draftId: "draft-over-credit",
        shiftId: boot.shift.id,
        cashierId: boot.cashier.userId,
        customerId: customer.id,
        lines: [
          {
            itemId: added.item.id,
            unitId: added.unit.id,
            batchId: null,
            qtyMilli: 1_000n,
            unitPricePaisa: 65_000n,
            lineDiscountPaisa: 0n,
          },
        ],
        billDiscountPaisa: 0n,
        payments: [
          {
            method: "credit",
            amountPaisa: 65_000n,
            tenderedPaisa: 65_000n,
            changePaisa: 0n,
            reference: null,
          },
        ],
      }),
    ).toThrow(/credit limit/i);

    // Log void line after payment started
    const voidAuditId = ctrl.logPostPaymentLineVoid({
      requesterUserId: boot.cashier.userId,
      draftId: "draft-over-credit",
      itemId: added.item.id,
      reason: "Customer changed mind at payment",
    });
    expect(voidAuditId).toBeTruthy();

    conn.close();
  });
});
