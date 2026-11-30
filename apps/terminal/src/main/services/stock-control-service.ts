/**
 * Stock Control Service: Stock Adjustments, Stock Take Workflow, Expiry Dashboard,
 * Low-Stock Reorder Suggestions & Dead Stock (Blueprint M6 & 8.2 Scenario 13).
 *
 * Invariants:
 * - Every stock change posts immutable stock_movements + updates stock_levels in the SAME TX.
 * - Stock adjustments require an explicit reason code and approver user id.
 * - Approving a stock take posts adjustment movements for every non-zero variance line atomically
 *   so stock.reconcileAll() stays 100% empty.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import type { AuditService } from "./audit-service.js";
import type { StockService } from "./stock-service.js";

export type AdjustmentReasonCode = "damage" | "expiry" | "theft" | "count_correction" | "other";

export interface StockTakeLineRecord {
  readonly id: string;
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly batchId: string | null;
  readonly systemMilli: bigint;
  readonly countedMilli: bigint;
  readonly varianceMilli: bigint;
}

export interface StockTakeSummary {
  readonly id: string;
  readonly scope: string;
  readonly status: "PLANNED" | "COUNTING" | "REVIEW" | "APPROVED" | "CANCELLED";
  readonly approvedBy: string | null;
  readonly createdAt: string;
  readonly lines: readonly StockTakeLineRecord[];
}

/**
 * Pure integer civil-calendar day index (Howard Hinnant algorithm) for YYYY-MM-DD strings.
 * Avoids any direct Date API usage (AGENTS.md Rule 5).
 */
