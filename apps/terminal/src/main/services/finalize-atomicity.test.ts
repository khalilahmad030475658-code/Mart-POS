import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openLocalDatabase, runMigrations, verifyHashChain } from "@mart-pos/db";
import { Money, Quantity } from "@mart-pos/domain";
import { FakeClock } from "@mart-pos/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  AuditService,
  AuthService,
  CatalogService,
  FINALIZE_FAULT_STEPS,
  SalesService,
  ShiftService,
  StockService,
  type FinalizeFaultStep,
} from "./index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-finalize-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function setupShop(dir: string, initialIso = "2026-11-30T05:00:00.000Z") {
  const dbPath = join(dir, "shop.sqlite");
  const clock = new FakeClock(initialIso);
  const conn = openLocalDatabase(dbPath);
  runMigrations(conn, { clock, backupDir: join(dir, "backups") });

  const audit = new AuditService(conn, clock, "tenant-1", "branch-1", "T01");
  const auth = new AuthService(conn, clock, audit, "tenant-1", "branch-1");
  const catalog = new CatalogService(conn, clock, "tenant-1", "branch-1");
  const stock = new StockService(conn, clock, "tenant-1", "branch-1");
  const shifts = new ShiftService(conn, clock, audit, "tenant-1", "branch-1", "T01");
  const sales = new SalesService(conn, clock, stock, audit, "tenant-1", "branch-1", "T01");

  const role = auth.createRole("Cashier", ["sell", "open_shift", "close_shift"]);
  const cashier = auth.createUser({ name: "Ali", login: "ali", pin: "1234", roleId: role.id });
  const shift = shifts.openShift({ cashierId: cashier.id, openingFloatPaisa: 100_000n });

  catalog.upsertTaxCode({
    code: "STD_18",
    label: "Standard 18%",
    rateBp: 1_800n,
    kind: "standard",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    flags: {},
  });

  const item = catalog.createItem({
    code: "OIL-1L",
    nameEn: "Cooking Oil 1L",
    nameUr: "کوکنگ آئل 1 لیٹر",
    receiptName: "Cooking Oil 1L",
    baseUnit: "btl",
    taxCode: "STD_18",
    priceIncludesTax: true,
    trackBatch: false,
    isWeighed: false,
    reorderLevelMilli: 5_000n,
    pricePaisa: 25_000n,
    primaryBarcode: "8961003011111",
  });

  stock.recordMovement({
    itemId: item.id,
    batchId: null,
    qtyDeltaMilli: 100_000n,
    reason: "purchase_receipt",
    sourceDocType: "grn",
    sourceDocId: "grn-init",
    costPaisa: 20_000n,
  });

  return { dbPath, clock, conn, cashier, shift, item, stock, sales };
}

