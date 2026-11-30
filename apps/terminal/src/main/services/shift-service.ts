/**
 * Module invariants (Blueprint 5.4 & M3):
 * - At most one OPEN/CLOSING shift per terminal (enforced by partial unique index).
 * - Shift cannot close while any DRAFT sale exists on that terminal.
 * - Expected cash = opening_float + cash_sales + cash_in - cash_out - cash_drops - cash_payouts.
 * - Closed shifts are immutable (enforced by SQLite triggers).
 */
import {
  computeDocumentHash,
  generateUuidV7,
  toBigIntValue,
  type LocalDatabaseConnection,
} from "@mart-pos/db";
import { DomainError, formatPkr, Money, type Clock } from "@mart-pos/domain";
import {
  CashMovementInputSchema,
  CloseShiftInputSchema,
  OpenShiftInputSchema,
  type CashMovementInput,
  type CloseShiftInput,
  type OpenShiftInput,
} from "@mart-pos/schemas";
import type { PrinterConfig, ReceiptDocument } from "../hardware/index.js";
import type { AuditService } from "./audit-service.js";
import type { AuthService } from "./auth-service.js";

export const PKR_DENOMINATIONS_PAISA = [
  500_000n,
  100_000n,
  50_000n,
  10_000n,
  5_000n,
  2_000n,
  1_000n,
  500n,
  200n,
  100n,
] as const;

export const DEFAULT_VARIANCE_THRESHOLD_PAISA = 10_000n;

export interface ShiftCashMovementRecord {
  readonly id: string;
  readonly shiftId: string;
  readonly kind: "in" | "out" | "drop" | "payout";
  readonly amountPaisa: bigint;
  readonly reason: string;
  readonly approvedBy: string;
  readonly createdAt: string;
}

export interface ShiftReportSummary {
  readonly reportId: string | null;
  readonly reportKind: "X" | "Z";
  readonly zNumber: string | null;
  readonly shiftId: string;
  readonly terminalCode: string;
  readonly businessDate: string;
  readonly cashierId: string;
  readonly cashierName: string;
  readonly approvedBy: string | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly openingFloatPaisa: bigint;
  readonly cashSalesPaisa: bigint;
  readonly cardSalesPaisa: bigint;
  readonly walletSalesPaisa: bigint;
  readonly creditSalesPaisa: bigint;
  readonly otherSalesPaisa: bigint;
  readonly grossSalesPaisa: bigint;
  readonly discountTotalPaisa: bigint;
  readonly taxTotalPaisa: bigint;
  readonly returnsTotalPaisa: bigint;
  readonly netSalesPaisa: bigint;
  readonly cashInPaisa: bigint;
  readonly cashOutPaisa: bigint;
  readonly expectedCashPaisa: bigint;
  readonly countedCashPaisa: bigint | null;
  readonly variancePaisa: bigint | null;
  readonly denominations: Readonly<Record<string, number>>;
  readonly saleCount: number;
  readonly note: string | null;
  readonly reportHash: string | null;
}

export interface BlindCloseShiftInput {
  readonly shiftId: string;
  readonly cashierId: string;
  readonly denominations?: Readonly<Record<string, number>>;
  readonly countedCashPaisa?: bigint;
  readonly varianceThresholdPaisa?: bigint;
  readonly note?: string | null;
  readonly managerApproval?:
    | {
        readonly approverLogin: string;
        readonly approverPin: string;
        readonly reason: string;
      }
    | undefined;
}

export interface BusinessDayClosureRecord {
  readonly id: string;
  readonly businessDate: string;
  readonly closedBy: string;
  readonly zReportCount: number;
  readonly totalSalesPaisa: bigint;
  readonly note: string | null;
  readonly createdAt: string;
}

export function computeDenominationsTotalPaisa(
  denominations: Readonly<Record<string, number>>,
): bigint {
  let sum = 0n;
  for (const [denomPaisaStr, count] of Object.entries(denominations)) {
    if (!/^\d+$/.test(denomPaisaStr)) continue;
    if (!Number.isInteger(count) || count < 0) {
      throw new DomainError(
        "INVALID_DENOMINATION_COUNT",
        "Denomination counts must be whole non-negative integers.",
      );
    }
    sum += BigInt(denomPaisaStr) * BigInt(count);
  }
  return sum;
}

