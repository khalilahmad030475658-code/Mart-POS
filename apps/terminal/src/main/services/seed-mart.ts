/**
 * Module invariants (Playbook GO 1A Deliverable 4 & Blueprint 4.5):
 * - Seeds a realistic Pakistani mart SQLite database (default: 10,000 items, 2,000 finalized bills)
 *   with English and Urdu names, barcodes, tax codes, shifts, valid hash chain, and exact stock
 *   ledger/projection parity.
 */
import { generateUuidV7, openLocalDatabase, runMigrations } from "@mart-pos/db";
import type { Clock } from "@mart-pos/domain";
import { AuditService } from "./audit-service.js";
import { AuthService } from "./auth-service.js";
import { CatalogService } from "./catalog-service.js";
import { SalesService } from "./sales-service.js";
import { ShiftService } from "./shift-service.js";
import { StockService } from "./stock-service.js";

export interface SeedPakistaniMartOptions {
  readonly dbPath: string;
  readonly backupDir?: string;
  readonly itemCount?: number;
  readonly billCount?: number;
  readonly clock: Clock;
}

export interface SeedSummary {
  readonly tenantId: string;
  readonly branchId: string;
  readonly terminalCode: string;
  readonly itemsCreated: number;
  readonly billsCreated: number;
}

const ITEM_TEMPLATES = [
  { en: "Basmati Rice", ur: "باسمتی چاول", unit: "kg", pricePaisa: 34_000n, tax: "EXEMPT" },
  { en: "Cooking Oil 1L", ur: "کوکنگ آئل 1 لیٹر", unit: "btl", pricePaisa: 52_000n, tax: "STD_18" },
  {
    en: "Chakki Atta 10kg",
    ur: "چکی آٹا 10 کلو",
    unit: "bag",
    pricePaisa: 125_000n,
    tax: "EXEMPT",
  },
  {
    en: "Black Tea 190g",
    ur: "کالی چائے 190 گرام",
    unit: "pkt",
    pricePaisa: 46_000n,
    tax: "STD_18",
  },
  { en: "White Sugar 1kg", ur: "سفید چینی 1 کلو", unit: "kg", pricePaisa: 16_000n, tax: "STD_18" },
  { en: "UHT Milk 1L", ur: "دودھ پیک 1 لیٹر", unit: "pkt", pricePaisa: 31_000n, tax: "STD_18" },
  {
    en: "Banaspati Ghee 1kg",
    ur: "بناسپتی گھی 1 کلو",
    unit: "pkt",
    pricePaisa: 54_000n,
    tax: "STD_18",
  },
  { en: "Daal Masoor 1kg", ur: "دال مسور 1 کلو", unit: "kg", pricePaisa: 29_000n, tax: "EXEMPT" },
  {
    en: "Washing Powder 1kg",
    ur: "واشنگ پاؤڈر 1 کلو",
    unit: "pkt",
    pricePaisa: 48_000n,
    tax: "STD_18",
  },
  { en: "Bath Soap 120g", ur: "نہانے کا صابن", unit: "pcs", pricePaisa: 14_500n, tax: "STD_18" },
] as const;

const BRANDS = [
  "Guard",
  "Dalda",
  "Tapal",
  "Olpers",
  "National",
  "Shan",
  "Surf Excel",
  "Lux",
  "Mezan",
  "Kisan",
] as const;