describe("SalesService.finalizeBill atomicity, idempotency, hash chain, and power-cut tests (Blueprint 3.3, AGENTS Rule 9)", () => {
  it("rolls back completely under injected failure at EVERY step of finalize with zero gaps or stock drift", () => {
    const dir = makeTempDir();
    const { conn, cashier, shift, item, stock, sales } = setupShop(dir);
    try {
      for (const step of FINALIZE_FAULT_STEPS) {
        expect(() =>
          sales.finalizeBill(
            {
              draftId: `draft-fail-${step}`,
              shiftId: shift.id,
              cashierId: cashier.id,
              customerId: null,
              lines: [
                {
                  itemId: item.id,
                  unitId: item.baseUnitId,
                  batchId: null,
                  qtyMilli: Quantity.fromDecimalString("3").milli,
                  unitPricePaisa: Money.fromPaisa(25_000n).paisa,
                  lineDiscountPaisa: 0n,
                },
              ],
              billDiscountPaisa: 0n,
              payments: [
                {
                  method: "cash",
                  amountPaisa: 75_000n,
                  tenderedPaisa: 100_000n,
                  changePaisa: 25_000n,
                  reference: null,
                },
              ],
            },
            {
              faultHook: (currentStep: FinalizeFaultStep) => {
                if (currentStep === step) {
                  throw new Error(`INJECTED_FAULT_${step}`);
                }
              },
            },
          ),
        ).toThrow(`INJECTED_FAULT_${step}`);

        // Assert zero partial writes after rollback
        const finalizedCount = (
          conn.raw.prepare("SELECT COUNT(*) AS c FROM sales WHERE status = 'FINALIZED'").get() as {
            c: number;
          }
        ).c;
        const outboxCount = (
          conn.raw.prepare("SELECT COUNT(*) AS c FROM outbox").get() as { c: number }
        ).c;
        const seqRow = conn.raw.prepare("SELECT last_number FROM document_sequences").get() as
          { last_number: number } | undefined;

        expect(finalizedCount, `Partial sale left after ${step}`).toBe(0);
        expect(outboxCount, `Orphan outbox left after ${step}`).toBe(0);
        expect(seqRow, `Document sequence leaked after ${step}`).toBeUndefined();
        expect(stock.getOnHandMilli(item.id, null), `Stock drifted after ${step}`).toBe(100_000n);
        expect(stock.reconcileAll()).toEqual([]);
      }

      // After all 8 failures, the first successful finalize still gets gap-free #000001
      const ok = sales.finalizeBill({
        draftId: "draft-success-1",
        shiftId: shift.id,
        cashierId: cashier.id,
        customerId: null,
        lines: [
          {
            itemId: item.id,
            unitId: item.baseUnitId,
            batchId: null,
            qtyMilli: 3_000n,
            unitPricePaisa: 25_000n,
            lineDiscountPaisa: 0n,
          },
        ],
        billDiscountPaisa: 0n,
        payments: [
          {
            method: "cash",
            amountPaisa: 75_000n,
            tenderedPaisa: 80_000n,
            changePaisa: 5_000n,
            reference: null,
          },
        ],
      });

      expect(ok.number).toBe("T01-2611-000001");
      expect(ok.totalPaisa).toBe(75_000n);
      expect(ok.taxPaisa).toBe(11_441n); // Blueprint 5.3 worked example
      expect(stock.getOnHandMilli(item.id, null)).toBe(97_000n);
      expect(stock.reconcileAll()).toEqual([]);
    } finally {
      conn.close();
    }
  });

  it("is idempotent by draftId, advances gap-free numbers across month rollover, and maintains unbroken hash chain", () => {
    const dir = makeTempDir();
    const { conn, clock, cashier, shift, item, stock, sales } = setupShop(
      dir,
      "2026-11-30T18:55:00.000Z", // 23:55 PKT on Nov 30
    );
    try {
      const payload = {
        draftId: "draft-idempotent-1",
        shiftId: shift.id,
        cashierId: cashier.id,
        customerId: null,
        lines: [
          {
            itemId: item.id,
            unitId: item.baseUnitId,
            batchId: null,
            qtyMilli: 2_000n,
            unitPricePaisa: 25_000n,
            lineDiscountPaisa: 0n,
          },
        ],
        billDiscountPaisa: 0n,
        payments: [
          {
            method: "cash" as const,
            amountPaisa: 50_000n,
            tenderedPaisa: 50_000n,
            changePaisa: 0n,
            reference: null,
          },
        ],
      };

      const first = sales.finalizeBill(payload);
      const duplicate = sales.finalizeBill(payload);

      expect(duplicate.id).toBe(first.id);
      expect(duplicate.number).toBe("T01-2611-000001");
      expect(duplicate.hash).toBe(first.hash);
      expect(stock.getOnHandMilli(item.id, null)).toBe(98_000n); // deducted once only

      // Cross midnight Asia/Karachi -> Dec 01, 2026 -> series rolls to T01-2612-000001
      clock.advanceMinutes(10);
      const decSale = sales.finalizeBill({ ...payload, draftId: "draft-dec-1" });
      expect(decSale.number).toBe("T01-2612-000001");
      expect(decSale.prevHash).toBe(first.hash);

      // Verify full chain
      const chainEntries = sales.getHashChainEntries();
      expect(verifyHashChain(chainEntries).valid).toBe(true);
      expect(stock.reconcileAll()).toEqual([]);

      // Verify immutability trigger prevents editing finalized sale
      expect(() =>
        conn.raw.prepare("UPDATE sales SET total_paisa = 1 WHERE id = ?").run(first.id),
      ).toThrow();
    } finally {
      conn.close();
    }
  });

  it("survives SIGKILL power-cut simulation mid-transaction (zero partial bills) and post-commit (durable sale)", async () => {
    const dir = makeTempDir();
    const { dbPath, conn, cashier, shift, item } = setupShop(dir);
    conn.close();

    const workerScript = resolve(import.meta.dirname, "power-cut-worker.mjs");

    // Case 1: Kill process mid-transaction (after writing sale + movements, before COMMIT)
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        [workerScript, "mid-tx", dbPath, shift.id, cashier.id, item.id, item.baseUnitId],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      child.stderr.on("data", (d) => {
        stderr += String(d);
      });
      child.stdout.on("data", (d) => {
        if (String(d).includes("READY_TO_KILL")) {
          child.kill("SIGKILL");
        }
      });
      child.on("exit", () => resolvePromise());
      child.on("error", (err) => rejectPromise(new Error(`${err.message}: ${stderr}`)));
    });

    const afterMidKill = openLocalDatabase(dbPath);
    try {
      expect(afterMidKill.checkIntegrity()).toBe("ok");
      const count = (
        afterMidKill.raw
          .prepare("SELECT COUNT(*) AS c FROM sales WHERE status = 'FINALIZED'")
          .get() as { c: number }
      ).c;
      expect(count).toBe(0);
      const stockAfter = new StockService(
        afterMidKill,
        new FakeClock("2026-11-30T05:05:00.000Z"),
        "tenant-1",
        "branch-1",
      );
      expect(stockAfter.getOnHandMilli(item.id, null)).toBe(100_000n);
      expect(stockAfter.reconcileAll()).toEqual([]);
    } finally {
      afterMidKill.close();
    }

    // Case 2: Kill process immediately after synchronous=FULL COMMIT -> bill must survive intact
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        [workerScript, "post-commit", dbPath, shift.id, cashier.id, item.id, item.baseUnitId],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      child.stderr.on("data", (d) => {
        stderr += String(d);
      });
      child.stdout.on("data", (d) => {
        if (String(d).includes("COMMITTED_READY_TO_KILL")) {
          child.kill("SIGKILL");
        }
      });
      child.on("exit", () => resolvePromise());
      child.on("error", (err) => rejectPromise(new Error(`${err.message}: ${stderr}`)));
    });

    const afterCommitKill = openLocalDatabase(dbPath);
    try {
      expect(afterCommitKill.checkIntegrity()).toBe("ok");
      const row = afterCommitKill.raw
        .prepare("SELECT number, total_paisa FROM sales WHERE status = 'FINALIZED'")
        .get() as { number: string; total_paisa: number | bigint } | undefined;
      expect(row?.number).toBe("T01-2611-000001");
      expect(BigInt(row?.total_paisa ?? 0)).toBe(75_000n);
      const stockAfter = new StockService(
        afterCommitKill,
        new FakeClock("2026-11-30T05:06:00.000Z"),
        "tenant-1",
        "branch-1",
      );
      expect(stockAfter.getOnHandMilli(item.id, null)).toBe(97_000n);
      expect(stockAfter.reconcileAll()).toEqual([]);
    } finally {
      afterCommitKill.close();
    }
  });
});
