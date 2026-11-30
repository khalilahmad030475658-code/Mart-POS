/**
 * Module invariants (Blueprint 5.4 & M3):
 * - At most one OPEN/CLOSING shift per terminal (enforced by partial unique index).
 * - Shift cannot close while any DRAFT sale exists on that terminal.
 * - Expected cash = opening_float + cash_sales + cash_in - cash_out - cash_drops - cash_payouts.
 * - Closed shifts are immutable (enforced by SQLite triggers).
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import {
  CashMovementInputSchema,
  CloseShiftInputSchema,
  OpenShiftInputSchema,
  type CashMovementInput,
  type CloseShiftInput,
  type OpenShiftInput,
} from "@mart-pos/schemas";
import type { AuditService } from "./audit-service.js";

export interface ShiftRecord {
  readonly id: string;
  readonly status: "OPEN" | "CLOSING" | "CLOSED";
  readonly businessDate: string;
  readonly openingFloatPaisa: bigint;
  readonly expectedCashPaisa: bigint | null;
  readonly countedCashPaisa: bigint | null;
  readonly variancePaisa: bigint | null;
}

export class ShiftService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalCode: string,
  ) {}

  public openShift(rawInput: OpenShiftInput): ShiftRecord {
    const input = OpenShiftInputSchema.parse(rawInput);
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = this.clock.todayBusinessDate();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO shifts (
            id, tenant_id, branch_id, terminal_code, cashier_id, business_date,
            opened_at, opening_float_paisa, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          this.terminalCode,
          input.cashierId,
          businessDate,
          now,
          input.openingFloatPaisa,
          now,
        );

      this.audit.record({
        actorId: input.cashierId,
        action: "SHIFT_OPEN",
        entity: "shift",
        entityId: id,
        after: { openingFloatPaisa: input.openingFloatPaisa },
      });
    });

    return {
      id,
      status: "OPEN",
      businessDate,
      openingFloatPaisa: input.openingFloatPaisa,
      expectedCashPaisa: null,
      countedCashPaisa: null,
      variancePaisa: null,
    };
  }

  public recordCashMovement(rawInput: CashMovementInput): string {
    const input = CashMovementInputSchema.parse(rawInput);
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      const shift = this.conn.raw
        .prepare("SELECT status FROM shifts WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.shiftId) as { status: string } | undefined;

      if (!shift || shift.status !== "OPEN") {
        throw new DomainError(
          "SHIFT_NOT_OPEN",
          "Cash movements can only be recorded on an open shift.",
        );
      }

      this.conn.raw
        .prepare(
          `INSERT INTO cash_movements (
            id, tenant_id, branch_id, shift_id, kind, amount_paisa, reason, approved_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          input.shiftId,
          input.kind,
          input.amountPaisa,
          input.reason,
          input.approvedBy,
          now,
        );

      this.audit.record({
        actorId: input.approvedBy,
        action: `CASH_MOVEMENT_${input.kind.toUpperCase()}`,
        entity: "cash_movement",
        entityId: id,
        after: { shiftId: input.shiftId, kind: input.kind, amountPaisa: input.amountPaisa },
        reason: input.reason,
      });
    });

    return id;
  }

  public closeShift(rawInput: CloseShiftInput): ShiftRecord {
    const input = CloseShiftInputSchema.parse(rawInput);
    const now = this.clock.nowUtcIso();

    return this.conn.runInTransaction(() => {
      const shift = this.conn.raw
        .prepare(
          `SELECT id, status, business_date, opening_float_paisa
           FROM shifts
           WHERE tenant_id = ? AND id = ?`,
        )
        .get(this.tenantId, input.shiftId) as
        | {
            id: string;
            status: string;
            business_date: string;
            opening_float_paisa: number | bigint;
          }
        | undefined;

      if (!shift || shift.status === "CLOSED") {
        throw new DomainError("SHIFT_NOT_OPEN", "Shift is already closed or does not exist.");
      }

      const openDraft = this.conn.raw
        .prepare(
          `SELECT 1 AS has_draft
           FROM sales
           WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ? AND status = 'DRAFT'
           LIMIT 1`,
        )
        .get(this.tenantId, this.branchId, this.terminalCode) as { has_draft: number } | undefined;

      if (openDraft?.has_draft === 1) {
        throw new DomainError(
          "OPEN_DRAFT_EXISTS",
          "Cannot close shift while an open draft bill exists. Hold or void the draft first.",
        );
      }

      const cashSalesRow = this.conn.raw
        .prepare(
          `SELECT COALESCE(SUM(sp.amount_paisa), 0) AS cash_sales
           FROM sale_payments sp
           JOIN sales s ON s.tenant_id = sp.tenant_id AND s.id = sp.sale_id
           WHERE s.tenant_id = ? AND s.shift_id = ? AND s.status = 'FINALIZED' AND sp.method = 'cash'`,
        )
        .get(this.tenantId, input.shiftId) as { cash_sales: number | bigint };

      const cashInRow = this.conn.raw
        .prepare(
          `SELECT COALESCE(SUM(amount_paisa), 0) AS total_in
           FROM cash_movements
           WHERE tenant_id = ? AND shift_id = ? AND kind = 'in'`,
        )
        .get(this.tenantId, input.shiftId) as { total_in: number | bigint };

      const cashOutRow = this.conn.raw
        .prepare(
          `SELECT COALESCE(SUM(amount_paisa), 0) AS total_out
           FROM cash_movements
           WHERE tenant_id = ? AND shift_id = ? AND kind IN ('out', 'drop', 'payout')`,
        )
        .get(this.tenantId, input.shiftId) as { total_out: number | bigint };

      const openingFloatPaisa = toBigIntValue(shift.opening_float_paisa);
      const expectedCashPaisa =
        openingFloatPaisa +
        toBigIntValue(cashSalesRow.cash_sales) +
        toBigIntValue(cashInRow.total_in) -
        toBigIntValue(cashOutRow.total_out);
      const variancePaisa = input.countedCashPaisa - expectedCashPaisa;

      this.conn.raw
        .prepare(
          `UPDATE shifts
           SET closed_at = ?, counted_cash_paisa = ?, expected_cash_paisa = ?,
               variance_paisa = ?, approved_by = ?, note = ?, status = 'CLOSED'
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(
          now,
          input.countedCashPaisa,
          expectedCashPaisa,
          variancePaisa,
          input.approvedBy,
          input.note ?? null,
          this.tenantId,
          input.shiftId,
        );

      this.audit.record({
        actorId: input.approvedBy,
        action: "SHIFT_CLOSE",
        entity: "shift",
        entityId: input.shiftId,
        after: {
          expectedCashPaisa,
          countedCashPaisa: input.countedCashPaisa,
          variancePaisa,
        },
        reason: input.note ?? null,
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'shift_closed', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          input.shiftId,
          JSON.stringify({
            shiftId: input.shiftId,
            expectedCashPaisa: expectedCashPaisa.toString(10),
            countedCashPaisa: input.countedCashPaisa.toString(10),
            variancePaisa: variancePaisa.toString(10),
          }),
          now,
        );

      return {
        id: input.shiftId,
        status: "CLOSED",
        businessDate: shift.business_date,
        openingFloatPaisa,
        expectedCashPaisa,
        countedCashPaisa: input.countedCashPaisa,
        variancePaisa,
      };
    });
  }
}
