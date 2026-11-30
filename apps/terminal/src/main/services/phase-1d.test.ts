import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openLocalDatabase, runMigrations, toBigIntValue, verifyHashChain } from "@mart-pos/db";
import { FakeClock } from "@mart-pos/testing";
import { parseCsvRows, parseXlsxRows } from "../exports/tabular-export.js";
import { readZipBuffer } from "../exports/zip.js";
import { CheckoutController } from "./checkout-controller.js";

const tempDirs: string[] = [];

function makeTempDir(): { dir: string; dbPath: string; backupDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-1d-"));
  tempDirs.push(dir);
  return { dir, dbPath: join(dir, "shop.sqlite"), backupDir: join(dir, "backups") };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 1D RBAC, Blind Shifts & Z Reports, Core Reports Reconciliation, Encrypted Backup & Restore (Scenarios 10, 15, 20, 22)", () => {
  it("Scenario 15: blocks Cashier from every privileged action via direct IPC, records audit denials, and supports custom roles + password login", async () => {
    const { dbPath, backupDir } = makeTempDir();
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");
    const conn = openLocalDatabase(dbPath);
    const mig = runMigrations(conn, { clock, backupDir });
    expect(mig.appliedVersions).toContain("0004_shifts_reports_and_backups");

    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const cashierId = boot.cashier.userId;

    // Cashier attempts restricted back-office IPC actions -> EVERY ONE must throw PERMISSION_DENIED
    const blockedCalls: readonly [string, Record<string, unknown>][] = [
      ["admin:getUsersAndRoles", { actorId: cashierId }],
      ["admin:createRole", { actorId: cashierId, name: "Rogue", permissions: ["sell"] }],
      ["reports:run", { actorId: cashierId, reportId: "sales_daily" }],
      ["reports:run", { actorId: cashierId, reportId: "inventory_valuation" }],
      ["reports:run", { actorId: cashierId, reportId: "finance_simple_pnl" }],
      ["reports:export", { actorId: cashierId, reportId: "sales_daily", format: "csv" }],
      ["backup:list", { actorId: cashierId }],
      ["backup:create", { actorId: cashierId }],
      ["backup:exportFullData", { actorId: cashierId, licenseState: "ACTIVE" }],
      ["shifts:closeBusinessDay", { actorId: cashierId, businessDate: boot.businessDate }],
      ["shifts:generateXReport", { actorId: cashierId, shiftId: boot.shift.id }],
    ];

    for (const [channel, payload] of blockedCalls) {
      await expect(ctrl.handleWireChannel(channel, payload)).rejects.toThrow(/permission/i);
    }

    // Verify all unauthorized attempts were recorded in immutable audit_log
    const denials = conn.raw
      .prepare(
        "SELECT COUNT(*) AS c FROM audit_log WHERE tenant_id = ? AND actor_id = ? AND action = 'PERMISSION_DENIED'",
      )
      .get(boot.tenantId, cashierId) as { c: number };
    expect(denials.c).toBe(blockedCalls.length);

    // Owner logs in by back-office password, creates custom role with explicit permissions
    const ownerSession = ctrl.auth.loginWithPassword("owner", "OwnerPassword123");
    expect(ownerSession.permissions).toContain("manage_roles");
    expect(ownerSession.permissions).toContain("restore_backup");

    const customRole = (await ctrl.handleWireChannel("admin:createRole", {
      actorId: ownerSession.userId,
      name: "Night Supervisor",
      permissions: ["sell", "view_sales_reports", "view_x_report"],
    })) as { id: string; permissions: string[] };
    expect(customRole.permissions).toContain("view_sales_reports");
    expect(customRole.permissions).not.toContain("manage_users");

    conn.close();
  });

  it("Scenario 10: runs blind-count shift close with deliberate cash variance, requires manager approval + note, writes immutable Z report, and closes business day", async () => {
    const { dbPath, backupDir } = makeTempDir();
    const clock = new FakeClock("2026-11-30T05:30:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const owner = ctrl.auth.loginWithPassword("owner", "OwnerPassword123");
    const item = ctrl.lookupBarcode("8961000000002");
    expect(item.kind).toBe("found");
    if (item.kind !== "found") return;

    // Opening float = Rs 5,000 (500_000n). Sell 2x Oil = Rs 1,040 cash -> expected cash = Rs 6,040 (604_000n)
    ctrl.finalizeBill({
      draftId: "draft-s10-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      lines: [
        {
          itemId: item.item.id,
          unitId: item.unit.id,
          batchId: null,
          qtyMilli: 2_000n,
          unitPricePaisa: 52_000n,
          lineDiscountPaisa: 0n,
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: 104_000n,
          tenderedPaisa: 104_000n,
          changePaisa: 0n,
          reference: null,
        },
      ],
    });

    // Safe drop of Rs 1,000 by owner -> expected cash = Rs 5,040 (504_000n)
    await ctrl.handleWireChannel("shifts:recordCashMovement", {
      actorId: owner.userId,
      shiftId: boot.shift.id,
      kind: "drop",
      amountPaisa: "100000",
      reason: "Mid-day safe drop",
    });

    // Cashier submits deliberate short blind count: Rs 4,500 (5x Rs 500 + 2x Rs 1,000 = 450_000n -> variance = -Rs 540)
    // Without manager approval -> MUST reject with VARIANCE_APPROVAL_REQUIRED
    await expect(
      ctrl.handleWireChannel("shifts:blindCloseShift", {
        actorId: boot.cashier.userId,
        shiftId: boot.shift.id,
        denominations: { "100000": 2, "50000": 5 },
      }),
    ).rejects.toThrow(/variance/i);

    // With Manager PIN approval + note -> closes cleanly and creates immutable Z report + backup + printed Z receipt
    const closedRes = (await ctrl.handleWireChannel("shifts:blindCloseShift", {
      actorId: boot.cashier.userId,
      shiftId: boot.shift.id,
      denominations: { "100000": 2, "50000": 5 },
      managerApproval: {
        approverLogin: "manager",
        approverPin: "9999",
        reason: "Short by Rs 540 - verified against petty cash receipt",
      },
      printZReport: true,
      createBackup: true,
    })) as {
      zReport: {
        reportId: string;
        zNumber: string;
        expectedCashPaisa: string;
        countedCashPaisa: string;
        variancePaisa: string;
      };
      backupCreated: boolean;
    };

    expect(closedRes.zReport.zNumber).toMatch(/^Z-T01-2611-00001$/);
    expect(closedRes.zReport.expectedCashPaisa).toBe("504000");
    expect(closedRes.zReport.countedCashPaisa).toBe("450000");
    expect(closedRes.zReport.variancePaisa).toBe("-54000");
    expect(closedRes.backupCreated).toBe(true);
    expect(ctrl.fakePrinter.getRecordedWrites().length).toBeGreaterThanOrEqual(1);

    // Immutability check: SQLite trigger MUST reject UPDATE or DELETE on shift_z_reports
    expect(() =>
      conn.raw
        .prepare("UPDATE shift_z_reports SET variance_paisa = 0 WHERE id = ?")
        .run(closedRes.zReport.reportId),
    ).toThrow(/immutable/i);
    expect(() =>
      conn.raw.prepare("DELETE FROM shift_z_reports WHERE id = ?").run(closedRes.zReport.reportId),
    ).toThrow(/cannot be deleted/i);

    // Branch business day close succeeds now that no open shifts remain
    const dayClose = (await ctrl.handleWireChannel("shifts:closeBusinessDay", {
      actorId: owner.userId,
      businessDate: boot.businessDate,
      note: "End of business day verified",
    })) as { zReportCount: number; totalSalesPaisa: string };
    expect(dayClose.zReportCount).toBe(1);
    expect(dayClose.totalSalesPaisa).toBe("104000");
    expect(ctrl.shifts.isBusinessDayClosed(boot.businessDate)).toBe(true);

    conn.close();
  });

  it("Scenario 22: reconciles every core report to exact paisa against source documents and exports valid CSV, XLSX, and PDF", () => {
    const { dbPath, backupDir } = makeTempDir();
    const clock = new FakeClock("2026-11-30T07:00:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const item1 = ctrl.lookupBarcode("8961000000001"); // Rs 340 EXEMPT
    const item2 = ctrl.lookupBarcode("8961000000002"); // Rs 520 STD_18
    expect(item1.kind === "found" && item2.kind === "found").toBe(true);
    if (item1.kind !== "found" || item2.kind !== "found") return;

    const s1 = ctrl.finalizeBill({
      draftId: "draft-rec-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      lines: [
        {
          itemId: item1.item.id,
          unitId: item1.unit.id,
          batchId: null,
          qtyMilli: 3_000n,
          unitPricePaisa: 34_000n,
          lineDiscountPaisa: 2_000n,
        },
        {
          itemId: item2.item.id,
          unitId: item2.unit.id,
          batchId: null,
          qtyMilli: 2_000n,
          unitPricePaisa: 52_000n,
          lineDiscountPaisa: 0n,
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: 100_000n,
          tenderedPaisa: 100_000n,
          changePaisa: 0n,
          reference: null,
        },
        {
          method: "card",
          amountPaisa: 104_000n,
          tenderedPaisa: 104_000n,
          changePaisa: 0n,
          reference: "VISA-4242",
        },
      ],
    });

    const today = boot.businessDate;
    const daily = ctrl.reports.runReport({
      reportId: "sales_daily",
      fromDate: today,
      toDate: today,
    });
    const byItem = ctrl.reports.runReport({
      reportId: "sales_by_item",
      fromDate: today,
      toDate: today,
    });
    const byCat = ctrl.reports.runReport({
      reportId: "sales_by_category",
      fromDate: today,
      toDate: today,
    });
    const byCashier = ctrl.reports.runReport({
      reportId: "sales_by_cashier",
      fromDate: today,
      toDate: today,
    });
    const byPayment = ctrl.reports.runReport({
      reportId: "sales_by_payment_method",
      fromDate: today,
      toDate: today,
    });
    const taxRep = ctrl.reports.runReport({
      reportId: "sales_tax_summary",
      fromDate: today,
      toDate: today,
    });
    const dayBook = ctrl.reports.runReport({
      reportId: "finance_day_book",
      fromDate: today,
      toDate: today,
    });
    const compliance = ctrl.reports.runReport({
      reportId: "compliance_gaps_and_hash",
      fromDate: today,
      toDate: today,
    });

    // Exact paisa reconciliation across ALL sales & finance reports
    expect(daily.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(byItem.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(byCat.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(byCashier.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(byPayment.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(dayBook.primaryTotalPaisa).toBe(s1.totalPaisa);
    expect(taxRep.primaryTotalPaisa).toBe(s1.taxPaisa);
    expect(taxRep.secondaryTotalPaisa).toBe(s1.totalPaisa);
    expect(compliance.primaryTotalPaisa).toBe(0n); // zero document gaps

    // Export CSV, XLSX (round-trip parse!), and PDF (structural check)
    const csvExp = ctrl.reports.exportReport(
      { reportId: "sales_by_item", fromDate: today, toDate: today },
      "csv",
    );
    const parsedCsv = parseCsvRows(csvExp.buffer.toString("utf8"));
    expect(parsedCsv.length).toBeGreaterThanOrEqual(4); // header + 2 items + TOTAL

    const xlsxExp = ctrl.reports.exportReport(
      { reportId: "sales_by_item", fromDate: today, toDate: today },
      "xlsx",
    );
    const parsedXlsx = parseXlsxRows(xlsxExp.buffer);
    expect(parsedXlsx[0]).toContain("SKU");
    expect(parsedXlsx.length).toBe(parsedCsv.length);

    const pdfExp = ctrl.reports.exportReport(
      { reportId: "sales_by_item", fromDate: today, toDate: today },
      "pdf",
    );
    const pdfStr = pdfExp.buffer.toString("ascii");
    expect(pdfStr.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfStr).toContain("Sales by Item");
    expect(pdfStr.trimEnd().endsWith("%%EOF")).toBe(true);

    conn.close();
  });

  it("Scenario 20 & Rule 14: creates AES-256-GCM encrypted backup, rejects tampering, restores cleanly with safety copy, and exports full ZIP even in LOCKED license state", () => {
    const { dir, dbPath, backupDir } = makeTempDir();
    const clock = new FakeClock("2026-11-30T08:00:00.000Z");
    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    const ctrl = CheckoutController.bootstrapDemoShop(conn, clock);
    const boot = ctrl.getBootstrapState();
    const owner = ctrl.auth.loginWithPassword("owner", "OwnerPassword123");
    const item = ctrl.lookupBarcode("8961000000001");
    expect(item.kind).toBe("found");
    if (item.kind !== "found") return;

    const sale = ctrl.finalizeBill({
      draftId: "draft-bk-1",
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: null,
      billDiscountPaisa: 0n,
      lines: [
        {
          itemId: item.item.id,
          unitId: item.unit.id,
          batchId: null,
          qtyMilli: 1_000n,
          unitPricePaisa: 34_000n,
          lineDiscountPaisa: 0n,
        },
      ],
      payments: [
        {
          method: "cash",
          amountPaisa: 34_000n,
          tenderedPaisa: 34_000n,
          changePaisa: 0n,
          reference: null,
        },
      ],
    });

    // 1. Create encrypted backup and verify it is NOT plaintext SQLite
    const bk = ctrl.backups.createBackup({ actorId: owner.userId, triggerKind: "manual" });
    expect(bk.encrypted).toBe(true);
    expect(bk.integrityStatus).toBe("ok");
    const rawFile = readFileSync(bk.filePath);
    expect(rawFile.subarray(0, 4).toString("ascii")).toBe("MPBK");
    expect(rawFile.toString("ascii")).not.toContain("SQLite format 3");

    // 2. Run automated sample restore drill
    const drill = ctrl.backups.verifyBackupRestoreDrill(bk.id, owner.userId);
    expect(drill.ok).toBe(true);
    expect(drill.integrityStatus).toBe("ok");
    expect(drill.salesCount).toBe(1);
    expect(drill.itemsCount).toBe(30);

    // 3. Tampered backup file MUST be rejected before touching live DB
    const tamperedPath = join(dir, "tampered.mpbk");
    const tamperedBytes = Buffer.from(rawFile);
    tamperedBytes[tamperedBytes.length - 1] = (tamperedBytes[tamperedBytes.length - 1] ?? 0) ^ 0xff;
    writeFileSync(tamperedPath, tamperedBytes);
    const restoreTarget = join(dir, "restored-pc", "shop.sqlite");
    expect(() =>
      ctrl.backups.restoreBackupToPath({
        backupFilePath: tamperedPath,
        targetDbPath: restoreTarget,
      }),
    ).toThrow(/authentication failed/i);

    // 4. Clean restore onto new target path creates safety copy and preserves every record & hash chain
    const restored = ctrl.backups.restoreBackupToPath({
      backupFilePath: bk.filePath,
      targetDbPath: restoreTarget,
    });
    expect(restored.integrityStatus).toBe("ok");
    expect(existsSync(restored.safetyCopyPath)).toBe(true);

    const restoredConn = openLocalDatabase(restoreTarget);
    const restoredCtrl = new CheckoutController(
      restoredConn,
      clock,
      boot.tenantId,
      boot.branchId,
      boot.terminalCode,
    );
    expect(restoredConn.checkIntegrity()).toBe("ok");
    expect(verifyHashChain(restoredCtrl.sales.getHashChainEntries()).valid).toBe(true);
    expect(restoredCtrl.stock.reconcileAll()).toHaveLength(0);
    const saleRow = restoredConn.raw
      .prepare("SELECT number, total_paisa FROM sales WHERE id = ?")
      .get(sale.id) as { number: string; total_paisa: number | bigint };
    expect(saleRow.number).toBe(sale.number);
    expect(toBigIntValue(saleRow.total_paisa)).toBe(sale.totalPaisa);
    restoredConn.close();

    // 5. Rule 14: Full shop data export ZIP MUST succeed even when licenseState is LOCKED
    const lockedExport = ctrl.backups.exportFullShopData({
      actorId: owner.userId,
      licenseState: "LOCKED",
    });
    expect(lockedExport.licenseState).toBe("LOCKED");
    expect(lockedExport.fileCount).toBeGreaterThanOrEqual(21);
    const zipEntries = readZipBuffer(lockedExport.zipBuffer);
    const entryNames = zipEntries.map((e) => e.name);
    expect(entryNames).toContain("csv/sales.csv");
    expect(entryNames).toContain("csv/items.csv");
    expect(entryNames).toContain("csv/audit_log.csv");
    expect(entryNames).toContain("pdf/sales-summary.pdf");
    const salesCsvEntry = zipEntries.find((e) => e.name === "csv/sales.csv");
    expect(salesCsvEntry?.data.toString("utf8")).toContain(sale.number);

    conn.close();
  });
});