function isoDateToEpochDay(ymd: string): number {
  const parts = ymd.slice(0, 10).split("-");
  const y0 = Number.parseInt(parts[0] ?? "1970", 10);
  const m0 = Number.parseInt(parts[1] ?? "1", 10);
  const d0 = Number.parseInt(parts[2] ?? "1", 10);
  const y = m0 <= 2 ? y0 - 1 : y0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m0 + (m0 > 2 ? -3 : 9)) + 2) / 5) + d0 - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export class StockControlService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public createStockAdjustment(input: {
    readonly reasonCode: AdjustmentReasonCode;
    readonly note?: string | null;
    readonly approvedBy: string;
    readonly lines: readonly {
      readonly itemId: string;
      readonly batchId?: string | null;
      readonly qtyDeltaMilli: bigint;
      readonly note?: string | null;
    }[];
  }): { readonly id: string; readonly lineCount: number } {
    if (input.lines.length === 0) {
      throw new DomainError("EMPTY_ADJUSTMENT", "Add at least one stock adjustment line.");
    }
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const reasonText = input.note?.trim()
      ? `${input.reasonCode}: ${input.note.trim()}`
      : input.reasonCode;
    const movementReason = input.reasonCode === "damage" ? "damage" : "adjustment";

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO stock_adjustments (id, tenant_id, branch_id, reason, approved_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, this.tenantId, this.branchId, reasonText, input.approvedBy, now);

      for (const l of input.lines) {
        if (l.qtyDeltaMilli === 0n) continue;
        const itemRow = this.conn.raw
          .prepare("SELECT avg_cost_paisa FROM items WHERE tenant_id = ? AND id = ?")
          .get(this.tenantId, l.itemId) as { avg_cost_paisa: number | bigint } | undefined;
        const unitCostPaisa = itemRow ? toBigIntValue(itemRow.avg_cost_paisa) : 0n;

        this.conn.raw
          .prepare(
            `INSERT INTO stock_adjustment_lines (id, tenant_id, adjustment_id, item_id, batch_id, qty_delta_milli, unit_cost_paisa, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            generateUuidV7(this.clock),
            this.tenantId,
            id,
            l.itemId,
            l.batchId ?? null,
            l.qtyDeltaMilli,
            unitCostPaisa,
            l.note?.trim() || null,
          );

        this.stock.insertMovementOnly({
          itemId: l.itemId,
          batchId: l.batchId ?? null,
          qtyDeltaMilli: l.qtyDeltaMilli,
          reason: movementReason,
          sourceDocType: "stock_adjustment",
          sourceDocId: id,
          costPaisa: unitCostPaisa,
        });
        this.stock.applyProjectionDelta(l.itemId, l.batchId ?? null, l.qtyDeltaMilli);
      }

      this.audit.record({
        actorId: input.approvedBy,
        approverId: input.approvedBy,
        action: "STOCK_ADJUSTMENT_POSTED",
        entity: "stock_adjustment",
        entityId: id,
        after: { reasonCode: input.reasonCode, lineCount: input.lines.length },
        reason: reasonText,
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'stock_adjustment', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          id,
          JSON.stringify({ id, reasonCode: input.reasonCode, lineCount: input.lines.length }),
          now,
        );
    });

    return { id, lineCount: input.lines.length };
  }

  /**
   * Blueprint M6 & Scenario 13: Create Stock Take capturing current system_milli snapshot.
   */
  public createStockTake(input: {
    readonly scope: string;
    readonly categoryId?: string | null;
    readonly itemIds?: readonly string[];
    readonly actorId: string;
  }): StockTakeSummary {
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO stock_takes (id, tenant_id, branch_id, scope, status, approved_by, created_at)
           VALUES (?, ?, ?, ?, 'COUNTING', NULL, ?)`,
        )
        .run(id, this.tenantId, this.branchId, input.scope.trim() || "full", now);

      const items = input.categoryId
        ? (this.conn.raw
            .prepare(
              "SELECT id FROM items WHERE tenant_id = ? AND active = 1 AND category_id = ? ORDER BY code ASC LIMIT 200",
            )
            .all(this.tenantId, input.categoryId) as { id: string }[])
        : (this.conn.raw
            .prepare(
              "SELECT id FROM items WHERE tenant_id = ? AND active = 1 ORDER BY code ASC LIMIT 200",
            )
            .all(this.tenantId) as { id: string }[]);

      const filterSet = input.itemIds && input.itemIds.length > 0 ? new Set(input.itemIds) : null;
      const selected = filterSet ? items.filter((it) => filterSet.has(it.id)) : items;

      const insStmt = this.conn.raw.prepare(
        `INSERT INTO stock_take_lines (id, tenant_id, stock_take_id, item_id, batch_id, counted_milli, system_milli, variance_milli)
         VALUES (?, ?, ?, ?, NULL, ?, ?, 0)`,
      );

      for (const it of selected) {
        const sysRow = this.conn.raw
          .prepare(
            `SELECT COALESCE(SUM(on_hand_milli), 0) AS on_hand_m
             FROM stock_levels
             WHERE tenant_id = ? AND branch_id = ? AND item_id = ?`,
          )
          .get(this.tenantId, this.branchId, it.id) as { on_hand_m: number | bigint };
        const sysMilli = toBigIntValue(sysRow.on_hand_m);
        insStmt.run(generateUuidV7(this.clock), this.tenantId, id, it.id, sysMilli, sysMilli);
      }

      this.audit.record({
        actorId: input.actorId,
        action: "STOCK_TAKE_CREATED",
        entity: "stock_take",
        entityId: id,
        after: { scope: input.scope, lineCount: selected.length },
      });
    });

    const created = this.getStockTakeById(id);
    if (!created) {
      throw new DomainError("STOCK_TAKE_NOT_FOUND", "Stock take could not be loaded.");
    }
    return created;
  }

  public recordStockTakeCounts(input: {
    readonly stockTakeId: string;
    readonly counts: readonly { readonly lineId: string; readonly countedMilli: bigint }[];
  }): StockTakeSummary {
    this.conn.runInTransaction(() => {
      const st = this.conn.raw
        .prepare("SELECT status FROM stock_takes WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.stockTakeId) as { status: string } | undefined;
      if (!st || (st.status !== "COUNTING" && st.status !== "REVIEW" && st.status !== "PLANNED")) {
        throw new DomainError(
          "INVALID_STOCK_TAKE",
          "Counts can only be entered on an open stock take.",
        );
      }

      const upd = this.conn.raw.prepare(
        `UPDATE stock_take_lines
         SET counted_milli = ?, variance_milli = ? - system_milli
         WHERE tenant_id = ? AND stock_take_id = ? AND id = ?`,
      );
      for (const c of input.counts) {
        upd.run(c.countedMilli, c.countedMilli, this.tenantId, input.stockTakeId, c.lineId);
      }

      this.conn.raw
        .prepare("UPDATE stock_takes SET status = 'REVIEW' WHERE tenant_id = ? AND id = ?")
        .run(this.tenantId, input.stockTakeId);
    });

    const updated = this.getStockTakeById(input.stockTakeId);
    if (!updated) {
      throw new DomainError("STOCK_TAKE_NOT_FOUND", "Stock take could not be loaded.");
    }
    return updated;
  }

  public approveStockTake(input: { readonly stockTakeId: string; readonly approvedBy: string }): {
    readonly stockTake: StockTakeSummary;
    readonly movementsPosted: number;
  } {
    const now = this.clock.nowUtcIso();
    let movementsPosted = 0;

    this.conn.runInTransaction(() => {
      const st = this.conn.raw
        .prepare("SELECT status FROM stock_takes WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.stockTakeId) as { status: string } | undefined;
      if (!st || st.status === "APPROVED" || st.status === "CANCELLED") {
        throw new DomainError(
          "INVALID_STOCK_TAKE",
          "Stock take is already finalized or cancelled.",
        );
      }

      const lines = this.conn.raw
        .prepare(
          `SELECT id, item_id, batch_id, variance_milli
           FROM stock_take_lines
           WHERE tenant_id = ? AND stock_take_id = ?`,
        )
        .all(this.tenantId, input.stockTakeId) as {
        id: string;
        item_id: string;
        batch_id: string | null;
        variance_milli: number | bigint;
      }[];

      for (const l of lines) {
        const variance = toBigIntValue(l.variance_milli);
        if (variance === 0n) continue;
        const itemRow = this.conn.raw
          .prepare("SELECT avg_cost_paisa FROM items WHERE tenant_id = ? AND id = ?")
          .get(this.tenantId, l.item_id) as { avg_cost_paisa: number | bigint } | undefined;
        const costPaisa = itemRow ? toBigIntValue(itemRow.avg_cost_paisa) : 0n;

        this.stock.insertMovementOnly({
          itemId: l.item_id,
          batchId: l.batch_id,
          qtyDeltaMilli: variance,
          reason: "stock_take",
          sourceDocType: "stock_take",
          sourceDocId: input.stockTakeId,
          costPaisa,
        });
        this.stock.applyProjectionDelta(l.item_id, l.batch_id, variance);
        movementsPosted += 1;
      }

      this.conn.raw
        .prepare(
          "UPDATE stock_takes SET status = 'APPROVED', approved_by = ? WHERE tenant_id = ? AND id = ?",
        )
        .run(input.approvedBy, this.tenantId, input.stockTakeId);

      this.audit.record({
        actorId: input.approvedBy,
        approverId: input.approvedBy,
        action: "STOCK_TAKE_APPROVED",
        entity: "stock_take",
        entityId: input.stockTakeId,
        after: { movementsPosted },
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'stock_take_approved', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          input.stockTakeId,
          JSON.stringify({ stockTakeId: input.stockTakeId, movementsPosted }),
          now,
        );
    });

    const loaded = this.getStockTakeById(input.stockTakeId);
    if (!loaded) {
      throw new DomainError("STOCK_TAKE_NOT_FOUND", "Stock take could not be reloaded.");
    }
    return { stockTake: loaded, movementsPosted };
  }

  public getStockTakeById(stockTakeId: string): StockTakeSummary | undefined {
    const row = this.conn.raw
      .prepare(
        "SELECT id, scope, status, approved_by, created_at FROM stock_takes WHERE tenant_id = ? AND id = ?",
      )
      .get(this.tenantId, stockTakeId) as
      | {
          id: string;
          scope: string;
          status: StockTakeSummary["status"];
          approved_by: string | null;
          created_at: string;
        }
      | undefined;
    if (!row) return undefined;

    const lineRows = this.conn.raw
      .prepare(
        `SELECT stl.id, stl.item_id, i.code, i.name_en, stl.batch_id,
                stl.system_milli, stl.counted_milli, stl.variance_milli
         FROM stock_take_lines stl
         JOIN items i ON i.tenant_id = stl.tenant_id AND i.id = stl.item_id
         WHERE stl.tenant_id = ? AND stl.stock_take_id = ?
         ORDER BY i.code ASC`,
      )
      .all(this.tenantId, stockTakeId) as {
      id: string;
      item_id: string;
      code: string;
      name_en: string;
      batch_id: string | null;
      system_milli: number | bigint;
      counted_milli: number | bigint;
      variance_milli: number | bigint;
    }[];

    return {
      id: row.id,
      scope: row.scope,
      status: row.status,
      approvedBy: row.approved_by,
      createdAt: row.created_at,
      lines: lineRows.map((l) => ({
        id: l.id,
        itemId: l.item_id,
        itemCode: l.code,
        itemName: l.name_en,
        batchId: l.batch_id,
        systemMilli: toBigIntValue(l.system_milli),
        countedMilli: toBigIntValue(l.counted_milli),
        varianceMilli: toBigIntValue(l.variance_milli),
      })),
    };
  }

  public listStockTakes(limit = 20): StockTakeSummary[] {
    const rows = this.conn.raw
      .prepare(
        "SELECT id FROM stock_takes WHERE tenant_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(this.tenantId, this.branchId, limit) as { id: string }[];
    return rows
      .map((r) => this.getStockTakeById(r.id))
      .filter((x): x is StockTakeSummary => x !== undefined);
  }

  public getExpiryBuckets(): readonly {
    readonly batchId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly batchNo: string;
    readonly expiryDate: string;
    readonly bucket: "expired" | "30d" | "60d" | "90d" | "later";
    readonly onHandMilli: bigint;
  }[] {
    const today = this.clock.todayBusinessDate();
    const todayDay = isoDateToEpochDay(today);
    const rows = this.conn.raw
      .prepare(
        `SELECT b.id AS batch_id, i.code, i.name_en, b.batch_no, b.expiry_date,
                COALESCE(sl.on_hand_milli, 0) AS on_hand_m
         FROM batches b
         JOIN items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
         LEFT JOIN stock_levels sl
           ON sl.tenant_id = b.tenant_id AND sl.branch_id = b.branch_id
          AND sl.item_id = b.item_id AND sl.batch_key = b.id
         WHERE b.tenant_id = ? AND b.branch_id = ? AND b.expiry_date IS NOT NULL
         ORDER BY b.expiry_date ASC`,
      )
      .all(this.tenantId, this.branchId) as {
      batch_id: string;
      code: string;
      name_en: string;
      batch_no: string;
      expiry_date: string;
      on_hand_m: number | bigint;
    }[];

    return rows.map((r) => {
      const expDay = isoDateToEpochDay(r.expiry_date);
      const diffDays = expDay - todayDay;
      const bucket: "expired" | "30d" | "60d" | "90d" | "later" =
        diffDays < 0
          ? "expired"
          : diffDays <= 30
            ? "30d"
            : diffDays <= 60
              ? "60d"
              : diffDays <= 90
                ? "90d"
                : "later";
      return {
        batchId: r.batch_id,
        itemCode: r.code,
        itemName: r.name_en,
        batchNo: r.batch_no,
        expiryDate: r.expiry_date,
        bucket,
        onHandMilli: toBigIntValue(r.on_hand_m),
      };
    });
  }

  public getReorderSuggestions(): readonly {
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly baseUnit: string;
    readonly onHandMilli: bigint;
    readonly reorderLevelMilli: bigint;
    readonly suggestedOrderMilli: bigint;
  }[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT i.id, i.code, i.name_en, i.base_unit, i.reorder_level_milli,
                COALESCE(SUM(sl.on_hand_milli), 0) AS on_hand_m
         FROM items i
         LEFT JOIN stock_levels sl
           ON sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
         WHERE i.tenant_id = ? AND i.active = 1
         GROUP BY i.id, i.code, i.name_en, i.base_unit, i.reorder_level_milli
         HAVING COALESCE(SUM(sl.on_hand_milli), 0) <= i.reorder_level_milli
         ORDER BY (i.reorder_level_milli - COALESCE(SUM(sl.on_hand_milli), 0)) DESC`,
      )
      .all(this.branchId, this.tenantId) as {
      id: string;
      code: string;
      name_en: string;
      base_unit: string;
      reorder_level_milli: number | bigint;
      on_hand_m: number | bigint;
    }[];

    return rows.map((r) => {
      const onHandMilli = toBigIntValue(r.on_hand_m);
      const reorderLevelMilli = toBigIntValue(r.reorder_level_milli);
      const suggested = reorderLevelMilli * 2n - onHandMilli;
      return {
        itemId: r.id,
        itemCode: r.code,
        itemName: r.name_en,
        baseUnit: r.base_unit,
        onHandMilli,
        reorderLevelMilli,
        suggestedOrderMilli: suggested > 0n ? suggested : 0n,
      };
    });
  }

  public getDeadStock(noSaleDays = 60): readonly {
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly onHandMilli: bigint;
    readonly lastSoldDate: string | null;
  }[] {
    const todayDay = isoDateToEpochDay(this.clock.todayBusinessDate());
    const rows = this.conn.raw
      .prepare(
        `SELECT i.id, i.code, i.name_en,
                COALESCE(SUM(sl.on_hand_milli), 0) AS on_hand_m,
                (
                  SELECT MAX(s.business_date)
                  FROM sale_lines sln
                  JOIN sales s ON s.tenant_id = sln.tenant_id AND s.id = sln.sale_id
                  WHERE sln.tenant_id = i.tenant_id AND sln.item_id = i.id AND s.status = 'FINALIZED'
                ) AS last_sold_date
         FROM items i
         LEFT JOIN stock_levels sl
           ON sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
         WHERE i.tenant_id = ? AND i.active = 1
         GROUP BY i.id, i.code, i.name_en
         HAVING COALESCE(SUM(sl.on_hand_milli), 0) > 0
         ORDER BY last_sold_date ASC, i.code ASC`,
      )
      .all(this.branchId, this.tenantId) as {
      id: string;
      code: string;
      name_en: string;
      on_hand_m: number | bigint;
      last_sold_date: string | null;
    }[];

    return rows
      .filter((r) => {
        if (!r.last_sold_date) return true;
        return todayDay - isoDateToEpochDay(r.last_sold_date) >= noSaleDays;
      })
      .map((r) => ({
        itemId: r.id,
        itemCode: r.code,
        itemName: r.name_en,
        onHandMilli: toBigIntValue(r.on_hand_m),
        lastSoldDate: r.last_sold_date,
      }));
  }
}
