/**
 * Phase 2 Comprehensive Scenario Tests (Blueprint 8.2 Scenarios 11, 12, 13, 14 + M9 Expenses/Day Book).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateUuidV7, openLocalDatabase, runMigrations, toBigIntValue } from "@mart-pos/db";
import { DomainError, FakeClock } from "@mart-pos/domain";
import { parseXlsxRows } from "../exports/tabular-export.js";
import { CheckoutController } from "./checkout-controller.js";

const tempDirs: string[] = [];

function createTestContext(isoTime = "2026-11-30T07:00:00.000Z") {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-p2-"));
  tempDirs.push(dir);
  const clock = new FakeClock(isoTime);
  const conn = openLocalDatabase(join(dir, "shop.sqlite"));
  runMigrations(conn, { clock, backupDir: join(dir, "backups") });
  const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
  const users = ctrl.auth.listUsers();
  const cashier = users.find((u) => u.login === "ali");
  const manager = users.find((u) => u.login === "manager");
  const owner = users.find((u) => u.login === "owner");
  if (!cashier || !manager || !owner) {
    throw new Error("Bootstrap demo users missing.");
  }
  return { dir, clock, conn, ctrl, cashier, manager, owner };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 2 — Purchasing, Stock Control, Customers/Khata, Expenses & Bulk Import (Scenarios 11-14)", () => {
  it("Scenario 11: imports 10,000-row CSV with 300 errors -> reports all 300 -> imports 9,700 -> Undo reverses cleanly + XLSX round-trip", () => {
    const { conn, ctrl, owner } = createTestContext();
    try {
      const countItems = (): number => {
        const r = conn.raw
          .prepare("SELECT COUNT(*) AS c FROM items WHERE tenant_id = ?")
          .get(ctrl.tenantId) as { c: number };
        return r.c;
      };
      const baselineItems = countItems();

      const rows: string[] = [
        "code,name_en,name_ur,base_unit,tax_code,price_rs,barcode,category,reorder_level",
      ];
      // 9,700 valid rows
      for (let i = 1; i <= 9_700; i += 1) {
        const code = `IMP10K-${String(i).padStart(5, "0")}`;
        const bc = `896900${String(i).padStart(7, "0")}`;
        rows.push(`${code},Import Grocery Item ${i},آئٹم ${i},pcs,STD_18,125.50,${bc},Dry Goods,5`);
      }
      // 300 deliberate errors (100 missing name, 100 bad tax code, 100 negative/invalid price or duplicate barcode)
      for (let e = 1; e <= 100; e += 1) {
        rows.push(`ERR-N-${e},,نام,pcs,STD_18,100.00,896991${String(e).padStart(7, "0")},Misc,1`);
      }
      for (let e = 1; e <= 100; e += 1) {
        rows.push(
          `ERR-T-${e},Bad Tax ${e},,pcs,NO_SUCH_TAX,100.00,896992${String(e).padStart(7, "0")},Misc,1`,
        );
      }
      for (let e = 1; e <= 100; e += 1) {
        rows.push(
          `ERR-P-${e},Negative Price ${e},,pcs,STD_18,-45.00,896993${String(e).padStart(7, "0")},Misc,1`,
        );
      }

      const csvBuffer = Buffer.from(rows.join("\n"), "utf8");

      // 1. Preview reports exact 10,000 total, 9,700 valid, 300 errors
      const preview = ctrl.importer.previewImport({
        filename: "catalog-10k.csv",
        format: "csv",
        buffer: csvBuffer,
      });
      expect(preview.totalRows).toBe(10_000);
      expect(preview.validCount).toBe(9_700);
      expect(preview.errorCount).toBe(300);
      expect(preview.errors).toHaveLength(300);

      // 2. Apply inserts all 9,700 valid items atomically in ONE transaction
      const applied = ctrl.importer.applyImportBatch({
        actorId: owner.id,
        filename: "catalog-10k.csv",
        format: "csv",
        buffer: csvBuffer,
      });
      expect(applied.appliedCount).toBe(9_700);
      expect(applied.errorCount).toBe(300);
      expect(countItems()).toBe(baselineItems + 9_700);

      // Verify barcode + FTS lookup works on newly imported items
      const hit = ctrl.catalog.findByBarcode("8969000009700");
      expect(hit).toBeDefined();
      expect(hit?.effectivePricePaisa).toBe(12_550n);

      // 3. Undo reverses the entire 9,700-item batch cleanly
      const undone = ctrl.importer.undoImportBatch({
        actorId: owner.id,
        batchId: applied.batchId,
      });
      expect(undone.deletedCount).toBe(9_700);
      expect(undone.deactivatedCount).toBe(0);
      expect(countItems()).toBe(baselineItems);
      expect(ctrl.catalog.findByBarcode("8969000009700")).toBeUndefined();

      // 4. OOXML .xlsx template round-trip import & undo
      const tpl = ctrl.importer.generateTemplate("xlsx");
      const xlsxBuf = Buffer.from(tpl.dataBase64, "base64");
      const xlsxApplied = ctrl.importer.applyImportBatch({
        actorId: owner.id,
        filename: tpl.filename,
        format: "xlsx",
        buffer: xlsxBuf,
      });
      expect(xlsxApplied.appliedCount).toBe(2);
      expect(xlsxApplied.errorCount).toBe(0);
      const xlsxUndone = ctrl.importer.undoImportBatch({
        actorId: owner.id,
        batchId: xlsxApplied.batchId,
      });
      expect(xlsxUndone.deletedCount).toBe(2);
      expect(countItems()).toBe(baselineItems);
    } finally {
      conn.close();
    }
  }, 30_000);

  it("Scenario 12: PO -> Carton GRN with batch/expiry/free goods -> exact weighted avg cost without changing past sale cost -> supplier ledger, return, payment & ZPL", () => {
    const { clock, conn, ctrl, cashier, owner } = createTestContext();
    try {
      const flour = ctrl.catalog.findByCode("SKU-00001");
      if (!flour) throw new Error("Seeded SKU-00001 missing.");

      // Add a carton unit (1 carton = 5 base units = factor_to_base_milli 5000)
      const cartonUnitId = generateUuidV7(clock);
      conn.raw
        .prepare(
          `INSERT INTO item_units (id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base, created_at, updated_at, version)
           VALUES (?, ?, ?, 'carton5', 5000, 0, ?, ?, 1)`,
        )
        .run(cartonUnitId, ctrl.tenantId, flour.item.id, clock.nowUtcIso(), clock.nowUtcIso());

      // Check initial avg_cost_paisa and finalize a sale BEFORE GRN to freeze past sale cost
      const beforeCostRow = conn.raw
        .prepare("SELECT avg_cost_paisa FROM items WHERE tenant_id = ? AND id = ?")
        .get(ctrl.tenantId, flour.item.id) as { avg_cost_paisa: number | bigint };
      const initialAvgCost = toBigIntValue(beforeCostRow.avg_cost_paisa);
      expect(initialAvgCost).toBeGreaterThan(0n);

      const boot = ctrl.getBootstrapState();
      const pastSale = ctrl.sales.finalizeBill({
        draftId: generateUuidV7(clock),
        shiftId: boot.shift.id,
        cashierId: cashier.id,
        customerId: null,
        billDiscountPaisa: 0n,
        lines: [
          {
            itemId: flour.item.id,
            unitId: flour.unit.id,
            batchId: null,
            qtyMilli: 1_000n,
            unitPricePaisa: flour.effectivePricePaisa,
            lineDiscountPaisa: 0n,
          },
        ],
        payments: [
          {
            method: "cash",
            amountPaisa: flour.effectivePricePaisa,
            tenderedPaisa: flour.effectivePricePaisa,
            changePaisa: 0n,
            reference: null,
          },
        ],
      });

      const readPastSaleCost = (): bigint => {
        const row = conn.raw
          .prepare("SELECT cost_paisa FROM sale_lines WHERE tenant_id = ? AND sale_id = ?")
          .get(ctrl.tenantId, pastSale.id) as { cost_paisa: number | bigint };
        return toBigIntValue(row.cost_paisa);
      };
      expect(readPastSaleCost()).toBe(initialAvgCost);

      // Create supplier & PO for 4 cartons @ Rs 1,500/carton (Rs 300/unit)
      const supplier = ctrl.purchasing.createSupplier({
        name: "Faisalabad Flour Mills",
        phone: "041-2600111",
        termsDays: 21,
        actorId: owner.id,
      });
      const po = ctrl.purchasing.createPurchaseOrder({
        supplierId: supplier.id,
        expectedDate: "2026-12-05",
        approveImmediately: false,
        actorId: owner.id,
        lines: [
          {
            itemId: flour.item.id,
            unitId: cartonUnitId,
            orderedMilli: 4_000n, // 4 cartons
            unitCostPaisa: 150_000n, // Rs 1,500 per carton
          },
        ],
      });
      expect(po.status).toBe("DRAFT");
      ctrl.purchasing.approvePurchaseOrder(po.id, owner.id);
      const waText = ctrl.purchasing.formatPurchaseOrderWhatsApp(po.id);
      expect(waText).toContain(po.poNumber);
      expect(waText).toContain("Faisalabad Flour Mills");

      // Current stock of SKU-00001 before GRN = 200 (opening) - 1 (sold) = 199 base units
      // Receive partial GRN: 2 cartons paid + 1 carton free = 15 base units added!
      // Cost of 2 cartons = 2 * 150,000 = 300,000 paisa (Rs 3,000)
      const grn1 = ctrl.purchasing.receiveGoods({
        supplierId: supplier.id,
        supplierInvoiceNo: "FFM-INV-901",
        poId: po.id,
        actorId: owner.id,
        lines: [
          {
            itemId: flour.item.id,
            unitId: cartonUnitId,
            receivedMilli: 2_000n, // 2 cartons paid
            freeQtyMilli: 1_000n, // 1 carton free
            unitCostPaisa: 150_000n,
            batchNo: "FLR-2611",
            expiryDate: "2026-12-20",
          },
        ],
      });
      expect(grn1.totalPaisa).toBe(300_000n);
      expect(grn1.createdBatchIds).toHaveLength(1);

      // PO is now PARTIALLY_RECEIVED
      const poAfter1 = ctrl.purchasing.listPurchaseOrders(10).find((p) => p.id === po.id);
      expect(poAfter1?.status).toBe("PARTIALLY_RECEIVED");

      // Stock reconciliation MUST be 100% empty
      expect(ctrl.stock.reconcileAll()).toEqual([]);

      // Historical sale cost MUST NEVER change after GRN!
      expect(readPastSaleCost()).toBe(initialAvgCost);

      // Exact weighted average cost:
      // Existing: 199 units * 32,000 paisa = 6,368,000 paisa
      // New GRN:  +15 units for 300,000 paisa -> combined 6,668,000 / 214 = 31,158.878... -> 31,159 paisa
      const afterCostRow = conn.raw
        .prepare("SELECT avg_cost_paisa FROM items WHERE tenant_id = ? AND id = ?")
        .get(ctrl.tenantId, flour.item.id) as { avg_cost_paisa: number | bigint };
      expect(toBigIntValue(afterCostRow.avg_cost_paisa)).toBe(31_159n);

      // Receive remaining 2 cartons against PO -> PO transitions to RECEIVED
      const grn2 = ctrl.purchasing.receiveGoods({
        supplierId: supplier.id,
        supplierInvoiceNo: "FFM-INV-902",
        poId: po.id,
        actorId: owner.id,
        lines: [
          {
            itemId: flour.item.id,
            unitId: cartonUnitId,
            receivedMilli: 2_000n,
            unitCostPaisa: 150_000n,
            batchNo: "FLR-2612",
            expiryDate: "2027-01-25",
          },
        ],
      });
      expect(grn2.totalPaisa).toBe(300_000n);
      const poAfter2 = ctrl.purchasing.listPurchaseOrders(10).find((p) => p.id === po.id);
      expect(poAfter2?.status).toBe("RECEIVED");

      // Supplier payable = 300,000 + 300,000 = 600,000 paisa
      expect(ctrl.purchasing.getSupplierBalancePaisa(supplier.id)).toBe(600_000n);

      // Supplier return of 1 carton @ Rs 1,500 reduces stock (-5 base units) & payable (-150,000)
      const sret = ctrl.purchasing.createSupplierReturn({
        supplierId: supplier.id,
        grnId: grn1.id,
        reason: "Torn bags on delivery",
        actorId: owner.id,
        lines: [
          {
            itemId: flour.item.id,
            unitId: cartonUnitId,
            batchId: grn1.createdBatchIds[0] ?? null,
            qtyMilli: 1_000n,
            unitCostPaisa: 150_000n,
          },
        ],
      });
      expect(sret.totalPaisa).toBe(150_000n);
      expect(ctrl.purchasing.getSupplierBalancePaisa(supplier.id)).toBe(450_000n);

      // Supplier payment of Rs 2,000 (200,000 paisa) -> remaining payable Rs 2,500 (250,000 paisa)
      const paid = ctrl.purchasing.recordSupplierPayment({
        supplierId: supplier.id,
        amountPaisa: 200_000n,
        method: "bank",
        reference: "IBFT-7788",
        actorId: owner.id,
      });
      expect(paid.newBalancePaisa).toBe(250_000n);

      // Statement PDF & text match payable to the paisa
      const stmt = ctrl.purchasing.getSupplierStatement(supplier.id);
      expect(stmt.entries).toHaveLength(4);
      expect(stmt.entries[stmt.entries.length - 1]?.runningBalancePaisa).toBe(250_000n);
      expect(Buffer.from(stmt.pdfBase64, "base64").toString("ascii", 0, 5)).toBe("%PDF-");

      // Barcode labels generated with valid ZPL
      const labels = ctrl.purchasing.generateGrnBarcodeLabels(grn1.id);
      expect(labels).toHaveLength(1);
      expect(labels[0]?.zpl).toContain("^XA");
      expect(labels[0]?.zpl).toContain("^XZ");

      // Still zero stock reconciliation mismatches!
      expect(ctrl.stock.reconcileAll()).toEqual([]);
    } finally {
      conn.close();
    }
  });

  it("Scenario 13: Stock Adjustment + Stock Take variance approval + Expiry 30/60/90d buckets + Inventory Valuation reconciliation", () => {
    const { conn, ctrl, owner } = createTestContext("2026-11-30T07:00:00.000Z");
    try {
      const flour = ctrl.catalog.findByCode("SKU-00001");
      const sugar = ctrl.catalog.findByCode("SKU-00002");
      if (!flour || !sugar) throw new Error("Seeded items missing.");

      // 1. Stock adjustment with mandatory reason code (damage: -3 units)
      ctrl.stockControl.createStockAdjustment({
        reasonCode: "damage",
        note: "Water spill in storeroom",
        approvedBy: owner.id,
        lines: [{ itemId: flour.item.id, qtyDeltaMilli: -3_000n }],
      });
      expect(ctrl.stock.reconcileAll()).toEqual([]);

      // 2. Stock take with deliberate variances on 2 items
      const take = ctrl.stockControl.createStockTake({
        scope: "Staples Count",
        itemIds: [flour.item.id, sugar.item.id],
        actorId: owner.id,
      });
      expect(take.lines).toHaveLength(2);
      const flourLine = take.lines.find((l) => l.itemId === flour.item.id);
      const sugarLine = take.lines.find((l) => l.itemId === sugar.item.id);
      if (!flourLine || !sugarLine) throw new Error("Stock take lines missing.");

      expect(flourLine.systemMilli).toBe(197_000n); // 200 - 3 damaged
      const reviewed = ctrl.stockControl.recordStockTakeCounts({
        stockTakeId: take.id,
        counts: [
          { lineId: flourLine.id, countedMilli: 192_000n }, // -5 variance
          { lineId: sugarLine.id, countedMilli: 204_000n }, // +4 variance
        ],
      });
      expect(reviewed.status).toBe("REVIEW");
      expect(reviewed.lines.find((l) => l.id === flourLine.id)?.varianceMilli).toBe(-5_000n);
      expect(reviewed.lines.find((l) => l.id === sugarLine.id)?.varianceMilli).toBe(4_000n);

      const approved = ctrl.stockControl.approveStockTake({
        stockTakeId: take.id,
        approvedBy: owner.id,
      });
      expect(approved.stockTake.status).toBe("APPROVED");
      expect(approved.movementsPosted).toBe(2);
      expect(ctrl.stock.reconcileAll()).toEqual([]);

      // Verify Inventory Valuation report reflects adjusted quantities cleanly
      const valuation = ctrl.reports.runReport({ reportId: "inventory_valuation" });
      const flourRow = valuation.rows.find((r) => r["code"] === "SKU-00001");
      const sugarRow = valuation.rows.find((r) => r["code"] === "SKU-00002");
      expect(flourRow?.["onHand"]).toBe("192");
      expect(sugarRow?.["onHand"]).toBe("204");

      // 3. Expiry buckets (expired, 30d, 60d, 90d)
      const sup = ctrl.purchasing.listSuppliers()[0];
      if (!sup) throw new Error("Default supplier missing.");
      ctrl.purchasing.receiveGoods({
        supplierId: sup.id,
        supplierInvoiceNo: "EXP-CHECK-1",
        actorId: owner.id,
        lines: [
          {
            itemId: flour.item.id,
            unitId: flour.unit.id,
            receivedMilli: 2_000n,
            unitCostPaisa: 30_000n,
            batchNo: "B-EXP",
            expiryDate: "2026-11-20", // expired
          },
          {
            itemId: flour.item.id,
            unitId: flour.unit.id,
            receivedMilli: 2_000n,
            unitCostPaisa: 30_000n,
            batchNo: "B-30D",
            expiryDate: "2026-12-15", // 15d -> 30d bucket
          },
          {
            itemId: sugar.item.id,
            unitId: sugar.unit.id,
            receivedMilli: 2_000n,
            unitCostPaisa: 15_000n,
            batchNo: "B-60D",
            expiryDate: "2027-01-15", // 46d -> 60d bucket
          },
          {
            itemId: sugar.item.id,
            unitId: sugar.unit.id,
            receivedMilli: 2_000n,
            unitCostPaisa: 15_000n,
            batchNo: "B-90D",
            expiryDate: "2027-02-15", // 77d -> 90d bucket
          },
        ],
      });
      const buckets = ctrl.stockControl.getExpiryBuckets();
      expect(buckets.find((b) => b.batchNo === "B-EXP")?.bucket).toBe("expired");
      expect(buckets.find((b) => b.batchNo === "B-30D")?.bucket).toBe("30d");
      expect(buckets.find((b) => b.batchNo === "B-60D")?.bucket).toBe("60d");
      expect(buckets.find((b) => b.batchNo === "B-90D")?.bucket).toBe("90d");
      expect(ctrl.stock.reconcileAll()).toEqual([]);
    } finally {
      conn.close();
    }
  });

  it("Scenario 14 + M9 Expenses/Day Book + RBAC: credit limit override, khata payment + receipt, deactivate preserves balance, Day Book profit & XLSX", async () => {
    const { clock, conn, ctrl, cashier, owner } = createTestContext();
    try {
      const flour = ctrl.catalog.findByCode("SKU-00001");
      if (!flour) throw new Error("Seeded SKU-00001 missing.");
      const boot = ctrl.getBootstrapState();

      // Create customer with tight Rs 200 credit limit (20,000 paisa)
      const cust = ctrl.customers.createCustomer(
        { name: "Kamran General Store", phone: "0300-7778899", creditLimitPaisa: 20_000n },
        owner.id,
      );

      // 1. Credit sale of Rs 340 (34,000 paisa) exceeds Rs 200 limit -> BLOCKED without override
      const overLimitInput = {
        draftId: generateUuidV7(clock),
        shiftId: boot.shift.id,
        cashierId: cashier.id,
        customerId: cust.id,
        billDiscountPaisa: 0n,
        lines: [
          {
            itemId: flour.item.id,
            unitId: flour.unit.id,
            batchId: null,
            qtyMilli: 1_000n,
            unitPricePaisa: 34_000n,
            lineDiscountPaisa: 0n,
          },
        ],
        payments: [
          {
            method: "credit" as const,
            amountPaisa: 34_000n,
            tenderedPaisa: 34_000n,
            changePaisa: 0n,
            reference: null,
          },
        ],
      };
      expect(() => ctrl.sales.finalizeBill(overLimitInput)).toThrowError(/credit limit/i);

      // 2. Manager PIN override logged -> credit sale succeeds
      const approval = ctrl.auth.verifyManagerApproval({
        requesterUserId: cashier.id,
        approverLogin: "manager",
        approverPin: "9999",
        requiredPermission: "credit_override",
        action: "CREDIT_LIMIT_OVERRIDE",
        entity: "customer",
        entityId: cust.id,
        reason: "Regular buyer pays Friday",
      });
      ctrl.sales.finalizeBill({
        ...overLimitInput,
        draftId: generateUuidV7(clock),
        creditOverrideAuditId: approval.auditId,
      });

      expect(ctrl.customers.getCustomerById(cust.id)?.balancePaisa).toBe(34_000n);

      // 3. Receive partial khata payment of Rs 140 (14,000 paisa) via IPC channel (prints thermal receipt!)
      const payRes = (await ctrl.handleWireChannel("customers:recordPayment", {
        actorId: owner.id,
        customerId: cust.id,
        amountPaisa: "14000",
        method: "cash",
        reference: "KHT-001",
        printReceipt: true,
      })) as { newBalancePaisa: string; printed: boolean };
      expect(payRes.newBalancePaisa).toBe("20000");
      expect(payRes.printed).toBe(true);
      expect(ctrl.fakePrinter.getRecordedWrites().length).toBeGreaterThanOrEqual(1);

      // 4. Customer statement reconciles exact Rs 200 balance + PDF valid
      const stmt = ctrl.customers.getCustomerStatement(cust.id);
      expect(stmt.entries).toHaveLength(2);
      expect(stmt.entries[1]?.runningBalancePaisa).toBe(20_000n);
      expect(stmt.statementText).toContain("Rs 200");
      expect(Buffer.from(stmt.pdfBase64, "base64").toString("ascii", 0, 5)).toBe("%PDF-");

      // 5. Deactivate customer NEVER deletes and preserves exact Rs 200 balance!
      ctrl.customers.deactivateCustomer(cust.id, owner.id);
      expect(ctrl.customers.getCustomerById(cust.id, false)).toBeUndefined();
      const inactive = ctrl.customers.getCustomerById(cust.id, true);
      expect(inactive?.active).toBe(false);
      expect(inactive?.balancePaisa).toBe(20_000n);

      // 6. M9 Expenses, Recurring Templates, Day Book & Simple Profit + Accountant XLSX export
      ctrl.expenses.recordExpense({
        category: "Electricity",
        amountPaisa: 1_500n,
        method: "cash",
        note: "Meter charge",
        actorId: owner.id,
      });
      const rec = ctrl.expenses.createRecurringExpense({
        category: "Tea & Staff",
        amountPaisa: 500n,
        method: "cash",
        cadence: "daily",
        actorId: owner.id,
      });
      ctrl.expenses.postRecurringExpense(rec.id, owner.id);

      const dayBook = ctrl.expenses.getDayBookAndProfit("2026-11-30", "2026-11-30");
      expect(dayBook.netSalesPaisa).toBe(34_000n);
      expect(dayBook.cogsPaisa).toBe(32_000n); // opening avg_cost_paisa of SKU-00001
      expect(dayBook.grossProfitPaisa).toBe(2_000n);
      expect(dayBook.expensesPaisa).toBe(2_000n); // 1,500 + 500
      expect(dayBook.netProfitPaisa).toBe(0n); // exact 2,000 - 2,000 = 0!
      expect(dayBook.cashInPaisa).toBe(14_000n); // khata cash payment
      expect(dayBook.cashOutPaisa).toBe(2_000n); // expenses

      const wb = ctrl.expenses.exportAccountantWorkbook("2026-11-30", "2026-11-30", "xlsx");
      const parsedXlsx = parseXlsxRows(Buffer.from(wb.dataBase64, "base64"));
      expect(parsedXlsx.length).toBeGreaterThanOrEqual(4);
      expect(parsedXlsx[0]).toEqual(["Date", "Type", "Reference", "Cash In", "Cash Out"]);

      // 7. Server-side RBAC check: Cashier is DENIED Phase 2 Purchasing / Stock / Import IPC channels
      await expect(
        ctrl.handleWireChannel("purchasing:getDashboard", { actorId: cashier.id }),
      ).rejects.toThrowError(DomainError);
      await expect(
        ctrl.handleWireChannel("import:getDashboard", { actorId: cashier.id }),
      ).rejects.toThrowError(DomainError);
    } finally {
      conn.close();
    }
  });
});
