/**
 * Expenses, Recurring Templates, Day Book & Simple Profit Service (Blueprint M9).
 *
 * Invariants:
 * - All monetary figures are exact integer bigint paisa.
 * - Simple Profit = Net Sales - COGS (from frozen sale_lines.cost_paisa) - Expenses.
 * - Accountant export generates UTF-8 CSV or OOXML .xlsx with zero external libraries.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import {
  computeLineValue,
  DomainError,
  formatPkr,
  Money,
  Quantity,
  type Clock,
} from "@mart-pos/domain";
import { exportTabularCsv, exportTabularXlsx, type ExportRow } from "../exports/tabular-export.js";
import type { AuditService } from "./audit-service.js";

export interface ExpenseRecord {
  readonly id: string;
  readonly category: string;
  readonly amountPaisa: bigint;
  readonly method: string;
  readonly note: string | null;
  readonly businessDate: string;
  readonly shiftId: string | null;
  readonly createdAt: string;
}

export interface RecurringExpenseRecord {
  readonly id: string;
  readonly category: string;
  readonly amountPaisa: bigint;
  readonly method: string;
  readonly cadence: "daily" | "weekly" | "monthly";
  readonly note: string | null;
  readonly active: boolean;
  readonly lastPostedDate: string | null;
}

export interface DayBookEntry {
  readonly date: string;
  readonly kind: string;
  readonly reference: string;
  readonly cashInPaisa: bigint;
  readonly cashOutPaisa: bigint;
}

export interface DayBookAndProfitSummary {
  readonly fromDate: string;
  readonly toDate: string;
  readonly entries: readonly DayBookEntry[];
  readonly cashInPaisa: bigint;
  readonly cashOutPaisa: bigint;
  readonly netCashFlowPaisa: bigint;
  readonly netSalesPaisa: bigint;
  readonly cogsPaisa: bigint;
  readonly grossProfitPaisa: bigint;
  readonly expensesPaisa: bigint;
  readonly netProfitPaisa: bigint;
}

export class ExpenseService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public recordExpense(input: {
    readonly category: string;
    readonly amountPaisa: bigint;
    readonly method: string;
    readonly note?: string | null;
    readonly shiftId?: string | null;
    readonly businessDate?: string | null;
    readonly actorId: string;
  }): ExpenseRecord {
    const category = input.category.trim();
    if (!category) {
      throw new DomainError("INVALID_EXPENSE", "Expense category is required.");
    }
    if (input.amountPaisa <= 0n) {
      throw new DomainError("INVALID_EXPENSE", "Expense amount must be greater than zero.");
    }

    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = input.businessDate?.trim() || this.clock.todayBusinessDate();
    const method = input.method.trim().toLowerCase() || "cash";
    const note = input.note?.trim() || null;

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO expenses (
            id, tenant_id, branch_id, shift_id, category, amount_paisa, method, note, business_date, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          input.shiftId ?? null,
          category,
          input.amountPaisa,
          method,
          note,
          businessDate,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "EXPENSE_RECORDED",
        entity: "expense",
        entityId: id,
        after: { category, amountPaisa: input.amountPaisa, method, businessDate },
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'expense', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          id,
          JSON.stringify({
            id,
            category,
            amountPaisa: input.amountPaisa.toString(10),
            method,
            businessDate,
          }),
          now,
        );
    });

    return {
      id,
      category,
      amountPaisa: input.amountPaisa,
      method,
      note,
      businessDate,
      shiftId: input.shiftId ?? null,
      createdAt: now,
    };
  }

  public listExpenses(fromDate: string, toDate: string): ExpenseRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, category, amount_paisa, method, note, business_date, shift_id, created_at
         FROM expenses
         WHERE tenant_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?
         ORDER BY created_at DESC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      id: string;
      category: string;
      amount_paisa: number | bigint;
      method: string;
      note: string | null;
      business_date: string;
      shift_id: string | null;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      amountPaisa: toBigIntValue(r.amount_paisa),
      method: r.method,
      note: r.note,
      businessDate: r.business_date,
      shiftId: r.shift_id,
      createdAt: r.created_at,
    }));
  }

  public createRecurringExpense(input: {
    readonly category: string;
    readonly amountPaisa: bigint;
    readonly method: string;
    readonly cadence: "daily" | "weekly" | "monthly";
    readonly note?: string | null;
    readonly actorId: string;
  }): RecurringExpenseRecord {
    const category = input.category.trim();
    if (!category || input.amountPaisa <= 0n) {
      throw new DomainError("INVALID_EXPENSE", "Category and positive amount are required.");
    }
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const method = input.method.trim().toLowerCase() || "cash";
    const note = input.note?.trim() || null;

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO recurring_expenses (
            id, tenant_id, branch_id, category, amount_paisa, method, cadence, note, active, last_posted_date, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          category,
          input.amountPaisa,
          method,
          input.cadence,
          note,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "RECURRING_EXPENSE_CREATED",
        entity: "recurring_expense",
        entityId: id,
        after: { category, amountPaisa: input.amountPaisa, cadence: input.cadence },
      });
    });

    return {
      id,
      category,
      amountPaisa: input.amountPaisa,
      method,
      cadence: input.cadence,
      note,
      active: true,
      lastPostedDate: null,
    };
  }

  public listRecurringExpenses(): RecurringExpenseRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, category, amount_paisa, method, cadence, note, active, last_posted_date
         FROM recurring_expenses
         WHERE tenant_id = ? AND branch_id = ? AND active = 1
         ORDER BY category ASC`,
      )
      .all(this.tenantId, this.branchId) as {
      id: string;
      category: string;
      amount_paisa: number | bigint;
      method: string;
      cadence: "daily" | "weekly" | "monthly";
      note: string | null;
      active: number;
      last_posted_date: string | null;
    }[];

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      amountPaisa: toBigIntValue(r.amount_paisa),
      method: r.method,
      cadence: r.cadence,
      note: r.note,
      active: r.active === 1,
      lastPostedDate: r.last_posted_date,
    }));
  }

  public postRecurringExpense(recurringId: string, actorId: string): ExpenseRecord {
    const rec = this.listRecurringExpenses().find((r) => r.id === recurringId);
    if (!rec) {
      throw new DomainError("EXPENSE_NOT_FOUND", "Recurring expense template was not found.");
    }
    const today = this.clock.todayBusinessDate();
    const posted = this.recordExpense({
      category: rec.category,
      amountPaisa: rec.amountPaisa,
      method: rec.method,
      note: rec.note ? `${rec.note} (Recurring ${rec.cadence})` : `Recurring ${rec.cadence}`,
      businessDate: today,
      actorId,
    });
    this.conn.raw
      .prepare("UPDATE recurring_expenses SET last_posted_date = ? WHERE tenant_id = ? AND id = ?")
      .run(today, this.tenantId, recurringId);
    return posted;
  }

  public getDayBookAndProfit(fromDate: string, toDate: string): DayBookAndProfitSummary {
    const entries: DayBookEntry[] = [];

    const salePays = this.conn.raw
      .prepare(
        `SELECT s.business_date, s.number, sp.method, sp.amount_paisa
         FROM sale_payments sp
         JOIN sales s ON s.tenant_id = sp.tenant_id AND s.id = sp.sale_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND sp.method <> 'credit' AND s.business_date BETWEEN ? AND ?
         ORDER BY s.created_at ASC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      business_date: string;
      number: string;
      method: string;
      amount_paisa: number | bigint;
    }[];
    for (const sp of salePays) {
      entries.push({
        date: sp.business_date,
        kind: `Sale (${sp.method.toUpperCase()})`,
        reference: sp.number,
        cashInPaisa: toBigIntValue(sp.amount_paisa),
        cashOutPaisa: 0n,
      });
    }

    const custPays = this.conn.raw
      .prepare(
        `SELECT cl.entry_date, c.name, cl.credit_paisa
         FROM customer_ledger cl
         JOIN customers c ON c.tenant_id = cl.tenant_id AND c.id = cl.customer_id
         WHERE cl.tenant_id = ? AND cl.branch_id = ? AND cl.credit_paisa > 0
           AND cl.entry_date BETWEEN ? AND ?`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      entry_date: string;
      name: string;
      credit_paisa: number | bigint;
    }[];
    for (const cp of custPays) {
      entries.push({
        date: cp.entry_date,
        kind: "Customer Khata Payment",
        reference: cp.name,
        cashInPaisa: toBigIntValue(cp.credit_paisa),
        cashOutPaisa: 0n,
      });
    }

    const supPays = this.conn.raw
      .prepare(
        `SELECT sl.entry_date, s.name, sl.debit_paisa
         FROM supplier_ledger sl
         JOIN suppliers s ON s.tenant_id = sl.tenant_id AND s.id = sl.supplier_id
         WHERE sl.tenant_id = ? AND sl.branch_id = ? AND sl.kind = 'payment'
           AND sl.entry_date BETWEEN ? AND ?`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      entry_date: string;
      name: string;
      debit_paisa: number | bigint;
    }[];
    for (const sp of supPays) {
      entries.push({
        date: sp.entry_date,
        kind: "Supplier Payment",
        reference: sp.name,
        cashInPaisa: 0n,
        cashOutPaisa: toBigIntValue(sp.debit_paisa),
      });
    }

    const expenses = this.listExpenses(fromDate, toDate);
    let expensesPaisa = 0n;
    for (const e of expenses) {
      expensesPaisa += e.amountPaisa;
      entries.push({
        date: e.businessDate,
        kind: `Expense (${e.method.toUpperCase()})`,
        reference: e.note ? `${e.category} - ${e.note}` : e.category,
        cashInPaisa: 0n,
        cashOutPaisa: e.amountPaisa,
      });
    }

    let cashInPaisa = 0n;
    let cashOutPaisa = 0n;
    for (const e of entries) {
      cashInPaisa += e.cashInPaisa;
      cashOutPaisa += e.cashOutPaisa;
    }

    // Net sales (finalized sales minus refunds)
    const salesRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(total_paisa), 0) AS total_p
         FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND status = 'FINALIZED'
           AND business_date BETWEEN ? AND ?`,
      )
      .get(this.tenantId, this.branchId, fromDate, toDate) as { total_p: number | bigint };
    const returnsRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(total_paisa), 0) AS ref_p
         FROM returns
         WHERE tenant_id = ? AND branch_id = ?
           AND substr(created_at, 1, 10) BETWEEN ? AND ?`,
      )
      .get(this.tenantId, this.branchId, fromDate, toDate) as { ref_p: number | bigint };
    const netSalesPaisa = toBigIntValue(salesRow.total_p) - toBigIntValue(returnsRow.ref_p);

    // Exact integer COGS from frozen sale_lines.cost_paisa * base_qty_milli
    const cogsLines = this.conn.raw
      .prepare(
        `SELECT sl.base_qty_milli, sl.cost_paisa
         FROM sale_lines sl
         JOIN sales s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      base_qty_milli: number | bigint;
      cost_paisa: number | bigint;
    }[];
    let cogsPaisa = 0n;
    for (const l of cogsLines) {
      cogsPaisa += computeLineValue(
        Money.fromPaisa(toBigIntValue(l.cost_paisa)),
        Quantity.fromMilli(toBigIntValue(l.base_qty_milli)),
      ).paisa;
    }

    const grossProfitPaisa = netSalesPaisa - cogsPaisa;
    const netProfitPaisa = grossProfitPaisa - expensesPaisa;

    return {
      fromDate,
      toDate,
      entries,
      cashInPaisa,
      cashOutPaisa,
      netCashFlowPaisa: cashInPaisa - cashOutPaisa,
      netSalesPaisa,
      cogsPaisa,
      grossProfitPaisa,
      expensesPaisa,
      netProfitPaisa,
    };
  }

  public exportAccountantWorkbook(
    fromDate: string,
    toDate: string,
    format: "csv" | "xlsx",
  ): { readonly filename: string; readonly mimeType: string; readonly dataBase64: string } {
    const summary = this.getDayBookAndProfit(fromDate, toDate);
    const cols = [
      { key: "date", label: "Date" },
      { key: "kind", label: "Type" },
      { key: "reference", label: "Reference" },
      { key: "cashIn", label: "Cash In", numeric: true },
      { key: "cashOut", label: "Cash Out", numeric: true },
    ];
    const rows: ExportRow[] = [
      ...summary.entries.map((e) => ({
        date: e.date,
        kind: e.kind,
        reference: e.reference,
        cashIn: formatPkr(Money.fromPaisa(e.cashInPaisa)),
        cashOut: formatPkr(Money.fromPaisa(e.cashOutPaisa)),
      })),
      {
        date: `${fromDate}..${toDate}`,
        kind: "SUMMARY",
        reference: `Net Sales ${formatPkr(Money.fromPaisa(summary.netSalesPaisa))} | COGS ${formatPkr(Money.fromPaisa(summary.cogsPaisa))} | Expenses ${formatPkr(Money.fromPaisa(summary.expensesPaisa))} | Net Profit ${formatPkr(Money.fromPaisa(summary.netProfitPaisa))}`,
        cashIn: formatPkr(Money.fromPaisa(summary.cashInPaisa)),
        cashOut: formatPkr(Money.fromPaisa(summary.cashOutPaisa)),
      },
    ];

    if (format === "csv") {
      const csv = exportTabularCsv(cols, rows);
      return {
        filename: `daybook-profit-${fromDate}-to-${toDate}.csv`,
        mimeType: "text/csv;charset=utf-8",
        dataBase64: Buffer.from(csv, "utf8").toString("base64"),
      };
    }

    const buf = exportTabularXlsx("Day Book & Profit", cols, rows);
    return {
      filename: `daybook-profit-${fromDate}-to-${toDate}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      dataBase64: buf.toString("base64"),
    };
  }
}
