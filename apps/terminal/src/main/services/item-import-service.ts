/**
 * Bulk Item Import & Undo Service (Blueprint M4 & 8.2 Scenario 11).
 *
 * Invariants:
 * - Parses CSV and OOXML (.xlsx) with ZERO external libraries and ZERO floating-point money math.
 * - Preview validates every row against required columns, tax codes, price format, unit validity,
 *   and duplicate code/barcode both within the upload and against existing DB rows.
 * - Apply inserts all valid rows inside ONE single SQLite transaction (so 9,700+ items commit
 *   atomically with a single fsync) and records an import_batch + import_batch_items manifest.
 * - Undo reverses an entire APPLIED batch cleanly (removing items, units, barcodes, prices, FTS,
 *   and untouched stock levels; falling back to active=0 only if an item already has sales/stock
 *   movements so FK integrity is never broken).
 */
import { generateUuidV7, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import {
  exportTabularCsv,
  exportTabularXlsx,
  parseCsvRows,
  parseXlsxRows,
} from "../exports/tabular-export.js";
import type { AuditService } from "./audit-service.js";

export interface ImportRowError {
  readonly rowNumber: number;
  readonly code: string;
  readonly reason: string;
}

export interface ValidImportRow {
  readonly rowNumber: number;
  readonly code: string;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly baseUnit: string;
  readonly taxCode: string;
  readonly pricePaisa: bigint;
  readonly barcode: string;
  readonly category: string;
  readonly reorderLevelMilli: bigint;
}

export interface ImportPreviewResult {
  readonly filename: string;
  readonly format: "csv" | "xlsx";
  readonly totalRows: number;
  readonly validCount: number;
  readonly errorCount: number;
  readonly errors: readonly ImportRowError[];
  readonly sampleValid: readonly {
    readonly code: string;
    readonly nameEn: string;
    readonly barcode: string;
    readonly pricePaisa: bigint;
  }[];
}

export interface ImportApplyResult {
  readonly batchId: string;
  readonly totalRows: number;
  readonly validCount: number;
  readonly errorCount: number;
  readonly appliedCount: number;
  readonly errors: readonly ImportRowError[];
}

export interface ImportBatchSummary {
  readonly id: string;
  readonly filename: string;
  readonly format: "csv" | "xlsx";
  readonly totalRows: number;
  readonly validRows: number;
  readonly errorRows: number;
  readonly appliedRows: number;
  readonly status: "APPLIED" | "UNDONE";
  readonly createdAt: string;
  readonly undoneAt: string | null;
}

const VALID_UNITS = new Set(["pcs", "kg", "g", "l", "ml", "pack", "box", "dozen", "carton"]);

/**
 * Pure string-to-integer paisa parser (zero Number()/parseFloat() on money!).
 * Accepts e.g. "245", "245.5", "245.50", "0". Rejects negative or >2 decimal places.
 */
export function parseRupeesStringToPaisa(raw: string): bigint | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const fracRaw = parts[1] ?? "";
  const fracPadded = fracRaw.padEnd(2, "0");
  const frac = BigInt(fracPadded);
  return whole * 100n + frac;
}

/**
 * Pure string-to-milli-unit parser (accepts up to 3 decimal places).
 */
export function parseQtyStringToMilli(raw: string): bigint | null {
  const s = raw.trim();
  if (s === "") return 0n;
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const fracPadded = (parts[1] ?? "").padEnd(3, "0");
  return whole * 1000n + BigInt(fracPadded);
}

