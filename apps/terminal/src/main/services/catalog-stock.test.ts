import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDatabase, runMigrations } from "@mart-pos/db";
import { Money, Quantity } from "@mart-pos/domain";
import { FakeClock } from "@mart-pos/testing";
import { afterEach, describe, expect, it } from "vitest";
import { CatalogService, StockService } from "./index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-catalog-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("CatalogService & StockService (Blueprint M4 & 3.3.4)", () => {
  it("supports multi-unit items, unique barcodes, and bilingual English/Urdu FTS5 search", () => {
    const dir = makeTempDir();
    const clock = new FakeClock("2026-11-30T06:00:00.000Z");
    const conn = openLocalDatabase(join(dir, "shop.sqlite"));
    try {
      runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      const catalog = new CatalogService(conn, clock, "tenant-1", "branch-1");

      catalog.upsertTaxCode({
        code: "STD_18",
        label: "Standard 18%",
        rateBp: 1_800n,
        kind: "standard",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        flags: {},
      });

      const rice = catalog.createItem({
        code: "RICE-5KG",
        nameEn: "Basmati Rice 5kg",
        nameUr: "باسمتی چاول 5 کلو",
        receiptName: "Basmati Rice 5kg",
        baseUnit: "bag",
        taxCode: "STD_18",
        priceIncludesTax: true,
        trackBatch: false,
        isWeighed: false,
        reorderLevelMilli: Quantity.fromDecimalString("5").milli,
        pricePaisa: Money.fromPaisa(145_000n).paisa,
        primaryBarcode: "8961003025012",
        extraUnits: [
          {
            unitName: "sack-4",
            factorToBaseMilli: Quantity.fromDecimalString("4").milli,
            barcode: "8961003025999",
            priceOverridePaisa: Money.fromPaisa(560_000n).paisa,
          },
        ],
      });

      // Duplicate barcode within same tenant must fail
      expect(() =>
        catalog.createItem({
          code: "DUP-1",
          nameEn: "Duplicate Barcode Item",
          nameUr: "ڈپلیکیٹ",
          receiptName: "Duplicate",
          baseUnit: "pcs",
          taxCode: "STD_18",
          priceIncludesTax: true,
          trackBatch: false,
          isWeighed: false,
          reorderLevelMilli: 0n,
          pricePaisa: 10_000n,
          primaryBarcode: "8961003025012",
        }),
      ).toThrow();

      // Lookup by barcode (base & pack)
      expect(catalog.findByBarcode("8961003025012")?.item.id).toBe(rice.id);
      expect(catalog.findByBarcode("8961003025999")?.unit.factorToBaseMilli).toBe(4_000n);

      // FTS5 search in English, Urdu, code, and barcode
      expect(catalog.searchItems("Basmati").map((r) => r.id)).toContain(rice.id);
      expect(catalog.searchItems("باسمتی").map((r) => r.id)).toContain(rice.id);
      expect(catalog.searchItems("RICE-5KG").map((r) => r.id)).toContain(rice.id);
      expect(catalog.searchItems("8961003025012").map((r) => r.id)).toContain(rice.id);
    } finally {
      conn.close();
    }
  });

  it("maintains stock_levels projection equal to stock_movements sum and locks base_unit after first movement", () => {
    const dir = makeTempDir();
    const clock = new FakeClock("2026-11-30T06:00:00.000Z");
    const conn = openLocalDatabase(join(dir, "shop.sqlite"));
    try {
      runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      const catalog = new CatalogService(conn, clock, "tenant-1", "branch-1");
      const stock = new StockService(conn, clock, "tenant-1", "branch-1");

      catalog.upsertTaxCode({
        code: "EXEMPT",
        label: "Exempt",
        rateBp: 0n,
        kind: "exempt",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        flags: {},
      });

      const sugar = catalog.createItem({
        code: "SUGAR-1KG",
        nameEn: "White Sugar",
        nameUr: "سفید چینی",
        receiptName: "White Sugar",
        baseUnit: "kg",
        taxCode: "EXEMPT",
        priceIncludesTax: true,
        trackBatch: false,
        isWeighed: true,
        reorderLevelMilli: 10_000n,
        pricePaisa: 16_000n,
        primaryBarcode: "8961003099001",
      });

      // Before movement: base unit can still be updated
      catalog.updateBaseUnit(sugar.id, "pack");
      catalog.updateBaseUnit(sugar.id, "kg");

      // Record stock movements
      stock.recordMovement({
        itemId: sugar.id,
        batchId: null,
        qtyDeltaMilli: 50_000n, // +50.000 kg
        reason: "purchase_receipt",
        sourceDocType: "grn",
        sourceDocId: "grn-1",
        costPaisa: 14_000n,
      });
      stock.recordMovement({
        itemId: sugar.id,
        batchId: null,
        qtyDeltaMilli: -2_500n, // -2.500 kg
        reason: "sale",
        sourceDocType: "sale",
        sourceDocId: "sale-1",
        costPaisa: 14_000n,
      });

      expect(stock.getOnHandMilli(sugar.id, null)).toBe(47_500n);
      expect(stock.reconcileAll()).toEqual([]);

      // Base unit is now locked after first movement (Blueprint 5.2 & M4)
      expect(() => catalog.updateBaseUnit(sugar.id, "pcs")).toThrow();
    } finally {
      conn.close();
    }
  });
});