export function seedPakistaniMart(options: SeedPakistaniMartOptions): SeedSummary {
  const itemCount = options.itemCount ?? 10_000;
  const billCount = options.billCount ?? 2_000;
  const tenantId = "tenant-seed-mart";
  const branchId = "branch-main";
  const terminalCode = "T01";

  const conn = openLocalDatabase(options.dbPath);
  try {
    runMigrations(
      conn,
      options.backupDir
        ? { clock: options.clock, backupDir: options.backupDir }
        : { clock: options.clock },
    );

    const audit = new AuditService(conn, options.clock, tenantId, branchId, terminalCode);
    const auth = new AuthService(conn, options.clock, audit, tenantId, branchId);
    const catalog = new CatalogService(conn, options.clock, tenantId, branchId);
    const stock = new StockService(conn, options.clock, tenantId, branchId);
    const shifts = new ShiftService(conn, options.clock, audit, tenantId, branchId, terminalCode);
    const sales = new SalesService(
      conn,
      options.clock,
      stock,
      audit,
      tenantId,
      branchId,
      terminalCode,
    );

    const cashierRole = auth.createRole("Cashier", ["sell", "hold", "open_shift", "close_shift"]);
    const cashier = auth.createUser({
      name: "Ali Raza",
      login: "ali",
      pin: "1234",
      roleId: cashierRole.id,
    });
    const shift = shifts.openShift({ cashierId: cashier.id, openingFloatPaisa: 500_000n });

    catalog.upsertTaxCode({
      code: "STD_18",
      label: "Standard 18%",
      rateBp: 1_800n,
      kind: "standard",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      flags: {},
    });
    catalog.upsertTaxCode({
      code: "EXEMPT",
      label: "Exempt",
      rateBp: 0n,
      kind: "exempt",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      flags: {},
    });

    const seededItems: {
      readonly id: string;
      readonly baseUnitId: string;
      readonly pricePaisa: bigint;
    }[] = [];

    // Seed all items + initial opening stock atomically in one batch transaction for speed
    conn.runInTransaction(() => {
      const now = options.clock.nowUtcIso();
      const effectiveFrom = options.clock.todayBusinessDate();

      const itemStmt = conn.raw.prepare(
        `INSERT INTO items (
          id, tenant_id, code, name_en, name_ur, receipt_name, base_unit, tax_code,
          price_includes_tax, track_batch, is_weighed, reorder_level_milli,
          needs_review, active, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 5000, 0, 1, ?, ?, 1)`,
      );
      const unitStmt = conn.raw.prepare(
        `INSERT INTO item_units (
          id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base,
          price_override_paisa, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, 1000, 1, NULL, ?, ?, 1)`,
      );
      const barcodeStmt = conn.raw.prepare(
        `INSERT INTO item_barcodes (id, tenant_id, item_id, unit_id, barcode, is_primary, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      );
      const priceStmt = conn.raw.prepare(
        `INSERT INTO item_prices (id, tenant_id, item_id, unit_id, price_list, price_paisa, effective_from, created_at)
         VALUES (?, ?, ?, ?, 'default', ?, ?, ?)`,
      );
      const ftsStmt = conn.raw.prepare(
        `INSERT INTO items_fts (item_id, tenant_id, code, barcodes, name_en, name_ur)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const movStmt = conn.raw.prepare(
        `INSERT INTO stock_movements (
          id, tenant_id, branch_id, item_id, batch_id, batch_key,
          qty_delta_milli, reason, source_doc_type, source_doc_id, cost_paisa, created_at
        ) VALUES (?, ?, ?, ?, NULL, '', 200000, 'purchase_receipt', 'seed_opening', 'seed-1', ?, ?)`,
      );
      const lvlStmt = conn.raw.prepare(
        `INSERT INTO stock_levels (
          tenant_id, branch_id, item_id, batch_id, batch_key, on_hand_milli, updated_at
        ) VALUES (?, ?, ?, NULL, '', 200000, ?)`,
      );

      for (let i = 1; i <= itemCount; i += 1) {
        const tmpl = ITEM_TEMPLATES[(i - 1) % ITEM_TEMPLATES.length] ?? ITEM_TEMPLATES[0];
        const brand = BRANDS[(i - 1) % BRANDS.length] ?? BRANDS[0];
        const itemId = generateUuidV7(options.clock);
        const unitId = generateUuidV7(options.clock);
        const code = `SKU-${String(i).padStart(5, "0")}`;
        const barcode = `896100${String(i).padStart(7, "0")}`;
        const nameEn = `${brand} ${tmpl.en} #${i}`;
        const nameUr = `${tmpl.ur} ${i}`;
        const pricePaisa = tmpl.pricePaisa + BigInt((i % 20) * 500);

        itemStmt.run(
          itemId,
          tenantId,
          code,
          nameEn,
          nameUr,
          `${brand} ${tmpl.en}`.slice(0, 40),
          tmpl.unit,
          tmpl.tax,
          now,
          now,
        );
        unitStmt.run(unitId, tenantId, itemId, tmpl.unit, now, now);
        barcodeStmt.run(generateUuidV7(options.clock), tenantId, itemId, unitId, barcode, now);
        priceStmt.run(
          generateUuidV7(options.clock),
          tenantId,
          itemId,
          unitId,
          pricePaisa,
          effectiveFrom,
          now,
        );
        ftsStmt.run(itemId, tenantId, code, barcode, nameEn, nameUr);
        movStmt.run(
          generateUuidV7(options.clock),
          tenantId,
          branchId,
          itemId,
          pricePaisa - 2_000n,
          now,
        );
        lvlStmt.run(tenantId, branchId, itemId, now);

        if (i <= 200) {
          seededItems.push({ id: itemId, baseUnitId: unitId, pricePaisa });
        }
      }
    });

    // Finalize all bills through the real SalesService.finalizeBill inside a batch transaction
    conn.runInTransaction(() => {
      for (let b = 1; b <= billCount; b += 1) {
        const itemA = seededItems[(b - 1) % seededItems.length];
        const itemB = seededItems[(b + 7) % seededItems.length];
        if (!itemA || !itemB) continue;

        const totalPaisa = itemA.pricePaisa + itemB.pricePaisa * 2n;
        sales.finalizeBill({
          draftId: `seed-draft-${b}`,
          shiftId: shift.id,
          cashierId: cashier.id,
          customerId: null,
          lines: [
            {
              itemId: itemA.id,
              unitId: itemA.baseUnitId,
              batchId: null,
              qtyMilli: 1_000n,
              unitPricePaisa: itemA.pricePaisa,
              lineDiscountPaisa: 0n,
            },
            {
              itemId: itemB.id,
              unitId: itemB.baseUnitId,
              batchId: null,
              qtyMilli: 2_000n,
              unitPricePaisa: itemB.pricePaisa,
              lineDiscountPaisa: 0n,
            },
          ],
          billDiscountPaisa: 0n,
          payments: [
            {
              method: "cash",
              amountPaisa: totalPaisa,
              tenderedPaisa: totalPaisa,
              changePaisa: 0n,
              reference: null,
            },
          ],
        });
      }
    });

    return {
      tenantId,
      branchId,
      terminalCode,
      itemsCreated: itemCount,
      billsCreated: billCount,
    };
  } finally {
    conn.close();
  }
}
