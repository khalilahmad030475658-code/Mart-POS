/**
 * Module invariants (Blueprint 5.2 & M4):
 * - Barcodes are unique per tenant across all items.
 * - Exactly one base unit (factor_to_base_milli = 1000) per item.
 * - Base unit cannot change after the first stock movement.
 * - items_fts keeps code, barcodes, English name, and Urdu name searchable under 100 ms.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, validateTaxCodes, type Clock, type TaxCode } from "@mart-pos/domain";
import { CreateItemInputSchema, type CreateItemInput } from "@mart-pos/schemas";

export interface CreatedItemResult {
  readonly id: string;
  readonly code: string;
  readonly baseUnitId: string;
}

export interface BarcodeLookupResult {
  readonly item: {
    readonly id: string;
    readonly code: string;
    readonly nameEn: string;
    readonly nameUr: string;
    readonly taxCode: string;
    readonly priceIncludesTax: boolean;
    readonly isWeighed: boolean;
    readonly needsReview: boolean;
  };
  readonly unit: {
    readonly id: string;
    readonly unitName: string;
    readonly factorToBaseMilli: bigint;
    readonly priceOverridePaisa: bigint | null;
  };
  readonly effectivePricePaisa: bigint;
  readonly stockOnHandMilli: bigint;
}

export interface CategoryRecord {
  readonly id: string;
  readonly name: string;
}

export interface CatalogItemSummary extends BarcodeLookupResult {
  readonly primaryBarcode: string;
  readonly categoryId: string | null;
}

export type QuickTabKind = "frequent" | "weighed" | "categories" | "quick_keys";

export interface ItemSearchHit {
  readonly id: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly barcodes: string;
}

function buildFtsQuery(raw: string, prefixAll = false): string {
  const tokens = raw
    .trim()
    .replaceAll('"', " ")
    .replaceAll("*", " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return "";
  return tokens
    .map((t, idx) => (prefixAll || idx === tokens.length - 1 ? `"${t}"*` : `"${t}"`))
    .join(" AND ");
}

export class CatalogService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public upsertTaxCode(taxCode: TaxCode): string {
    const existingRows = this.conn.raw
      .prepare(
        `SELECT code, label, rate_bp, kind, effective_from, effective_to, flags_json
         FROM tax_codes
         WHERE tenant_id = ? AND active = 1`,
      )
      .all(this.tenantId) as {
      code: string;
      label: string;
      rate_bp: number | bigint;
      kind: TaxCode["kind"];
      effective_from: string;
      effective_to: string | null;
      flags_json: string;
    }[];

    const existing: TaxCode[] = existingRows.map((r) => ({
      code: r.code,
      label: r.label,
      rateBp: toBigIntValue(r.rate_bp),
      kind: r.kind,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to,
      flags: JSON.parse(r.flags_json) as Record<string, boolean>,
    }));

    validateTaxCodes([...existing, taxCode]);

    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    this.conn.raw
      .prepare(
        `INSERT INTO tax_codes (
          id, tenant_id, code, label, rate_bp, kind, effective_from, effective_to,
          flags_json, active, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`,
      )
      .run(
        id,
        this.tenantId,
        taxCode.code,
        taxCode.label,
        taxCode.rateBp,
        taxCode.kind,
        taxCode.effectiveFrom,
        taxCode.effectiveTo,
        JSON.stringify(taxCode.flags),
        now,
        now,
      );
    return id;
  }

  public createItem(rawInput: CreateItemInput): CreatedItemResult {
    const input = CreateItemInputSchema.parse(rawInput);
    const itemId = generateUuidV7(this.clock);
    const baseUnitId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const effectiveFrom = this.clock.todayBusinessDate();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO items (
            id, tenant_id, code, name_en, name_ur, receipt_name, category_id, brand_id,
            base_unit, tax_code, price_includes_tax, track_batch, is_weighed,
            reorder_level_milli, classification_code, needs_review, active,
            created_at, updated_at, version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`,
        )
        .run(
          itemId,
          this.tenantId,
          input.code,
          input.nameEn,
          input.nameUr,
          input.receiptName,
          input.categoryId ?? null,
          input.brandId ?? null,
          input.baseUnit,
          input.taxCode,
          input.priceIncludesTax ? 1 : 0,
          input.trackBatch ? 1 : 0,
          input.isWeighed ? 1 : 0,
          input.reorderLevelMilli,
          input.classificationCode ?? null,
          input.needsReview ? 1 : 0,
          now,
          now,
        );

      this.conn.raw
        .prepare(
          `INSERT INTO item_units (
            id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base,
            price_override_paisa, created_at, updated_at, version
          ) VALUES (?, ?, ?, ?, 1000, 1, NULL, ?, ?, 1)`,
        )
        .run(baseUnitId, this.tenantId, itemId, input.baseUnit, now, now);

      this.conn.raw
        .prepare(
          `INSERT INTO item_barcodes (id, tenant_id, item_id, unit_id, barcode, is_primary, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          itemId,
          baseUnitId,
          input.primaryBarcode,
          now,
        );

      this.conn.raw
        .prepare(
          `INSERT INTO item_prices (id, tenant_id, item_id, unit_id, price_list, price_paisa, effective_from, created_at)
           VALUES (?, ?, ?, ?, 'default', ?, ?, ?)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          itemId,
          baseUnitId,
          input.pricePaisa,
          effectiveFrom,
          now,
        );

      const allBarcodes = [input.primaryBarcode];
      for (const extra of input.extraUnits ?? []) {
        const unitId = generateUuidV7(this.clock);
        this.conn.raw
          .prepare(
            `INSERT INTO item_units (
              id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base,
              price_override_paisa, created_at, updated_at, version
            ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1)`,
          )
          .run(
            unitId,
            this.tenantId,
            itemId,
            extra.unitName,
            extra.factorToBaseMilli,
            extra.priceOverridePaisa ?? null,
            now,
            now,
          );

        if (extra.barcode) {
          allBarcodes.push(extra.barcode);
          this.conn.raw
            .prepare(
              `INSERT INTO item_barcodes (id, tenant_id, item_id, unit_id, barcode, is_primary, created_at)
               VALUES (?, ?, ?, ?, ?, 0, ?)`,
            )
            .run(generateUuidV7(this.clock), this.tenantId, itemId, unitId, extra.barcode, now);
        }
      }

      this.conn.raw
        .prepare(
          `INSERT INTO items_fts (item_id, tenant_id, code, barcodes, name_en, name_ur)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(itemId, this.tenantId, input.code, allBarcodes.join(" "), input.nameEn, input.nameUr);
    });

    void this.branchId;
    return { id: itemId, code: input.code, baseUnitId };
  }

  public findByBarcode(barcode: string): BarcodeLookupResult | undefined {
    const row = this.conn.raw
      .prepare(
        `SELECT
           i.id AS item_id, i.code, i.name_en, i.name_ur, i.tax_code, i.price_includes_tax,
           i.is_weighed, i.needs_review,
           u.id AS unit_id, u.unit_name, u.factor_to_base_milli, u.price_override_paisa,
           (
             SELECT p.price_paisa FROM item_prices p
             WHERE p.tenant_id = i.tenant_id AND p.item_id = i.id AND p.price_list = 'default'
               AND p.effective_from <= ?
             ORDER BY p.effective_from DESC, p.rowid DESC
             LIMIT 1
           ) AS base_price_paisa,
           COALESCE((
             SELECT SUM(sl.on_hand_milli) FROM stock_levels sl
             WHERE sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
           ), 0) AS stock_on_hand_milli
         FROM item_barcodes b
         JOIN items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
         JOIN item_units u ON u.tenant_id = b.tenant_id AND u.id = b.unit_id
         WHERE b.tenant_id = ? AND b.barcode = ? AND i.active = 1`,
      )
      .get(this.clock.todayBusinessDate(), this.branchId, this.tenantId, barcode.trim()) as
      | {
          item_id: string;
          code: string;
          name_en: string;
          name_ur: string;
          tax_code: string;
          price_includes_tax: number;
          is_weighed: number;
          needs_review: number;
          unit_id: string;
          unit_name: string;
          factor_to_base_milli: number | bigint;
          price_override_paisa: number | bigint | null;
          base_price_paisa: number | bigint | null;
          stock_on_hand_milli: number | bigint;
        }
      | undefined;

    if (!row) return undefined;
    const priceOverride =
      row.price_override_paisa !== null ? toBigIntValue(row.price_override_paisa) : null;
    const basePrice = row.base_price_paisa !== null ? toBigIntValue(row.base_price_paisa) : 0n;

    return {
      item: {
        id: row.item_id,
        code: row.code,
        nameEn: row.name_en,
        nameUr: row.name_ur,
        taxCode: row.tax_code,
        priceIncludesTax: row.price_includes_tax === 1,
        isWeighed: row.is_weighed === 1,
        needsReview: row.needs_review === 1,
      },
      unit: {
        id: row.unit_id,
        unitName: row.unit_name,
        factorToBaseMilli: toBigIntValue(row.factor_to_base_milli),
        priceOverridePaisa: priceOverride,
      },
      effectivePricePaisa: priceOverride ?? basePrice,
      stockOnHandMilli: toBigIntValue(row.stock_on_hand_milli),
    };
  }

  public findByCode(code: string): BarcodeLookupResult | undefined {
    const trimmed = code.trim();
    const row = this.conn.raw
      .prepare(
        `SELECT
           i.id AS item_id, i.code, i.name_en, i.name_ur, i.tax_code, i.price_includes_tax,
           i.is_weighed, i.needs_review,
           u.id AS unit_id, u.unit_name, u.factor_to_base_milli, u.price_override_paisa,
           (
             SELECT p.price_paisa FROM item_prices p
             WHERE p.tenant_id = i.tenant_id AND p.item_id = i.id AND p.price_list = 'default'
               AND p.effective_from <= ?
             ORDER BY p.effective_from DESC, p.rowid DESC
             LIMIT 1
           ) AS base_price_paisa,
           COALESCE((
             SELECT SUM(sl.on_hand_milli) FROM stock_levels sl
             WHERE sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
           ), 0) AS stock_on_hand_milli
         FROM items i
         JOIN item_units u ON u.tenant_id = i.tenant_id AND u.item_id = i.id AND u.is_base = 1
         WHERE i.tenant_id = ? AND (i.code = ? OR i.code = ?) AND i.active = 1
         LIMIT 1`,
      )
      .get(
        this.clock.todayBusinessDate(),
        this.branchId,
        this.tenantId,
        trimmed,
        `SKU-${trimmed}`,
      ) as
      | {
          item_id: string;
          code: string;
          name_en: string;
          name_ur: string;
          tax_code: string;
          price_includes_tax: number;
          is_weighed: number;
          needs_review: number;
          unit_id: string;
          unit_name: string;
          factor_to_base_milli: number | bigint;
          price_override_paisa: number | bigint | null;
          base_price_paisa: number | bigint | null;
          stock_on_hand_milli: number | bigint;
        }
      | undefined;

    if (!row) return undefined;
    const priceOverride =
      row.price_override_paisa !== null ? toBigIntValue(row.price_override_paisa) : null;
    const basePrice = row.base_price_paisa !== null ? toBigIntValue(row.base_price_paisa) : 0n;

    return {
      item: {
        id: row.item_id,
        code: row.code,
        nameEn: row.name_en,
        nameUr: row.name_ur,
        taxCode: row.tax_code,
        priceIncludesTax: row.price_includes_tax === 1,
        isWeighed: row.is_weighed === 1,
        needsReview: row.needs_review === 1,
      },
      unit: {
        id: row.unit_id,
        unitName: row.unit_name,
        factorToBaseMilli: toBigIntValue(row.factor_to_base_milli),
        priceOverridePaisa: priceOverride,
      },
      effectivePricePaisa: priceOverride ?? basePrice,
      stockOnHandMilli: toBigIntValue(row.stock_on_hand_milli),
    };
  }

  public getItemById(itemId: string, unitId?: string): CatalogItemSummary | undefined {
    const row = this.conn.raw
      .prepare(
        `SELECT
           i.id AS item_id, i.code, i.name_en, i.name_ur, i.tax_code, i.price_includes_tax,
           i.is_weighed, i.needs_review, i.category_id,
           u.id AS unit_id, u.unit_name, u.factor_to_base_milli, u.price_override_paisa,
           COALESCE((
             SELECT b.barcode FROM item_barcodes b
             WHERE b.tenant_id = i.tenant_id AND b.item_id = i.id AND b.is_primary = 1
             LIMIT 1
           ), '') AS primary_barcode,
           (
             SELECT p.price_paisa FROM item_prices p
             WHERE p.tenant_id = i.tenant_id AND p.item_id = i.id AND p.price_list = 'default'
               AND p.effective_from <= ?
             ORDER BY p.effective_from DESC, p.rowid DESC
             LIMIT 1
           ) AS base_price_paisa,
           COALESCE((
             SELECT SUM(sl.on_hand_milli) FROM stock_levels sl
             WHERE sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
           ), 0) AS stock_on_hand_milli
         FROM items i
         JOIN item_units u ON u.tenant_id = i.tenant_id AND u.item_id = i.id
           AND (? IS NULL AND u.is_base = 1 OR u.id = ?)
         WHERE i.tenant_id = ? AND i.id = ? AND i.active = 1
         LIMIT 1`,
      )
      .get(
        this.clock.todayBusinessDate(),
        this.branchId,
        unitId ?? null,
        unitId ?? null,
        this.tenantId,
        itemId,
      ) as
      | {
          item_id: string;
          code: string;
          name_en: string;
          name_ur: string;
          tax_code: string;
          price_includes_tax: number;
          is_weighed: number;
          needs_review: number;
          category_id: string | null;
          unit_id: string;
          unit_name: string;
          factor_to_base_milli: number | bigint;
          price_override_paisa: number | bigint | null;
          primary_barcode: string;
          base_price_paisa: number | bigint | null;
          stock_on_hand_milli: number | bigint;
        }
      | undefined;

    if (!row) return undefined;
    const priceOverride =
      row.price_override_paisa !== null ? toBigIntValue(row.price_override_paisa) : null;
    const basePrice = row.base_price_paisa !== null ? toBigIntValue(row.base_price_paisa) : 0n;
    return {
      item: {
        id: row.item_id,
        code: row.code,
        nameEn: row.name_en,
        nameUr: row.name_ur,
        taxCode: row.tax_code,
        priceIncludesTax: row.price_includes_tax === 1,
        isWeighed: row.is_weighed === 1,
        needsReview: row.needs_review === 1,
      },
      unit: {
        id: row.unit_id,
        unitName: row.unit_name,
        factorToBaseMilli: toBigIntValue(row.factor_to_base_milli),
        priceOverridePaisa: priceOverride,
      },
      effectivePricePaisa: priceOverride ?? basePrice,
      stockOnHandMilli: toBigIntValue(row.stock_on_hand_milli),
      primaryBarcode: row.primary_barcode,
      categoryId: row.category_id,
    };
  }

  public listTaxCodes(): TaxCode[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT code, label, rate_bp, kind, effective_from, effective_to, flags_json
         FROM tax_codes
         WHERE tenant_id = ? AND active = 1
         ORDER BY code ASC`,
      )
      .all(this.tenantId) as {
      code: string;
      label: string;
      rate_bp: number | bigint;
      kind: TaxCode["kind"];
      effective_from: string;
      effective_to: string | null;
      flags_json: string;
    }[];

    return rows.map((r) => ({
      code: r.code,
      label: r.label,
      rateBp: toBigIntValue(r.rate_bp),
      kind: r.kind,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to,
      flags: JSON.parse(r.flags_json) as Record<string, boolean>,
    }));
  }

  public createCategory(name: string, sortOrder = 0): CategoryRecord {
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    this.conn.raw
      .prepare(
        `INSERT INTO categories (id, tenant_id, name, parent_id, sort_order, active, created_at, updated_at, version)
         VALUES (?, ?, ?, NULL, ?, 1, ?, ?, 1)`,
      )
      .run(id, this.tenantId, name.trim(), sortOrder, now, now);
    return { id, name: name.trim() };
  }

  public listCategories(): CategoryRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, name
         FROM categories
         WHERE tenant_id = ? AND active = 1
         ORDER BY sort_order ASC, name ASC`,
      )
      .all(this.tenantId) as { id: string; name: string }[];
    return rows;
  }

  public searchItemsDetailed(query: string, limit = 24): CatalogItemSummary[] {
    const fastFtsQuery = buildFtsQuery(query, false);
    if (!fastFtsQuery) return [];
    const today = this.clock.todayBusinessDate();

    // MATERIALIZED + CROSS JOIN forces SQLite to drive the join from the <=24 FTS hits
    // instead of scanning all 50,000 rows in items (Blueprint 1.4 <100ms 50k search budget).
    const stmt = this.conn.raw.prepare(
      `WITH fts_hits AS MATERIALIZED (
         SELECT item_id
         FROM items_fts
         WHERE tenant_id = ? AND items_fts MATCH ?
         LIMIT ?
       )
       SELECT
         i.id AS item_id, i.code, i.name_en, i.name_ur, i.tax_code, i.price_includes_tax,
         i.is_weighed, i.needs_review, i.category_id,
         u.id AS unit_id, u.unit_name, u.factor_to_base_milli, u.price_override_paisa,
         COALESCE((
           SELECT b.barcode FROM item_barcodes b
           WHERE b.tenant_id = i.tenant_id AND b.item_id = i.id AND b.is_primary = 1
           LIMIT 1
         ), '') AS primary_barcode,
         (
           SELECT p.price_paisa FROM item_prices p
           WHERE p.tenant_id = i.tenant_id AND p.item_id = i.id AND p.unit_id = u.id
             AND p.price_list = 'default' AND p.effective_from <= ?
           ORDER BY p.effective_from DESC
           LIMIT 1
         ) AS base_price_paisa,
         COALESCE((
           SELECT SUM(sl.on_hand_milli) FROM stock_levels sl
           WHERE sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
         ), 0) AS stock_on_hand_milli
       FROM fts_hits h
       CROSS JOIN items i ON i.id = h.item_id AND i.tenant_id = ? AND i.active = 1
       JOIN item_units u ON u.tenant_id = i.tenant_id AND u.item_id = i.id AND u.is_base = 1`,
    );

    let rows = stmt.all(
      this.tenantId,
      fastFtsQuery,
      limit,
      today,
      this.branchId,
      this.tenantId,
    ) as {
      item_id: string;
      code: string;
      name_en: string;
      name_ur: string;
      tax_code: string;
      price_includes_tax: number;
      is_weighed: number;
      needs_review: number;
      category_id: string | null;
      unit_id: string;
      unit_name: string;
      factor_to_base_milli: number | bigint;
      price_override_paisa: number | bigint | null;
      primary_barcode: string;
      base_price_paisa: number | bigint | null;
      stock_on_hand_milli: number | bigint;
    }[];

    if (rows.length === 0) {
      const broadFtsQuery = buildFtsQuery(query, true);
      if (broadFtsQuery && broadFtsQuery !== fastFtsQuery) {
        rows = stmt.all(
          this.tenantId,
          broadFtsQuery,
          limit,
          today,
          this.branchId,
          this.tenantId,
        ) as typeof rows;
      }
    }

    return rows.map((row) => {
      const priceOverride =
        row.price_override_paisa !== null ? toBigIntValue(row.price_override_paisa) : null;
      const basePrice = row.base_price_paisa !== null ? toBigIntValue(row.base_price_paisa) : 0n;
      return {
        item: {
          id: row.item_id,
          code: row.code,
          nameEn: row.name_en,
          nameUr: row.name_ur,
          taxCode: row.tax_code,
          priceIncludesTax: row.price_includes_tax === 1,
          isWeighed: row.is_weighed === 1,
          needsReview: row.needs_review === 1,
        },
        unit: {
          id: row.unit_id,
          unitName: row.unit_name,
          factorToBaseMilli: toBigIntValue(row.factor_to_base_milli),
          priceOverridePaisa: priceOverride,
        },
        effectivePricePaisa: priceOverride ?? basePrice,
        stockOnHandMilli: toBigIntValue(row.stock_on_hand_milli),
        primaryBarcode: row.primary_barcode,
        categoryId: row.category_id,
      };
    });
  }

  public listQuickTabItems(
    tab: QuickTabKind,
    categoryId: string | null = null,
    limit = 16,
  ): CatalogItemSummary[] {
    const today = this.clock.todayBusinessDate();
    const filterWeighed = tab === "weighed" ? 1 : 0;
    const filterCategory = tab === "categories" && categoryId ? categoryId : null;

    const rows = this.conn.raw
      .prepare(
        `SELECT
           i.id AS item_id, i.code, i.name_en, i.name_ur, i.tax_code, i.price_includes_tax,
           i.is_weighed, i.needs_review, i.category_id,
           u.id AS unit_id, u.unit_name, u.factor_to_base_milli, u.price_override_paisa,
           COALESCE((
             SELECT b.barcode FROM item_barcodes b
             WHERE b.tenant_id = i.tenant_id AND b.item_id = i.id AND b.is_primary = 1
             LIMIT 1
           ), '') AS primary_barcode,
           (
             SELECT p.price_paisa FROM item_prices p
             WHERE p.tenant_id = i.tenant_id AND p.item_id = i.id AND p.price_list = 'default'
               AND p.effective_from <= ?
             ORDER BY p.effective_from DESC, p.rowid DESC
             LIMIT 1
           ) AS base_price_paisa,
           COALESCE((
             SELECT SUM(sl.on_hand_milli) FROM stock_levels sl
             WHERE sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
           ), 0) AS stock_on_hand_milli
         FROM items i
         JOIN item_units u ON u.tenant_id = i.tenant_id AND u.item_id = i.id AND u.is_base = 1
         WHERE i.tenant_id = ? AND i.active = 1
           AND (? = 0 OR i.is_weighed = 1)
           AND (? IS NULL OR i.category_id = ?)
         ORDER BY i.rowid ASC
         LIMIT ?`,
      )
      .all(
        today,
        this.branchId,
        this.tenantId,
        filterWeighed,
        filterCategory,
        filterCategory,
        limit,
      ) as {
      item_id: string;
      code: string;
      name_en: string;
      name_ur: string;
      tax_code: string;
      price_includes_tax: number;
      is_weighed: number;
      needs_review: number;
      category_id: string | null;
      unit_id: string;
      unit_name: string;
      factor_to_base_milli: number | bigint;
      price_override_paisa: number | bigint | null;
      primary_barcode: string;
      base_price_paisa: number | bigint | null;
      stock_on_hand_milli: number | bigint;
    }[];

    return rows.map((row) => {
      const priceOverride =
        row.price_override_paisa !== null ? toBigIntValue(row.price_override_paisa) : null;
      const basePrice = row.base_price_paisa !== null ? toBigIntValue(row.base_price_paisa) : 0n;
      return {
        item: {
          id: row.item_id,
          code: row.code,
          nameEn: row.name_en,
          nameUr: row.name_ur,
          taxCode: row.tax_code,
          priceIncludesTax: row.price_includes_tax === 1,
          isWeighed: row.is_weighed === 1,
          needsReview: row.needs_review === 1,
        },
        unit: {
          id: row.unit_id,
          unitName: row.unit_name,
          factorToBaseMilli: toBigIntValue(row.factor_to_base_milli),
          priceOverridePaisa: priceOverride,
        },
        effectivePricePaisa: priceOverride ?? basePrice,
        stockOnHandMilli: toBigIntValue(row.stock_on_hand_milli),
        primaryBarcode: row.primary_barcode,
        categoryId: row.category_id,
      };
    });
  }

  public searchItems(query: string, limit = 50): ItemSearchHit[] {
    const ftsQuery = buildFtsQuery(query);
    if (!ftsQuery) return [];

    const rows = this.conn.raw
      .prepare(
        `SELECT item_id, code, name_en, name_ur, barcodes
         FROM items_fts
         WHERE tenant_id = ? AND items_fts MATCH ?
         LIMIT ?`,
      )
      .all(this.tenantId, ftsQuery, limit) as {
      item_id: string;
      code: string;
      name_en: string;
      name_ur: string;
      barcodes: string;
    }[];

    return rows.map((r) => ({
      id: r.item_id,
      code: r.code,
      nameEn: r.name_en,
      nameUr: r.name_ur,
      barcodes: r.barcodes,
    }));
  }

  public updateBaseUnit(itemId: string, nextBaseUnit: string): void {
    const trimmed = nextBaseUnit.trim();
    if (!trimmed) {
      throw new DomainError("INVALID_BASE_UNIT", "Base unit name must not be empty.");
    }

    this.conn.runInTransaction(() => {
      const mov = this.conn.raw
        .prepare(
          "SELECT 1 AS has_mov FROM stock_movements WHERE tenant_id = ? AND item_id = ? LIMIT 1",
        )
        .get(this.tenantId, itemId) as { has_mov: number } | undefined;

      if (mov?.has_mov === 1) {
        throw new DomainError(
          "BASE_UNIT_LOCKED",
          "Base unit cannot change after the first stock movement.",
        );
      }

      const now = this.clock.nowUtcIso();
      this.conn.raw
        .prepare(
          `UPDATE items
           SET base_unit = ?, updated_at = ?, version = version + 1
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(trimmed, now, this.tenantId, itemId);

      this.conn.raw
        .prepare(
          `UPDATE item_units
           SET unit_name = ?, updated_at = ?, version = version + 1
           WHERE tenant_id = ? AND item_id = ? AND is_base = 1`,
        )
        .run(trimmed, now, this.tenantId, itemId);
    });
  }
}