export class ItemImportService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public generateTemplate(format: "csv" | "xlsx"): {
    readonly filename: string;
    readonly mimeType: string;
    readonly dataBase64: string;
  } {
    const cols = [
      { key: "code", label: "code" },
      { key: "name_en", label: "name_en" },
      { key: "name_ur", label: "name_ur" },
      { key: "base_unit", label: "base_unit" },
      { key: "tax_code", label: "tax_code" },
      { key: "price_rs", label: "price_rs" },
      { key: "barcode", label: "barcode" },
      { key: "category", label: "category" },
      { key: "reorder_level", label: "reorder_level" },
    ];
    const sampleRows = [
      {
        code: "IMP-0001",
        name_en: "Olpers Full Cream Milk 1L",
        name_ur: "اولپرز دودھ 1 لیٹر",
        base_unit: "pcs",
        tax_code: "EXEMPT",
        price_rs: "310.00",
        barcode: "8961003020015",
        category: "Dairy",
        reorder_level: "12",
      },
      {
        code: "IMP-0002",
        name_en: "Tapal Danedar Tea 450g",
        name_ur: "ٹپال دانے دار چائے 450 گرام",
        base_unit: "pcs",
        tax_code: "STD_18",
        price_rs: "790.00",
        barcode: "8961008020022",
        category: "Beverages",
        reorder_level: "8",
      },
    ];

    if (format === "csv") {
      const csv = exportTabularCsv(cols, sampleRows);
      return {
        filename: "mart-pos-item-import-template.csv",
        mimeType: "text/csv;charset=utf-8",
        dataBase64: Buffer.from(csv, "utf8").toString("base64"),
      };
    }

    const xlsx = exportTabularXlsx("Items", cols, sampleRows);
    return {
      filename: "mart-pos-item-import-template.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      dataBase64: xlsx.toString("base64"),
    };
  }

  private parseAndValidate(
    format: "csv" | "xlsx",
    buffer: Buffer,
  ): {
    readonly totalRows: number;
    readonly validRows: ValidImportRow[];
    readonly errors: ImportRowError[];
  } {
    const rawMatrix =
      format === "xlsx" ? parseXlsxRows(buffer) : parseCsvRows(buffer.toString("utf8"));

    if (rawMatrix.length < 2) {
      throw new DomainError(
        "EMPTY_IMPORT",
        "Import file must contain a header row and at least one item row.",
      );
    }

    const header = (rawMatrix[0] ?? []).map((h) => h.trim().toLowerCase());
    const idxOf = (col: string): number => header.indexOf(col);
    const codeIdx = idxOf("code");
    const nameEnIdx = idxOf("name_en");
    const nameUrIdx = idxOf("name_ur");
    const unitIdx = idxOf("base_unit");
    const taxIdx = idxOf("tax_code");
    const priceIdx = idxOf("price_rs");
    const barcodeIdx = idxOf("barcode");
    const catIdx = idxOf("category");
    const reorderIdx = idxOf("reorder_level");

    if (
      codeIdx < 0 ||
      nameEnIdx < 0 ||
      unitIdx < 0 ||
      taxIdx < 0 ||
      priceIdx < 0 ||
      barcodeIdx < 0
    ) {
      throw new DomainError(
        "MISSING_COLUMNS",
        "Required columns missing. Expected: code, name_en, base_unit, tax_code, price_rs, barcode.",
      );
    }

    // Load active tax codes & existing codes/barcodes once for O(1) lookup across 10k+ rows
    const validTaxCodes = new Set(
      (
        this.conn.raw
          .prepare("SELECT DISTINCT code FROM tax_codes WHERE tenant_id = ? AND active = 1")
          .all(this.tenantId) as { code: string }[]
      ).map((r) => r.code.toUpperCase()),
    );
    const existingCodes = new Set(
      (
        this.conn.raw.prepare("SELECT code FROM items WHERE tenant_id = ?").all(this.tenantId) as {
          code: string;
        }[]
      ).map((r) => r.code.toUpperCase()),
    );
    const existingBarcodes = new Set(
      (
        this.conn.raw
          .prepare("SELECT barcode FROM item_barcodes WHERE tenant_id = ?")
          .all(this.tenantId) as { barcode: string }[]
      ).map((r) => r.barcode),
    );

    const seenCodes = new Set<string>();
    const seenBarcodes = new Set<string>();
    const validRows: ValidImportRow[] = [];
    const errors: ImportRowError[] = [];
    let totalRows = 0;

    for (let i = 1; i < rawMatrix.length; i += 1) {
      const cells = rawMatrix[i] ?? [];
      if (cells.every((c) => c.trim() === "")) continue;
      totalRows += 1;
      const rowNumber = i + 1;
      const code = (cells[codeIdx] ?? "").trim();
      const nameEn = (cells[nameEnIdx] ?? "").trim();
      const nameUr = nameUrIdx >= 0 ? (cells[nameUrIdx] ?? "").trim() : "";
      const baseUnit = (cells[unitIdx] ?? "").trim().toLowerCase();
      const taxCode = (cells[taxIdx] ?? "").trim().toUpperCase();
      const priceStr = (cells[priceIdx] ?? "").trim();
      const barcode = (cells[barcodeIdx] ?? "").trim();
      const category = catIdx >= 0 ? (cells[catIdx] ?? "").trim() : "";
      const reorderStr = reorderIdx >= 0 ? (cells[reorderIdx] ?? "").trim() : "";

      const reasons: string[] = [];
      if (!code) reasons.push("Missing SKU code");
      if (!nameEn) reasons.push("Missing English name");
      if (!VALID_UNITS.has(baseUnit)) reasons.push(`Unsupported unit '${baseUnit}'`);
      if (!validTaxCodes.has(taxCode)) reasons.push(`Unknown tax_code '${taxCode}'`);
      const pricePaisa = parseRupeesStringToPaisa(priceStr);
      if (pricePaisa === null) reasons.push(`Invalid price '${priceStr}'`);
      if (!barcode) reasons.push("Missing barcode");
      const reorderLevelMilli = parseQtyStringToMilli(reorderStr);
      if (reorderLevelMilli === null) reasons.push(`Invalid reorder_level '${reorderStr}'`);

      const upperCode = code.toUpperCase();
      if (code && (existingCodes.has(upperCode) || seenCodes.has(upperCode))) {
        reasons.push(`Duplicate SKU code '${code}'`);
      }
      if (barcode && (existingBarcodes.has(barcode) || seenBarcodes.has(barcode))) {
        reasons.push(`Duplicate barcode '${barcode}'`);
      }

      if (reasons.length > 0 || pricePaisa === null || reorderLevelMilli === null) {
        errors.push({ rowNumber, code, reason: reasons.join("; ") });
        continue;
      }

      seenCodes.add(upperCode);
      seenBarcodes.add(barcode);
      validRows.push({
        rowNumber,
        code,
        nameEn,
        nameUr,
        baseUnit,
        taxCode,
        pricePaisa,
        barcode,
        category,
        reorderLevelMilli,
      });
    }

    return { totalRows, validRows, errors };
  }

  public previewImport(input: {
    readonly filename: string;
    readonly format: "csv" | "xlsx";
    readonly buffer: Buffer;
  }): ImportPreviewResult {
    const { totalRows, validRows, errors } = this.parseAndValidate(input.format, input.buffer);
    return {
      filename: input.filename,
      format: input.format,
      totalRows,
      validCount: validRows.length,
      errorCount: errors.length,
      errors,
      sampleValid: validRows.slice(0, 15).map((r) => ({
        code: r.code,
        nameEn: r.nameEn,
        barcode: r.barcode,
        pricePaisa: r.pricePaisa,
      })),
    };
  }

  /**
   * Blueprint M4 & Scenario 11: Imports all valid rows in ONE single SQLite transaction,
   * recording batch manifest so Undo can cleanly reverse every row.
   */
  public applyImportBatch(input: {
    readonly actorId: string;
    readonly filename: string;
    readonly format: "csv" | "xlsx";
    readonly buffer: Buffer;
  }): ImportApplyResult {
    const { totalRows, validRows, errors } = this.parseAndValidate(input.format, input.buffer);
    if (validRows.length === 0) {
      throw new DomainError(
        "NO_VALID_ROWS",
        "No valid rows to import. Fix validation errors first.",
      );
    }

    const batchId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const today = this.clock.todayBusinessDate();

    this.conn.runInTransaction(() => {
      // Load existing categories map
      const catMap = new Map<string, string>();
      const catRows = this.conn.raw
        .prepare("SELECT id, name FROM categories WHERE tenant_id = ?")
        .all(this.tenantId) as { id: string; name: string }[];
      for (const c of catRows) {
        catMap.set(c.name.toLowerCase(), c.id);
      }

      const insCat = this.conn.raw.prepare(
        `INSERT INTO categories (id, tenant_id, name, sort_order, active, created_at, updated_at, version)
         VALUES (?, ?, ?, 50, 1, ?, ?, 1)`,
      );
      const insItem = this.conn.raw.prepare(
        `INSERT INTO items (
          id, tenant_id, code, name_en, name_ur, receipt_name, category_id, base_unit,
          tax_code, price_includes_tax, track_batch, is_weighed, reorder_level_milli,
          avg_cost_paisa, needs_review, active, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, 0, 0, 1, ?, ?, 1)`,
      );
      const insUnit = this.conn.raw.prepare(
        `INSERT INTO item_units (id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, 1000, 1, ?, ?, 1)`,
      );
      const insBarcode = this.conn.raw.prepare(
        `INSERT INTO item_barcodes (id, tenant_id, item_id, unit_id, barcode, is_primary, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      );
      const insPrice = this.conn.raw.prepare(
        `INSERT INTO item_prices (id, tenant_id, item_id, unit_id, price_list, price_paisa, effective_from, created_at)
         VALUES (?, ?, ?, ?, 'default', ?, ?, ?)`,
      );
      const insFts = this.conn.raw.prepare(
        `INSERT INTO items_fts (item_id, tenant_id, code, barcodes, name_en, name_ur)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const insStock = this.conn.raw.prepare(
        `INSERT INTO stock_levels (tenant_id, branch_id, item_id, batch_key, on_hand_milli, updated_at)
         VALUES (?, ?, ?, '', 0, ?)`,
      );
      const insBatchItem = this.conn.raw.prepare(
        `INSERT INTO import_batch_items (id, tenant_id, batch_id, item_id, unit_id, barcode_id, price_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );

      this.conn.raw
        .prepare(
          `INSERT INTO import_batches (
            id, tenant_id, filename, format, total_rows, valid_rows, error_rows, applied_rows,
            status, actor_id, created_at, undone_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPLIED', ?, ?, NULL)`,
        )
        .run(
          batchId,
          this.tenantId,
          input.filename,
          input.format,
          totalRows,
          validRows.length,
          errors.length,
          validRows.length,
          input.actorId,
          now,
        );

      for (const row of validRows) {
        let categoryId: string | null = null;
        if (row.category) {
          const key = row.category.toLowerCase();
          const existingCat = catMap.get(key);
          if (existingCat) {
            categoryId = existingCat;
          } else {
            categoryId = generateUuidV7(this.clock);
            insCat.run(categoryId, this.tenantId, row.category, now, now);
            catMap.set(key, categoryId);
          }
        }

        const itemId = generateUuidV7(this.clock);
        const unitId = generateUuidV7(this.clock);
        const barcodeId = generateUuidV7(this.clock);
        const priceId = generateUuidV7(this.clock);
        const isWeighed = row.baseUnit === "kg" || row.baseUnit === "g" ? 1 : 0;

        insItem.run(
          itemId,
          this.tenantId,
          row.code,
          row.nameEn,
          row.nameUr,
          row.nameEn.slice(0, 28),
          categoryId,
          row.baseUnit,
          row.taxCode,
          isWeighed,
          row.reorderLevelMilli,
          now,
          now,
        );
        insUnit.run(unitId, this.tenantId, itemId, row.baseUnit, now, now);
        insBarcode.run(barcodeId, this.tenantId, itemId, unitId, row.barcode, now);
        insPrice.run(priceId, this.tenantId, itemId, unitId, row.pricePaisa, today, now);
        insFts.run(itemId, this.tenantId, row.code, row.barcode, row.nameEn, row.nameUr);
        insStock.run(this.tenantId, this.branchId, itemId, now);
        insBatchItem.run(
          generateUuidV7(this.clock),
          this.tenantId,
          batchId,
          itemId,
          unitId,
          barcodeId,
          priceId,
        );
      }

      this.audit.record({
        actorId: input.actorId,
        action: "IMPORT_BATCH_APPLIED",
        entity: "import_batch",
        entityId: batchId,
        after: {
          filename: input.filename,
          totalRows,
          validRows: validRows.length,
          errorRows: errors.length,
        },
      });
    });

    return {
      batchId,
      totalRows,
      validCount: validRows.length,
      errorCount: errors.length,
      appliedCount: validRows.length,
      errors,
    };
  }

  /**
   * Blueprint M4 & Scenario 11: Atomically undoes an entire import batch.
   */
  public undoImportBatch(input: { readonly batchId: string; readonly actorId: string }): {
    readonly batchId: string;
    readonly deletedCount: number;
    readonly deactivatedCount: number;
  } {
    const now = this.clock.nowUtcIso();
    let deletedCount = 0;
    let deactivatedCount = 0;

    this.conn.runInTransaction(() => {
      const batch = this.conn.raw
        .prepare("SELECT status FROM import_batches WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.batchId) as { status: string } | undefined;
      if (!batch) {
        throw new DomainError("IMPORT_BATCH_NOT_FOUND", "Import batch was not found.");
      }
      if (batch.status !== "APPLIED") {
        throw new DomainError(
          "IMPORT_ALREADY_UNDONE",
          "This import batch has already been undone.",
        );
      }

      // Set-based O(N) undo: avoids N full-table scans on unindexed FTS5 columns (9,700 rows < 1s)
      const refRows = this.conn.raw
        .prepare(
          `SELECT DISTINCT bi.item_id
           FROM import_batch_items bi
           WHERE bi.tenant_id = ? AND bi.batch_id = ?
             AND (
               EXISTS (SELECT 1 FROM sale_lines sl WHERE sl.tenant_id = bi.tenant_id AND sl.item_id = bi.item_id)
               OR EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.tenant_id = bi.tenant_id AND sm.item_id = bi.item_id)
               OR EXISTS (SELECT 1 FROM grn_lines gl WHERE gl.tenant_id = bi.tenant_id AND gl.item_id = bi.item_id)
             )`,
        )
        .all(this.tenantId, input.batchId) as { item_id: string }[];
      const referencedIds = new Set(refRows.map((r) => r.item_id));

      const totalBatchRow = this.conn.raw
        .prepare(
          "SELECT COUNT(*) AS c FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?",
        )
        .get(this.tenantId, input.batchId) as { c: number };

      // 1 single scan of items_fts to remove every item in this batch
      this.conn.raw
        .prepare(
          `DELETE FROM items_fts
           WHERE tenant_id = ?
             AND item_id IN (
               SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?
             )`,
        )
        .run(this.tenantId, this.tenantId, input.batchId);

      if (referencedIds.size === 0) {
        // Fast path: zero imported items were referenced -> pure set-based SQL delete!
        this.conn.raw
          .prepare(
            `DELETE FROM stock_levels
             WHERE tenant_id = ?
               AND item_id IN (SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?)`,
          )
          .run(this.tenantId, this.tenantId, input.batchId);
        this.conn.raw
          .prepare(
            `DELETE FROM item_prices
             WHERE tenant_id = ?
               AND item_id IN (SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?)`,
          )
          .run(this.tenantId, this.tenantId, input.batchId);
        this.conn.raw
          .prepare(
            `DELETE FROM item_barcodes
             WHERE tenant_id = ?
               AND item_id IN (SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?)`,
          )
          .run(this.tenantId, this.tenantId, input.batchId);
        this.conn.raw
          .prepare(
            `DELETE FROM item_units
             WHERE tenant_id = ?
               AND item_id IN (SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?)`,
          )
          .run(this.tenantId, this.tenantId, input.batchId);
        this.conn.raw
          .prepare(
            `DELETE FROM items
             WHERE tenant_id = ?
               AND id IN (SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?)`,
          )
          .run(this.tenantId, this.tenantId, input.batchId);
        deletedCount = totalBatchRow.c;
      } else {
        // Mixed path: deactivate referenced items (preserving FK integrity), delete unreferenced items
        const items = this.conn.raw
          .prepare("SELECT item_id FROM import_batch_items WHERE tenant_id = ? AND batch_id = ?")
          .all(this.tenantId, input.batchId) as { item_id: string }[];
        const delStock = this.conn.raw.prepare(
          "DELETE FROM stock_levels WHERE tenant_id = ? AND item_id = ?",
        );
        const delPrice = this.conn.raw.prepare(
          "DELETE FROM item_prices WHERE tenant_id = ? AND item_id = ?",
        );
        const delBarcode = this.conn.raw.prepare(
          "DELETE FROM item_barcodes WHERE tenant_id = ? AND item_id = ?",
        );
        const delUnit = this.conn.raw.prepare(
          "DELETE FROM item_units WHERE tenant_id = ? AND item_id = ?",
        );
        const delItem = this.conn.raw.prepare("DELETE FROM items WHERE tenant_id = ? AND id = ?");
        const deactivateItem = this.conn.raw.prepare(
          "UPDATE items SET active = 0, updated_at = ?, version = version + 1 WHERE tenant_id = ? AND id = ?",
        );

        for (const row of items) {
          if (referencedIds.has(row.item_id)) {
            deactivateItem.run(now, this.tenantId, row.item_id);
            deactivatedCount += 1;
          } else {
            delStock.run(this.tenantId, row.item_id);
            delPrice.run(this.tenantId, row.item_id);
            delBarcode.run(this.tenantId, row.item_id);
            delUnit.run(this.tenantId, row.item_id);
            delItem.run(this.tenantId, row.item_id);
            deletedCount += 1;
          }
        }
      }

      this.conn.raw
        .prepare(
          "UPDATE import_batches SET status = 'UNDONE', undone_at = ? WHERE tenant_id = ? AND id = ?",
        )
        .run(now, this.tenantId, input.batchId);

      this.audit.record({
        actorId: input.actorId,
        action: "IMPORT_BATCH_UNDONE",
        entity: "import_batch",
        entityId: input.batchId,
        after: { deletedCount, deactivatedCount },
      });
    });

    return { batchId: input.batchId, deletedCount, deactivatedCount };
  }

  public listImportBatches(limit = 20): ImportBatchSummary[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, filename, format, total_rows, valid_rows, error_rows, applied_rows,
                status, created_at, undone_at
         FROM import_batches
         WHERE tenant_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(this.tenantId, limit) as {
      id: string;
      filename: string;
      format: "csv" | "xlsx";
      total_rows: number;
      valid_rows: number;
      error_rows: number;
      applied_rows: number;
      status: "APPLIED" | "UNDONE";
      created_at: string;
      undone_at: string | null;
    }[];

    return rows.map((r) => ({
      id: r.id,
      filename: r.filename,
      format: r.format,
      totalRows: r.total_rows,
      validRows: r.valid_rows,
      errorRows: r.error_rows,
      appliedRows: r.applied_rows,
      status: r.status,
      createdAt: r.created_at,
      undoneAt: r.undone_at,
    }));
  }
}
