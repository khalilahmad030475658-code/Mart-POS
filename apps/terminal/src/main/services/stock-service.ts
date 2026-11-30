/**
 * Module invariants (Blueprint 3.3.4, 5.2 & AGENTS.md Rule 4):
 * - Stock changes ONLY through immutable stock_movements rows.
 * - stock_levels is a projection updated inside the exact same transaction as each movement.
 * - batch_key normalizes NULL batch_id to "" so SQLite enforces one projection row per key.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import type { Clock } from "@mart-pos/domain";
import { StockMovementInputSchema, type StockMovementInput } from "@mart-pos/schemas";

export interface StockReconciliationMismatch {
  readonly itemId: string;
  readonly batchKey: string;
  readonly projectionMilli: bigint;
  readonly movementsSumMilli: bigint;
}

export class StockService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public insertMovementOnly(input: StockMovementInput): string {
    const parsed = StockMovementInputSchema.parse(input);
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const batchKey = parsed.batchId ?? "";

    this.conn.raw
      .prepare(
        `INSERT INTO stock_movements (
          id, tenant_id, branch_id, item_id, batch_id, batch_key,
          qty_delta_milli, reason, source_doc_type, source_doc_id, cost_paisa, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        this.tenantId,
        this.branchId,
        parsed.itemId,
        parsed.batchId,
        batchKey,
        parsed.qtyDeltaMilli,
        parsed.reason,
        parsed.sourceDocType,
        parsed.sourceDocId,
        parsed.costPaisa,
        now,
      );

    return id;
  }

  public applyProjectionDelta(itemId: string, batchId: string | null, qtyDeltaMilli: bigint): void {
    const now = this.clock.nowUtcIso();
    const batchKey = batchId ?? "";
    this.conn.raw
      .prepare(
        `INSERT INTO stock_levels (
          tenant_id, branch_id, item_id, batch_id, batch_key, on_hand_milli, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id, branch_id, item_id, batch_key)
        DO UPDATE SET
          on_hand_milli = on_hand_milli + excluded.on_hand_milli,
          updated_at = excluded.updated_at`,
      )
      .run(this.tenantId, this.branchId, itemId, batchId, batchKey, qtyDeltaMilli, now);
  }

  public recordMovement(input: StockMovementInput): string {
    const parsed = StockMovementInputSchema.parse(input);
    return this.conn.runInTransaction(() => {
      const id = this.insertMovementOnly(parsed);
      this.applyProjectionDelta(parsed.itemId, parsed.batchId, parsed.qtyDeltaMilli);
      return id;
    });
  }

  public getOnHandMilli(itemId: string, batchId: string | null): bigint {
    const batchKey = batchId ?? "";
    const row = this.conn.raw
      .prepare(
        `SELECT on_hand_milli
         FROM stock_levels
         WHERE tenant_id = ? AND branch_id = ? AND item_id = ? AND batch_key = ?`,
      )
      .get(this.tenantId, this.branchId, itemId, batchKey) as
      { on_hand_milli: number | bigint } | undefined;
    return row ? toBigIntValue(row.on_hand_milli) : 0n;
  }

  public reconcileAll(): StockReconciliationMismatch[] {
    const rows = this.conn.raw
      .prepare(
        `WITH mov AS (
           SELECT item_id, batch_key, SUM(qty_delta_milli) AS sum_milli
           FROM stock_movements
           WHERE tenant_id = ? AND branch_id = ?
           GROUP BY item_id, batch_key
         ),
         lvl AS (
           SELECT item_id, batch_key, on_hand_milli
           FROM stock_levels
           WHERE tenant_id = ? AND branch_id = ?
         ),
         keys AS (
           SELECT item_id, batch_key FROM mov
           UNION
           SELECT item_id, batch_key FROM lvl
         )
         SELECT
           k.item_id,
           k.batch_key,
           COALESCE(l.on_hand_milli, 0) AS projection_milli,
           COALESCE(m.sum_milli, 0) AS movements_sum_milli
         FROM keys k
         LEFT JOIN lvl l ON l.item_id = k.item_id AND l.batch_key = k.batch_key
         LEFT JOIN mov m ON m.item_id = k.item_id AND m.batch_key = k.batch_key
         WHERE COALESCE(l.on_hand_milli, 0) <> COALESCE(m.sum_milli, 0)`,
      )
      .all(this.tenantId, this.branchId, this.tenantId, this.branchId) as {
      item_id: string;
      batch_key: string;
      projection_milli: number | bigint;
      movements_sum_milli: number | bigint;
    }[];

    return rows.map((r) => ({
      itemId: r.item_id,
      batchKey: r.batch_key,
      projectionMilli: toBigIntValue(r.projection_milli),
      movementsSumMilli: toBigIntValue(r.movements_sum_milli),
    }));
  }
}