export function buildShiftReportReceiptDocument(
  report: ShiftReportSummary,
  config: PrinterConfig,
  nowIso: string,
): ReceiptDocument {
  const fmt = (p: bigint): string => formatPkr(Money.fromPaisa(p));
  const title =
    report.reportKind === "Z" ? `Z REPORT ${report.zNumber ?? ""}`.trim() : "X REPORT (INTERIM)";
  const rows: { readonly label: string; readonly value: string }[] = [
    { label: "Opening Float", value: fmt(report.openingFloatPaisa) },
    { label: "Cash Sales", value: fmt(report.cashSalesPaisa) },
    { label: "Card Sales", value: fmt(report.cardSalesPaisa) },
    { label: "Wallet Sales", value: fmt(report.walletSalesPaisa) },
    { label: "Credit (Khata)", value: fmt(report.creditSalesPaisa) },
    { label: "Discounts", value: `-${fmt(report.discountTotalPaisa)}` },
    { label: "Sales Tax", value: fmt(report.taxTotalPaisa) },
    { label: "Returns", value: `-${fmt(report.returnsTotalPaisa)}` },
    { label: "Net Sales", value: fmt(report.netSalesPaisa) },
    { label: "Bills Count", value: String(report.saleCount) },
  ];
  const cashRows: { readonly label: string; readonly value: string }[] = [
    { label: "Cash In", value: fmt(report.cashInPaisa) },
    { label: "Cash Out / Drops", value: `-${fmt(report.cashOutPaisa)}` },
    { label: "Expected Cash", value: fmt(report.expectedCashPaisa) },
  ];
  if (report.countedCashPaisa !== null) {
    cashRows.push({ label: "Counted Cash", value: fmt(report.countedCashPaisa) });
  }
  if (report.variancePaisa !== null) {
    cashRows.push({ label: "Variance", value: fmt(report.variancePaisa) });
  }

  return {
    docType: report.reportKind === "Z" ? "z_report" : "x_report",
    docId: report.reportId ?? report.shiftId,
    docNumber: report.zNumber ?? `X-${report.terminalCode}-${report.businessDate}`,
    language: "en",
    isReprint: false,
    shopNameEn: config.shopNameEn,
    shopNameUr: config.shopNameUr,
    addressLine: config.addressLine,
    phone: config.phone,
    ntn: config.ntn,
    strn: config.strn,
    terminalCode: report.terminalCode,
    businessDate: report.businessDate,
    timestampIso: report.closedAt ?? nowIso,
    cashierName: report.cashierName,
    customerName: null,
    lines: [],
    subtotalPaisa: report.grossSalesPaisa,
    discountPaisa: report.discountTotalPaisa,
    taxPaisa: report.taxTotalPaisa,
    roundingPaisa: 0n,
    totalPaisa: report.netSalesPaisa,
    payments: [],
    totalTenderedPaisa: report.countedCashPaisa ?? 0n,
    totalChangePaisa: 0n,
    fbr: { kind: "none" },
    footerEn: report.note ? `Note: ${report.note}` : "Keep for branch cash reconciliation.",
    footerUr: "برانچ کیش ریکنسلی ایشن کے لیے محفوظ رکھیں۔",
    barcodeValue: report.zNumber ?? `X-${report.terminalCode}`,
    customSections: [
      { heading: title, rows },
      { heading: "CASH DRAWER CONTROL", rows: cashRows },
    ],
  };
}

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

  public getActiveShift():
    | (ShiftRecord & {
        readonly cashierId: string;
        readonly cashierName: string;
        readonly openedAt: string;
      })
    | null {
    const row = this.conn.raw
      .prepare(
        `SELECT s.id, s.status, s.business_date, s.opening_float_paisa, s.cashier_id, s.opened_at, u.name AS cashier_name
         FROM shifts s
         JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.terminal_code = ? AND s.status = 'OPEN'
         LIMIT 1`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode) as
      | {
          id: string;
          status: "OPEN";
          business_date: string;
          opening_float_paisa: number | bigint;
          cashier_id: string;
          opened_at: string;
          cashier_name: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      businessDate: row.business_date,
      openingFloatPaisa: toBigIntValue(row.opening_float_paisa),
      expectedCashPaisa: null,
      countedCashPaisa: null,
      variancePaisa: null,
      cashierId: row.cashier_id,
      cashierName: row.cashier_name,
      openedAt: row.opened_at,
    };
  }

  public listCashMovements(shiftId: string): ShiftCashMovementRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, shift_id, kind, amount_paisa, reason, approved_by, created_at
         FROM cash_movements
         WHERE tenant_id = ? AND shift_id = ?
         ORDER BY created_at DESC`,
      )
      .all(this.tenantId, shiftId) as {
      id: string;
      shift_id: string;
      kind: "in" | "out" | "drop" | "payout";
      amount_paisa: number | bigint;
      reason: string;
      approved_by: string;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      shiftId: r.shift_id,
      kind: r.kind,
      amountPaisa: toBigIntValue(r.amount_paisa),
      reason: r.reason,
      approvedBy: r.approved_by,
      createdAt: r.created_at,
    }));
  }

  private computeShiftTotals(shiftId: string): ShiftReportSummary {
    const shift = this.conn.raw
      .prepare(
        `SELECT s.id, s.terminal_code, s.business_date, s.cashier_id, s.approved_by,
                s.opened_at, s.closed_at, s.opening_float_paisa, s.counted_cash_paisa,
                s.expected_cash_paisa, s.variance_paisa, s.note, u.name AS cashier_name
         FROM shifts s
         JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
         WHERE s.tenant_id = ? AND s.id = ?`,
      )
      .get(this.tenantId, shiftId) as
      | {
          id: string;
          terminal_code: string;
          business_date: string;
          cashier_id: string;
          approved_by: string | null;
          opened_at: string;
          closed_at: string | null;
          opening_float_paisa: number | bigint;
          counted_cash_paisa: number | bigint | null;
          expected_cash_paisa: number | bigint | null;
          variance_paisa: number | bigint | null;
          note: string | null;
          cashier_name: string;
        }
      | undefined;

    if (!shift) {
      throw new DomainError("SHIFT_NOT_FOUND", "Shift was not found.");
    }

    const salesAgg = this.conn.raw
      .prepare(
        `SELECT COUNT(*) AS sale_count,
                COALESCE(SUM(subtotal_paisa), 0) AS gross_sales,
                COALESCE(SUM(discount_paisa), 0) AS discount_total,
                COALESCE(SUM(tax_paisa), 0) AS tax_total,
                COALESCE(SUM(total_paisa), 0) AS net_total
         FROM sales
         WHERE tenant_id = ? AND shift_id = ? AND status = 'FINALIZED'`,
      )
      .get(this.tenantId, shiftId) as {
      sale_count: number;
      gross_sales: number | bigint;
      discount_total: number | bigint;
      tax_total: number | bigint;
      net_total: number | bigint;
    };

    const payRows = this.conn.raw
      .prepare(
        `SELECT sp.method, COALESCE(SUM(sp.amount_paisa), 0) AS sum_paisa
         FROM sale_payments sp
         JOIN sales s ON s.tenant_id = sp.tenant_id AND s.id = sp.sale_id
         WHERE s.tenant_id = ? AND s.shift_id = ? AND s.status = 'FINALIZED'
         GROUP BY sp.method`,
      )
      .all(this.tenantId, shiftId) as { method: string; sum_paisa: number | bigint }[];

    const payByMethod = new Map(payRows.map((p) => [p.method, toBigIntValue(p.sum_paisa)]));
    const cashSalesPaisa = payByMethod.get("cash") ?? 0n;
    const cardSalesPaisa = payByMethod.get("card") ?? 0n;
    const walletSalesPaisa = payByMethod.get("wallet") ?? 0n;
    const creditSalesPaisa = payByMethod.get("credit") ?? 0n;
    const otherSalesPaisa = payByMethod.get("other") ?? 0n;

    const returnsRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(total_paisa), 0) AS total_returns,
                COALESCE(SUM(CASE WHEN refund_method = 'cash' THEN total_paisa ELSE 0 END), 0) AS cash_returns
         FROM returns
         WHERE tenant_id = ? AND shift_id = ?`,
      )
      .get(this.tenantId, shiftId) as {
      total_returns: number | bigint;
      cash_returns: number | bigint;
    };

    const cashInRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(amount_paisa), 0) AS total_in
         FROM cash_movements
         WHERE tenant_id = ? AND shift_id = ? AND kind = 'in'`,
      )
      .get(this.tenantId, shiftId) as { total_in: number | bigint };

    const cashOutRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(amount_paisa), 0) AS total_out
         FROM cash_movements
         WHERE tenant_id = ? AND shift_id = ? AND kind IN ('out', 'drop', 'payout')`,
      )
      .get(this.tenantId, shiftId) as { total_out: number | bigint };

    const openingFloatPaisa = toBigIntValue(shift.opening_float_paisa);
    const cashInPaisa = toBigIntValue(cashInRow.total_in);
    const cashOutPaisa = toBigIntValue(cashOutRow.total_out);
    const returnsTotalPaisa = toBigIntValue(returnsRow.total_returns);
    const cashReturnsPaisa = toBigIntValue(returnsRow.cash_returns);
    const expectedCashPaisa =
      openingFloatPaisa + cashSalesPaisa + cashInPaisa - cashOutPaisa - cashReturnsPaisa;

    return {
      reportId: null,
      reportKind: "X",
      zNumber: null,
      shiftId: shift.id,
      terminalCode: shift.terminal_code,
      businessDate: shift.business_date,
      cashierId: shift.cashier_id,
      cashierName: shift.cashier_name,
      approvedBy: shift.approved_by,
      openedAt: shift.opened_at,
      closedAt: shift.closed_at,
      openingFloatPaisa,
      cashSalesPaisa,
      cardSalesPaisa,
      walletSalesPaisa,
      creditSalesPaisa,
      otherSalesPaisa,
      grossSalesPaisa: toBigIntValue(salesAgg.gross_sales),
      discountTotalPaisa: toBigIntValue(salesAgg.discount_total),
      taxTotalPaisa: toBigIntValue(salesAgg.tax_total),
      returnsTotalPaisa,
      netSalesPaisa: toBigIntValue(salesAgg.net_total) - returnsTotalPaisa,
      cashInPaisa,
      cashOutPaisa,
      expectedCashPaisa,
      countedCashPaisa:
        shift.counted_cash_paisa !== null ? toBigIntValue(shift.counted_cash_paisa) : null,
      variancePaisa: shift.variance_paisa !== null ? toBigIntValue(shift.variance_paisa) : null,
      denominations: {},
      saleCount: salesAgg.sale_count,
      note: shift.note,
      reportHash: null,
    };
  }

  public generateXReport(shiftId: string): ShiftReportSummary {
    return this.computeShiftTotals(shiftId);
  }

  public closeShiftWithBlindCount(
    input: BlindCloseShiftInput,
    auth: AuthService,
  ): ShiftReportSummary {
    const countedCashPaisa =
      input.denominations && Object.keys(input.denominations).length > 0
        ? computeDenominationsTotalPaisa(input.denominations)
        : (input.countedCashPaisa ?? 0n);
    const threshold = input.varianceThresholdPaisa ?? DEFAULT_VARIANCE_THRESHOLD_PAISA;

    const summary = this.computeShiftTotals(input.shiftId);
    const variancePaisa = countedCashPaisa - summary.expectedCashPaisa;
    const absVariance = variancePaisa < 0n ? -variancePaisa : variancePaisa;

    let approverId = input.cashierId;
    let finalNote = input.note?.trim() || null;

    if (absVariance > threshold) {
      const cashierCanSelfApprove = auth.hasPermission(input.cashierId, "approve_shift_variance");
      if (input.managerApproval) {
        const approved = auth.verifyManagerApproval({
          requesterUserId: input.cashierId,
          approverLogin: input.managerApproval.approverLogin,
          approverPin: input.managerApproval.approverPin,
          requiredPermission: "approve_shift_variance",
          action: "SHIFT_VARIANCE_APPROVAL",
          entity: "shift",
          entityId: input.shiftId,
          reason: input.managerApproval.reason,
        });
        approverId = approved.approverId;
        finalNote = input.managerApproval.reason.trim();
      } else if (cashierCanSelfApprove && finalNote) {
        approverId = input.cashierId;
      } else {
        throw new DomainError(
          "VARIANCE_APPROVAL_REQUIRED",
          `Cash variance (${formatPkr(Money.fromPaisa(variancePaisa))}) exceeds threshold. Enter manager PIN and note to approve.`,
        );
      }
    }

    const now = this.clock.nowUtcIso();
    const reportId = generateUuidV7(this.clock);

    return this.conn.runInTransaction(() => {
      const closed = this.closeShift({
        shiftId: input.shiftId,
        countedCashPaisa,
        approvedBy: approverId,
        ...(finalNote ? { note: finalNote } : {}),
      });

      const yearMonth = `${summary.businessDate.slice(2, 4)}${summary.businessDate.slice(5, 7)}`;
      this.conn.raw
        .prepare(
          `INSERT INTO document_sequences (tenant_id, terminal_code, series, year_month, last_number)
           VALUES (?, ?, 'ZREPORT', ?, 1)
           ON CONFLICT (tenant_id, terminal_code, series, year_month)
           DO UPDATE SET last_number = last_number + 1`,
        )
        .run(this.tenantId, this.terminalCode, yearMonth);

      const seqRow = this.conn.raw
        .prepare(
          `SELECT last_number FROM document_sequences
           WHERE tenant_id = ? AND terminal_code = ? AND series = 'ZREPORT' AND year_month = ?`,
        )
        .get(this.tenantId, this.terminalCode, yearMonth) as { last_number: number };
      const zNumber = `Z-${this.terminalCode}-${yearMonth}-${String(seqRow.last_number).padStart(5, "0")}`;

      const denominations = input.denominations ?? {};
      const reportHash = computeDocumentHash("ZREPORT", {
        reportId,
        zNumber,
        shiftId: input.shiftId,
        businessDate: summary.businessDate,
        openingFloatPaisa: summary.openingFloatPaisa.toString(10),
        cashSalesPaisa: summary.cashSalesPaisa.toString(10),
        cardSalesPaisa: summary.cardSalesPaisa.toString(10),
        walletSalesPaisa: summary.walletSalesPaisa.toString(10),
        creditSalesPaisa: summary.creditSalesPaisa.toString(10),
        netSalesPaisa: summary.netSalesPaisa.toString(10),
        expectedCashPaisa: closed.expectedCashPaisa?.toString(10) ?? "0",
        countedCashPaisa: countedCashPaisa.toString(10),
        variancePaisa: variancePaisa.toString(10),
      });

      this.conn.raw
        .prepare(
          `INSERT INTO shift_z_reports (
            id, tenant_id, branch_id, terminal_code, shift_id, z_number, business_date,
            cashier_id, approved_by, opening_float_paisa, cash_sales_paisa, card_sales_paisa,
            wallet_sales_paisa, credit_sales_paisa, other_sales_paisa, gross_sales_paisa,
            discount_total_paisa, tax_total_paisa, returns_total_paisa, net_sales_paisa,
            cash_in_paisa, cash_out_paisa, expected_cash_paisa, counted_cash_paisa,
            variance_paisa, denominations_json, sale_count, note, report_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          reportId,
          this.tenantId,
          this.branchId,
          this.terminalCode,
          input.shiftId,
          zNumber,
          summary.businessDate,
          summary.cashierId,
          approverId,
          summary.openingFloatPaisa,
          summary.cashSalesPaisa,
          summary.cardSalesPaisa,
          summary.walletSalesPaisa,
          summary.creditSalesPaisa,
          summary.otherSalesPaisa,
          summary.grossSalesPaisa,
          summary.discountTotalPaisa,
          summary.taxTotalPaisa,
          summary.returnsTotalPaisa,
          summary.netSalesPaisa,
          summary.cashInPaisa,
          summary.cashOutPaisa,
          closed.expectedCashPaisa ?? summary.expectedCashPaisa,
          countedCashPaisa,
          variancePaisa,
          JSON.stringify(denominations),
          summary.saleCount,
          finalNote,
          reportHash,
          now,
        );

      return {
        ...summary,
        reportId,
        reportKind: "Z",
        zNumber,
        approvedBy: approverId,
        closedAt: now,
        expectedCashPaisa: closed.expectedCashPaisa ?? summary.expectedCashPaisa,
        countedCashPaisa,
        variancePaisa,
        denominations,
        note: finalNote,
        reportHash,
      };
    });
  }

  public listZReports(limit = 30): ShiftReportSummary[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT z.*, u.name AS cashier_name, s.opened_at, s.closed_at
         FROM shift_z_reports z
         JOIN users u ON u.tenant_id = z.tenant_id AND u.id = z.cashier_id
         JOIN shifts s ON s.tenant_id = z.tenant_id AND s.id = z.shift_id
         WHERE z.tenant_id = ? AND z.branch_id = ?
         ORDER BY z.created_at DESC
         LIMIT ?`,
      )
      .all(this.tenantId, this.branchId, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      reportId: String(r["id"]),
      reportKind: "Z",
      zNumber: String(r["z_number"]),
      shiftId: String(r["shift_id"]),
      terminalCode: String(r["terminal_code"]),
      businessDate: String(r["business_date"]),
      cashierId: String(r["cashier_id"]),
      cashierName: String(r["cashier_name"]),
      approvedBy: String(r["approved_by"]),
      openedAt: String(r["opened_at"]),
      closedAt: r["closed_at"] ? String(r["closed_at"]) : null,
      openingFloatPaisa: toBigIntValue(r["opening_float_paisa"]),
      cashSalesPaisa: toBigIntValue(r["cash_sales_paisa"]),
      cardSalesPaisa: toBigIntValue(r["card_sales_paisa"]),
      walletSalesPaisa: toBigIntValue(r["wallet_sales_paisa"]),
      creditSalesPaisa: toBigIntValue(r["credit_sales_paisa"]),
      otherSalesPaisa: toBigIntValue(r["other_sales_paisa"]),
      grossSalesPaisa: toBigIntValue(r["gross_sales_paisa"]),
      discountTotalPaisa: toBigIntValue(r["discount_total_paisa"]),
      taxTotalPaisa: toBigIntValue(r["tax_total_paisa"]),
      returnsTotalPaisa: toBigIntValue(r["returns_total_paisa"]),
      netSalesPaisa: toBigIntValue(r["net_sales_paisa"]),
      cashInPaisa: toBigIntValue(r["cash_in_paisa"]),
      cashOutPaisa: toBigIntValue(r["cash_out_paisa"]),
      expectedCashPaisa: toBigIntValue(r["expected_cash_paisa"]),
      countedCashPaisa: toBigIntValue(r["counted_cash_paisa"]),
      variancePaisa: toBigIntValue(r["variance_paisa"]),
      denominations: JSON.parse(String(r["denominations_json"] ?? "{}")) as Record<string, number>,
      saleCount: Number(r["sale_count"] ?? 0),
      note: r["note"] ? String(r["note"]) : null,
      reportHash: String(r["report_hash"]),
    }));
  }

  public isBusinessDayClosed(businessDate: string): boolean {
    const row = this.conn.raw
      .prepare(
        `SELECT 1 AS ok FROM business_day_closures
         WHERE tenant_id = ? AND branch_id = ? AND business_date = ?
         LIMIT 1`,
      )
      .get(this.tenantId, this.branchId, businessDate) as { ok: number } | undefined;
    return row?.ok === 1;
  }

  public closeBusinessDay(input: {
    readonly actorId: string;
    readonly businessDate: string;
    readonly note?: string | null;
  }): BusinessDayClosureRecord {
    const openShifts = this.conn.raw
      .prepare(
        `SELECT COUNT(*) AS c FROM shifts
         WHERE tenant_id = ? AND branch_id = ? AND business_date = ? AND status IN ('OPEN', 'CLOSING')`,
      )
      .get(this.tenantId, this.branchId, input.businessDate) as { c: number };

    if (openShifts.c > 0) {
      throw new DomainError(
        "OPEN_SHIFT_EXISTS",
        "Close all open counter shifts for this business date before closing the branch day.",
      );
    }

    const zAgg = this.conn.raw
      .prepare(
        `SELECT COUNT(*) AS z_count, COALESCE(SUM(net_sales_paisa), 0) AS total_sales
         FROM shift_z_reports
         WHERE tenant_id = ? AND branch_id = ? AND business_date = ?`,
      )
      .get(this.tenantId, this.branchId, input.businessDate) as {
      z_count: number;
      total_sales: number | bigint;
    };

    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const totalSalesPaisa = toBigIntValue(zAgg.total_sales);

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO business_day_closures (
            id, tenant_id, branch_id, business_date, closed_by, z_report_count,
            total_sales_paisa, note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          input.businessDate,
          input.actorId,
          zAgg.z_count,
          totalSalesPaisa,
          input.note?.trim() || null,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "BUSINESS_DAY_CLOSED",
        entity: "business_day",
        entityId: input.businessDate,
        after: { zReportCount: zAgg.z_count, totalSalesPaisa },
        reason: input.note?.trim() || null,
      });
    });

    return {
      id,
      businessDate: input.businessDate,
      closedBy: input.actorId,
      zReportCount: zAgg.z_count,
      totalSalesPaisa,
      note: input.note?.trim() || null,
      createdAt: now,
    };
  }

  public listBusinessDayClosures(limit = 30): BusinessDayClosureRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, business_date, closed_by, z_report_count, total_sales_paisa, note, created_at
         FROM business_day_closures
         WHERE tenant_id = ? AND branch_id = ?
         ORDER BY business_date DESC
         LIMIT ?`,
      )
      .all(this.tenantId, this.branchId, limit) as {
      id: string;
      business_date: string;
      closed_by: string;
      z_report_count: number;
      total_sales_paisa: number | bigint;
      note: string | null;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      businessDate: r.business_date,
      closedBy: r.closed_by,
      zReportCount: r.z_report_count,
      totalSalesPaisa: toBigIntValue(r.total_sales_paisa),
      note: r.note,
      createdAt: r.created_at,
    }));
  }
}
