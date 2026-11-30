import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDatabase, runMigrations, verifyHashChain } from "@mart-pos/db";
import { FakeClock } from "@mart-pos/testing";
import { afterEach, describe, expect, it } from "vitest";
import { CatalogService, SalesService, StockService, seedPakistaniMart } from "./index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-seed-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Seed tool (10,000 items, 2,000 bills) and populated-DB migration safety", () => {
  it("seeds 10,000 Pakistani mart items and 2,000 bills with valid hash chain, reconciled stock, Urdu search, and safe populated migration", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "seeded-mart.sqlite");
    const backupDir = join(dir, "backups");
    const clock = new FakeClock("2026-11-01T04:00:00.000Z");

    const summary = seedPakistaniMart({
      dbPath,
      backupDir,
      itemCount: 10_000,
      billCount: 2_000,
      clock,
    });

    expect(summary.itemsCreated).toBe(10_000);
    expect(summary.billsCreated).toBe(2_000);

    const conn = openLocalDatabase(dbPath);
    try {
      expect(conn.checkIntegrity()).toBe("ok");

      const itemCount = (conn.raw.prepare("SELECT COUNT(*) AS c FROM items").get() as { c: number })
        .c;
      const saleCount = (
        conn.raw.prepare("SELECT COUNT(*) AS c FROM sales WHERE status = 'FINALIZED'").get() as {
          c: number;
        }
      ).c;
      expect(itemCount).toBe(10_000);
      expect(saleCount).toBe(2_000);

      // Gap-free sequence check across all 2,000 bills
      const seq = conn.raw
        .prepare("SELECT last_number FROM document_sequences WHERE terminal_code = 'T01'")
        .get() as { last_number: number };
      expect(seq.last_number).toBe(2_000);

      // Full hash-chain verification across all 2,000 bills
      const stock = new StockService(conn, clock, summary.tenantId, summary.branchId);
      const sales = new SalesService(
        conn,
        clock,
        stock,
        undefined,
        summary.tenantId,
        summary.branchId,
        "T01",
      );
      expect(verifyHashChain(sales.getHashChainEntries()).valid).toBe(true);

      // Stock levels projection equals sum of movements across all 10,000 items
      expect(stock.reconcileAll()).toEqual([]);

      // Bilingual English & Urdu FTS5 search
      const catalog = new CatalogService(conn, clock, summary.tenantId, summary.branchId);
      expect(catalog.searchItems("Basmati").length).toBeGreaterThan(0);
      expect(catalog.searchItems("چاول").length).toBeGreaterThan(0);

      // Forward-only migration runs cleanly on a populated 10k-item / 2k-bill database
      const migResult = runMigrations(conn, {
        clock,
        backupDir,
        extraMigrations: [
          {
            version: "0002_add_item_shelf_note",
            sql: "ALTER TABLE items ADD COLUMN shelf_note TEXT;",
          },
        ],
      });
      expect(migResult.appliedVersions).toContain("0002_add_item_shelf_note");
      expect(conn.checkIntegrity()).toBe("ok");
    } finally {
      conn.close();
    }
  }, 60_000);
});
