/**
 * Core Local Reports Engine (Blueprint M10 & 8.2 Scenario 22).
 *
 * Invariants:
 * - Every report reads strictly from finalized local SQLite documents & immutable ledgers.
 * - All monetary sums are computed as exact bigint paisa and reconcile to the exact paisa
 *   against direct document queries (Sales, Payment Methods, Tax, Cash Book, Simple P&L, Stock).
 * - Exports cleanly to CSV, OOXML (.xlsx), and PDF 1.4.
 */
import { toBigIntValue, verifyHashChain, type LocalDatabaseConnection } from "@mart-pos/db";
import {
  computeLineValue,
  DomainError,
  formatPkr,
  formatQuantity,
  Money,
  Quantity,
  type Clock,
} from "@mart-pos/domain";
import {
  exportTabularCsv,
  exportTabularPdf,
  exportTabularXlsx,
  type ExportColumn,
  type ExportRow,
} from "../exports/tabular-export.js";
import type { SalesService } from "./sales-service.js";

export type ReportId =
  | "sales_daily"
  | "sales_by_item"
  | "sales_by_category"
  | "sales_by_cashier"
  | "sales_by_payment_method"
  | "sales_tax_summary"
  | "inventory_valuation"
  | "inventory_low_stock"
  | "inventory_expiry"
  | "inventory_movements"
  | "finance_day_book"
  | "finance_simple_pnl"
  | "finance_receivables_aging"
  | "finance_payables_aging"
  | "compliance_gaps_and_hash"
  | "control_overrides_and_audit"
  | "control_backup_status";

export type ReportGroup = "sales" | "inventory" | "finance" | "compliance" | "control";

export interface ReportCatalogEntry {
  readonly id: ReportId;
  readonly group: ReportGroup;
  readonly title: string;
  readonly requiredPermission: string;
}

export const REPORT_CATALOG: readonly ReportCatalogEntry[] = [
  {
    id: "sales_daily",
    group: "sales",
    title: "Daily Sales Summary",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "sales_by_item",
    group: "sales",
    title: "Sales by Item",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "sales_by_category",
    group: "sales",
    title: "Sales by Category",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "sales_by_cashier",
    group: "sales",
    title: "Sales by Cashier",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "sales_by_payment_method",
    group: "sales",
    title: "Sales by Payment Method",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "sales_tax_summary",
    group: "sales",
    title: "Sales Tax Summary by Code",
    requiredPermission: "view_sales_reports",
  },
  {
    id: "inventory_valuation",
    group: "inventory",
    title: "Stock on Hand & Valuation",
    requiredPermission: "view_inventory_reports",
  },
  {
    id: "inventory_low_stock",
    group: "inventory",
    title: "Low Stock & Reorder List",
    requiredPermission: "view_inventory_reports",
  },
  {
    id: "inventory_expiry",
    group: "inventory",
    title: "Expiry Alert (30/60/90 Days)",
    requiredPermission: "view_inventory_reports",
  },
  {
    id: "inventory_movements",
    group: "inventory",
    title: "Stock Movement History",
    requiredPermission: "view_inventory_reports",
  },
  {
    id: "finance_day_book",
    group: "finance",
    title: "Cash & Day Book",
    requiredPermission: "view_finance_reports",
  },
  {
    id: "finance_simple_pnl",
    group: "finance",
    title: "Simple Profit & Loss",
    requiredPermission: "view_finance_reports",
  },
  {
    id: "finance_receivables_aging",
    group: "finance",
    title: "Customer Receivables (Khata)",
    requiredPermission: "view_finance_reports",
  },
  {
    id: "finance_payables_aging",
    group: "finance",
    title: "Supplier Payables Aging",
    requiredPermission: "view_finance_reports",
  },
  {
    id: "compliance_gaps_and_hash",
    group: "compliance",
    title: "Document Sequence Gaps & Hash Chain",
    requiredPermission: "view_compliance_reports",
  },
  {
    id: "control_overrides_and_audit",
    group: "control",
    title: "Overrides, Voids & Audit Trail",
    requiredPermission: "view_control_reports",
  },
  {
    id: "control_backup_status",
    group: "control",
    title: "Backup & Restore Drill Status",
    requiredPermission: "view_control_reports",
  },
];

export interface ReportQueryInput {
  readonly reportId: ReportId;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly cashierId?: string | null;
}

export interface ReportResult {
  readonly reportId: ReportId;
  readonly title: string;
  readonly fromDate: string;
  readonly toDate: string;
  readonly columns: readonly ExportColumn[];
  readonly rows: readonly ExportRow[];
  readonly totalsRow: ExportRow | null;
  readonly primaryTotalPaisa: bigint;
  readonly secondaryTotalPaisa: bigint;
}

function fmtMoney(paisa: bigint): string {
  return formatPkr(Money.fromPaisa(paisa));
}

function fmtQty(milli: bigint): string {
  return formatQuantity(Quantity.fromMilli(milli));
}

export class ReportsService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly sales: SalesService,
    private readonly tenantId: string,
    private readonly branchId: string,
  ) {}

  public getRequiredPermission(reportId: ReportId): string {
    const entry = REPORT_CATALOG.find((r) => r.id === reportId);
    return entry?.requiredPermission ?? "view_sales_reports";
  }

  public runReport(query: ReportQueryInput): ReportResult {
    const today = this.clock.todayBusinessDate();
    const fromDate = query.fromDate?.trim() || today;
    const toDate = query.toDate?.trim() || today;
    const cashierFilter = query.cashierId?.trim() || null;

    switch (query.reportId) {
      case "sales_daily":
        return this.salesDaily(fromDate, toDate, cashierFilter);
      case "sales_by_item":
        return this.salesByItem(fromDate, toDate, cashierFilter);
      case "sales_by_category":
        return this.salesByCategory(fromDate, toDate, cashierFilter);
      case "sales_by_cashier":
        return this.salesByCashier(fromDate, toDate);
      case "sales_by_payment_method":
        return this.salesByPaymentMethod(fromDate, toDate, cashierFilter);
      case "sales_tax_summary":
        return this.salesTaxSummary(fromDate, toDate, cashierFilter);
      case "inventory_valuation":
        return this.inventoryValuation(fromDate, toDate);
      case "inventory_low_stock":
        return this.inventoryLowStock(fromDate, toDate);
      case "inventory_expiry":
        return this.inventoryExpiry(fromDate, toDate);
      case "inventory_movements":
        return this.inventoryMovements(fromDate, toDate);
      case "finance_day_book":
        return this.financeDayBook(fromDate, toDate);
      case "finance_simple_pnl":
        return this.financeSimplePnl(fromDate, toDate);
      case "finance_receivables_aging":
        return this.financeReceivables(fromDate, toDate);
      case "finance_payables_aging":
        return this.financePayables(fromDate, toDate);
      case "compliance_gaps_and_hash":
        return this.complianceGapsAndHash(fromDate, toDate);
      case "control_overrides_and_audit":
        return this.controlOverridesAndAudit(fromDate, toDate);
      case "control_backup_status":
        return this.controlBackupStatus(fromDate, toDate);
      default:
        throw new DomainError("UNKNOWN_REPORT", `Unknown report id: ${String(query.reportId)}`);
    }
  }

  public exportReport(
    query: ReportQueryInput,
    format: "csv" | "xlsx" | "pdf",
  ): {
    readonly filename: string;
    readonly mimeType: string;
    readonly contentBase64: string;
    readonly buffer: Buffer;
  } {
    const report = this.runReport(query);
    const baseName = `${report.reportId}-${report.fromDate}-to-${report.toDate}`;
    if (format === "csv") {
      const csv = exportTabularCsv(report.columns, report.rows, report.totalsRow);
      const buffer = Buffer.from(csv, "utf8");
      return {
        filename: `${baseName}.csv`,
        mimeType: "text/csv; charset=utf-8",
        contentBase64: buffer.toString("base64"),
        buffer,
      };
    }
    if (format === "xlsx") {
      const buffer = exportTabularXlsx(report.title, report.columns, report.rows, report.totalsRow);
      return {
        filename: `${baseName}.xlsx`,
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        contentBase64: buffer.toString("base64"),
        buffer,
      };
    }
    const buffer = exportTabularPdf(
      report.title,
      `Period: ${report.fromDate} to ${report.toDate} | Branch: ${this.branchId}`,
      report.columns,
      report.rows,
      report.totalsRow,
    );
    return {
      filename: `${baseName}.pdf`,
      mimeType: "application/pdf",
      contentBase64: buffer.toString("base64"),
      buffer,
    };
  }

  private salesDaily(fromDate: string, toDate: string, cashierId: string | null): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT business_date,
                COUNT(*) AS bill_count,
                COALESCE(SUM(subtotal_paisa), 0) AS subtotal_p,
                COALESCE(SUM(discount_paisa), 0) AS discount_p,
                COALESCE(SUM(tax_paisa), 0) AS tax_p,
                COALESCE(SUM(rounding_paisa), 0) AS rounding_p,
                COALESCE(SUM(total_paisa), 0) AS total_p
         FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND status = 'FINALIZED'
           AND business_date BETWEEN ? AND ?
           AND (? IS NULL OR cashier_id = ?)
         GROUP BY business_date
         ORDER BY business_date ASC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate, cashierId, cashierId) as {
      business_date: string;
      bill_count: number;
      subtotal_p: number | bigint;
      discount_p: number | bigint;
      tax_p: number | bigint;
      rounding_p: number | bigint;
      total_p: number | bigint;
    }[];

    let billSum = 0;
    let subSum = 0n;
    let discSum = 0n;
    let taxSum = 0n;
    let totalSum = 0n;

    const rows: ExportRow[] = rowsRaw.map((r) => {
      const sub = toBigIntValue(r.subtotal_p);
      const disc = toBigIntValue(r.discount_p);
      const tax = toBigIntValue(r.tax_p);
      const tot = toBigIntValue(r.total_p);
      billSum += r.bill_count;
      subSum += sub;
      discSum += disc;
      taxSum += tax;
      totalSum += tot;
      return {
        date: r.business_date,
        bills: String(r.bill_count),
        subtotal: fmtMoney(sub),
        discount: fmtMoney(disc),
        tax: fmtMoney(tax),
        total: fmtMoney(tot),
      };
    });

    return {
      reportId: "sales_daily",
      title: "Daily Sales Summary",
      fromDate,
      toDate,
      columns: [
        { key: "date", label: "Business Date" },
        { key: "bills", label: "Bills", numeric: true },
        { key: "subtotal", label: "Subtotal", numeric: true },
        { key: "discount", label: "Discount", numeric: true },
        { key: "tax", label: "Tax", numeric: true },
        { key: "total", label: "Net Total", numeric: true },
      ],
      rows,
      totalsRow: {
        date: "TOTAL",
        bills: String(billSum),
        subtotal: fmtMoney(subSum),
        discount: fmtMoney(discSum),
        tax: fmtMoney(taxSum),
        total: fmtMoney(totalSum),
      },
      primaryTotalPaisa: totalSum,
      secondaryTotalPaisa: taxSum,
    };
  }

  private salesByItem(fromDate: string, toDate: string, cashierId: string | null): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT i.code, i.name_en,
                COALESCE(SUM(sl.base_qty_milli), 0) AS qty_m,
                COALESCE(SUM(sl.discount_paisa), 0) AS disc_p,
                COALESCE(SUM(sl.tax_paisa), 0) AS tax_p,
                COALESCE(SUM(sl.line_total_paisa), 0) AS tot_p
         FROM sale_lines sl
         JOIN sales s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
         JOIN items i ON i.tenant_id = sl.tenant_id AND i.id = sl.item_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?
           AND (? IS NULL OR s.cashier_id = ?)
         GROUP BY i.id, i.code, i.name_en
         ORDER BY tot_p DESC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate, cashierId, cashierId) as {
      code: string;
      name_en: string;
      qty_m: number | bigint;
      disc_p: number | bigint;
      tax_p: number | bigint;
      tot_p: number | bigint;
    }[];

    let qtySum = 0n;
    let discSum = 0n;
    let taxSum = 0n;
    let totalSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const q = toBigIntValue(r.qty_m);
      const d = toBigIntValue(r.disc_p);
      const tx = toBigIntValue(r.tax_p);
      const t = toBigIntValue(r.tot_p);
      qtySum += q;
      discSum += d;
      taxSum += tx;
      totalSum += t;
      return {
        code: r.code,
        item: r.name_en,
        qty: fmtQty(q),
        discount: fmtMoney(d),
        tax: fmtMoney(tx),
        total: fmtMoney(t),
      };
    });

    return {
      reportId: "sales_by_item",
      title: "Sales by Item",
      fromDate,
      toDate,
      columns: [
        { key: "code", label: "SKU" },
        { key: "item", label: "Item" },
        { key: "qty", label: "Base Qty", numeric: true },
        { key: "discount", label: "Discount", numeric: true },
        { key: "tax", label: "Tax", numeric: true },
        { key: "total", label: "Sales Total", numeric: true },
      ],
      rows,
      totalsRow: {
        code: "",
        item: "TOTAL",
        qty: fmtQty(qtySum),
        discount: fmtMoney(discSum),
        tax: fmtMoney(taxSum),
        total: fmtMoney(totalSum),
      },
      primaryTotalPaisa: totalSum,
      secondaryTotalPaisa: taxSum,
    };
  }

  private salesByCategory(
    fromDate: string,
    toDate: string,
    cashierId: string | null,
  ): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT COALESCE(c.name, 'Uncategorized') AS cat_name,
                COUNT(DISTINCT s.id) AS bills,
                COALESCE(SUM(sl.base_qty_milli), 0) AS qty_m,
                COALESCE(SUM(sl.tax_paisa), 0) AS tax_p,
                COALESCE(SUM(sl.line_total_paisa), 0) AS tot_p
         FROM sale_lines sl
         JOIN sales s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
         JOIN items i ON i.tenant_id = sl.tenant_id AND i.id = sl.item_id
         LEFT JOIN categories c ON c.tenant_id = i.tenant_id AND c.id = i.category_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?
           AND (? IS NULL OR s.cashier_id = ?)
         GROUP BY COALESCE(c.name, 'Uncategorized')
         ORDER BY tot_p DESC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate, cashierId, cashierId) as {
      cat_name: string;
      bills: number;
      qty_m: number | bigint;
      tax_p: number | bigint;
      tot_p: number | bigint;
    }[];

    let totalSum = 0n;
    let taxSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const tx = toBigIntValue(r.tax_p);
      const tot = toBigIntValue(r.tot_p);
      taxSum += tx;
      totalSum += tot;
      return {
        category: r.cat_name,
        bills: String(r.bills),
        qty: fmtQty(toBigIntValue(r.qty_m)),
        tax: fmtMoney(tx),
        total: fmtMoney(tot),
      };
    });

    return {
      reportId: "sales_by_category",
      title: "Sales by Category",
      fromDate,
      toDate,
      columns: [
        { key: "category", label: "Category" },
        { key: "bills", label: "Bills", numeric: true },
        { key: "qty", label: "Units Sold", numeric: true },
        { key: "tax", label: "Tax", numeric: true },
        { key: "total", label: "Total", numeric: true },
      ],
      rows,
      totalsRow: {
        category: "TOTAL",
        bills: "-",
        qty: "-",
        tax: fmtMoney(taxSum),
        total: fmtMoney(totalSum),
      },
      primaryTotalPaisa: totalSum,
      secondaryTotalPaisa: taxSum,
    };
  }

  private salesByCashier(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT u.name AS cashier_name,
                COUNT(*) AS bills,
                COALESCE(SUM(s.discount_paisa), 0) AS disc_p,
                COALESCE(SUM(s.tax_paisa), 0) AS tax_p,
                COALESCE(SUM(s.total_paisa), 0) AS tot_p
         FROM sales s
         JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?
         GROUP BY u.id, u.name
         ORDER BY tot_p DESC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      cashier_name: string;
      bills: number;
      disc_p: number | bigint;
      tax_p: number | bigint;
      tot_p: number | bigint;
    }[];

    let billSum = 0;
    let discSum = 0n;
    let taxSum = 0n;
    let totalSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const d = toBigIntValue(r.disc_p);
      const tx = toBigIntValue(r.tax_p);
      const tot = toBigIntValue(r.tot_p);
      billSum += r.bills;
      discSum += d;
      taxSum += tx;
      totalSum += tot;
      return {
        cashier: r.cashier_name,
        bills: String(r.bills),
        discount: fmtMoney(d),
        tax: fmtMoney(tx),
        total: fmtMoney(tot),
      };
    });

    return {
      reportId: "sales_by_cashier",
      title: "Sales by Cashier",
      fromDate,
      toDate,
      columns: [
        { key: "cashier", label: "Cashier" },
        { key: "bills", label: "Bills", numeric: true },
        { key: "discount", label: "Discount", numeric: true },
        { key: "tax", label: "Tax", numeric: true },
        { key: "total", label: "Net Total", numeric: true },
      ],
      rows,
      totalsRow: {
        cashier: "TOTAL",
        bills: String(billSum),
        discount: fmtMoney(discSum),
        tax: fmtMoney(taxSum),
        total: fmtMoney(totalSum),
      },
      primaryTotalPaisa: totalSum,
      secondaryTotalPaisa: taxSum,
    };
  }

  private salesByPaymentMethod(
    fromDate: string,
    toDate: string,
    cashierId: string | null,
  ): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT sp.method,
                COUNT(*) AS tx_count,
                COALESCE(SUM(sp.amount_paisa), 0) AS amt_p
         FROM sale_payments sp
         JOIN sales s ON s.tenant_id = sp.tenant_id AND s.id = sp.sale_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?
           AND (? IS NULL OR s.cashier_id = ?)
         GROUP BY sp.method
         ORDER BY amt_p DESC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate, cashierId, cashierId) as {
      method: string;
      tx_count: number;
      amt_p: number | bigint;
    }[];

    let countSum = 0;
    let totalSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const amt = toBigIntValue(r.amt_p);
      countSum += r.tx_count;
      totalSum += amt;
      return {
        method: r.method.toUpperCase(),
        count: String(r.tx_count),
        amount: fmtMoney(amt),
      };
    });

    return {
      reportId: "sales_by_payment_method",
      title: "Sales by Payment Method",
      fromDate,
      toDate,
      columns: [
        { key: "method", label: "Payment Method" },
        { key: "count", label: "Payments", numeric: true },
        { key: "amount", label: "Amount", numeric: true },
      ],
      rows,
      totalsRow: {
        method: "TOTAL",
        count: String(countSum),
        amount: fmtMoney(totalSum),
      },
      primaryTotalPaisa: totalSum,
      secondaryTotalPaisa: 0n,
    };
  }

  private salesTaxSummary(
    fromDate: string,
    toDate: string,
    cashierId: string | null,
  ): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT sl.tax_code, sl.rate_bp,
                COALESCE(SUM(sl.line_total_paisa - sl.tax_paisa), 0) AS taxable_p,
                COALESCE(SUM(sl.tax_paisa), 0) AS tax_p,
                COALESCE(SUM(sl.line_total_paisa), 0) AS gross_p
         FROM sale_lines sl
         JOIN sales s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?
           AND (? IS NULL OR s.cashier_id = ?)
         GROUP BY sl.tax_code, sl.rate_bp
         ORDER BY sl.tax_code ASC`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate, cashierId, cashierId) as {
      tax_code: string;
      rate_bp: number | bigint;
      taxable_p: number | bigint;
      tax_p: number | bigint;
      gross_p: number | bigint;
    }[];

    let taxableSum = 0n;
    let taxSum = 0n;
    let grossSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const rateBp = toBigIntValue(r.rate_bp);
      const taxable = toBigIntValue(r.taxable_p);
      const tax = toBigIntValue(r.tax_p);
      const gross = toBigIntValue(r.gross_p);
      taxableSum += taxable;
      taxSum += tax;
      grossSum += gross;
      const wholePct = rateBp / 100n;
      const fracPct = (rateBp % 100n).toString().padStart(2, "0");
      return {
        code: r.tax_code,
        rate: `${wholePct}.${fracPct}%`,
        taxable: fmtMoney(taxable),
        tax: fmtMoney(tax),
        gross: fmtMoney(gross),
      };
    });

    return {
      reportId: "sales_tax_summary",
      title: "Sales Tax Summary by Code",
      fromDate,
      toDate,
      columns: [
        { key: "code", label: "Tax Code" },
        { key: "rate", label: "Rate", numeric: true },
        { key: "taxable", label: "Taxable Value", numeric: true },
        { key: "tax", label: "Sales Tax", numeric: true },
        { key: "gross", label: "Gross Total", numeric: true },
      ],
      rows,
      totalsRow: {
        code: "TOTAL",
        rate: "",
        taxable: fmtMoney(taxableSum),
        tax: fmtMoney(taxSum),
        gross: fmtMoney(grossSum),
      },
      primaryTotalPaisa: taxSum,
      secondaryTotalPaisa: grossSum,
    };
  }

  private inventoryValuation(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT i.code, i.name_en, i.base_unit,
                COALESCE(SUM(sl.on_hand_milli), 0) AS on_hand_m,
                CASE
                  WHEN i.avg_cost_paisa > 0 THEN i.avg_cost_paisa
                  ELSE COALESCE((
                    SELECT sm.cost_paisa FROM stock_movements sm
                    WHERE sm.tenant_id = i.tenant_id AND sm.branch_id = ? AND sm.item_id = i.id AND sm.cost_paisa > 0
                    ORDER BY sm.created_at DESC, sm.rowid DESC LIMIT 1
                  ), 0)
                END AS unit_cost_p
         FROM items i
         LEFT JOIN stock_levels sl
           ON sl.tenant_id = i.tenant_id AND sl.branch_id = ? AND sl.item_id = i.id
         WHERE i.tenant_id = ? AND i.active = 1
         GROUP BY i.id, i.code, i.name_en, i.base_unit, i.avg_cost_paisa
         ORDER BY i.code ASC
         LIMIT 500`,
      )
      .all(this.branchId, this.branchId, this.tenantId) as {
      code: string;
      name_en: string;
      base_unit: string;
      on_hand_m: number | bigint;
      unit_cost_p: number | bigint;
    }[];

    let qtySum = 0n;
    let valSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const qty = toBigIntValue(r.on_hand_m);
      const cost = toBigIntValue(r.unit_cost_p);
      const valuation = computeLineValue(Money.fromPaisa(cost), Quantity.fromMilli(qty)).paisa;
      qtySum += qty;
      valSum += valuation;
      return {
        code: r.code,
        item: r.name_en,
        unit: r.base_unit,
        onHand: fmtQty(qty),
        unitCost: fmtMoney(cost),
        valuation: fmtMoney(valuation),
      };
    });

    return {
      reportId: "inventory_valuation",
      title: "Stock on Hand & Valuation",
      fromDate,
      toDate,
      columns: [
        { key: "code", label: "SKU" },
        { key: "item", label: "Item" },
        { key: "unit", label: "Unit" },
        { key: "onHand", label: "On Hand", numeric: true },
        { key: "unitCost", label: "Unit Cost", numeric: true },
        { key: "valuation", label: "Valuation", numeric: true },
      ],
      rows,
      totalsRow: {
        code: "",
        item: "TOTAL",
        unit: "",
        onHand: fmtQty(qtySum),
        unitCost: "",
        valuation: fmtMoney(valSum),
      },
      primaryTotalPaisa: valSum,
      secondaryTotalPaisa: qtySum,
    };
  }

  private inventoryLowStock(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT i.code, i.name_en, i.base_unit, i.reorder_level_milli,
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
      code: string;
      name_en: string;
      base_unit: string;
      reorder_level_milli: number | bigint;
      on_hand_m: number | bigint;
    }[];

    const rows: ExportRow[] = rowsRaw.map((r) => {
      const onHand = toBigIntValue(r.on_hand_m);
      const reorder = toBigIntValue(r.reorder_level_milli);
      const suggested = reorder * 2n - onHand;
      return {
        code: r.code,
        item: r.name_en,
        onHand: `${fmtQty(onHand)} ${r.base_unit}`,
        reorder: `${fmtQty(reorder)} ${r.base_unit}`,
        suggested: `${fmtQty(suggested > 0n ? suggested : 0n)} ${r.base_unit}`,
      };
    });

    return {
      reportId: "inventory_low_stock",
      title: "Low Stock & Reorder List",
      fromDate,
      toDate,
      columns: [
        { key: "code", label: "SKU" },
        { key: "item", label: "Item" },
        { key: "onHand", label: "On Hand", numeric: true },
        { key: "reorder", label: "Reorder Level", numeric: true },
        { key: "suggested", label: "Suggested Order", numeric: true },
      ],
      rows,
      totalsRow: {
        code: "COUNT",
        item: `${rows.length} items`,
        onHand: "",
        reorder: "",
        suggested: "",
      },
      primaryTotalPaisa: BigInt(rows.length),
      secondaryTotalPaisa: 0n,
    };
  }

  private inventoryExpiry(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT i.code, i.name_en, b.batch_no, b.expiry_date,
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
      code: string;
      name_en: string;
      batch_no: string;
      expiry_date: string;
      on_hand_m: number | bigint;
    }[];

    const rows: ExportRow[] = rowsRaw.map((r) => ({
      code: r.code,
      item: r.name_en,
      batch: r.batch_no,
      expiry: r.expiry_date,
      onHand: fmtQty(toBigIntValue(r.on_hand_m)),
    }));

    return {
      reportId: "inventory_expiry",
      title: "Expiry Alert (30/60/90 Days)",
      fromDate,
      toDate,
      columns: [
        { key: "code", label: "SKU" },
        { key: "item", label: "Item" },
        { key: "batch", label: "Batch No" },
        { key: "expiry", label: "Expiry Date" },
        { key: "onHand", label: "On Hand", numeric: true },
      ],
      rows,
      totalsRow: { code: "BATCHES", item: `${rows.length}`, batch: "", expiry: "", onHand: "" },
      primaryTotalPaisa: BigInt(rows.length),
      secondaryTotalPaisa: 0n,
    };
  }

  private inventoryMovements(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT sm.created_at, i.code, i.name_en, sm.reason, sm.qty_delta_milli, sm.source_doc_type
         FROM stock_movements sm
         JOIN items i ON i.tenant_id = sm.tenant_id AND i.id = sm.item_id
         WHERE sm.tenant_id = ? AND sm.branch_id = ?
           AND substr(sm.created_at, 1, 10) BETWEEN ? AND ?
         ORDER BY sm.created_at DESC
         LIMIT 250`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      created_at: string;
      code: string;
      name_en: string;
      reason: string;
      qty_delta_milli: number | bigint;
      source_doc_type: string;
    }[];

    let netDelta = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const delta = toBigIntValue(r.qty_delta_milli);
      netDelta += delta;
      return {
        timestamp: r.created_at.slice(0, 19).replace("T", " "),
        code: r.code,
        item: r.name_en,
        reason: r.reason,
        docType: r.source_doc_type,
        delta: fmtQty(delta),
      };
    });

    return {
      reportId: "inventory_movements",
      title: "Stock Movement History",
      fromDate,
      toDate,
      columns: [
        { key: "timestamp", label: "Timestamp" },
        { key: "code", label: "SKU" },
        { key: "item", label: "Item" },
        { key: "reason", label: "Reason" },
        { key: "docType", label: "Source" },
        { key: "delta", label: "Qty Delta", numeric: true },
      ],
      rows,
      totalsRow: {
        timestamp: "TOTAL",
        code: "",
        item: `${rows.length} movements`,
        reason: "",
        docType: "",
        delta: fmtQty(netDelta),
      },
      primaryTotalPaisa: netDelta,
      secondaryTotalPaisa: 0n,
    };
  }

  private financeDayBook(fromDate: string, toDate: string): ReportResult {
    const entries: {
      readonly date: string;
      readonly kind: string;
      readonly ref: string;
      readonly inP: bigint;
      readonly outP: bigint;
    }[] = [];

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
        ref: sp.number,
        inP: toBigIntValue(sp.amount_paisa),
        outP: 0n,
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
        kind: "Customer Khata Receipt",
        ref: cp.name,
        inP: toBigIntValue(cp.credit_paisa),
        outP: 0n,
      });
    }

    const expRows = this.conn.raw
      .prepare(
        `SELECT business_date, category, method, amount_paisa
         FROM expenses
         WHERE tenant_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?`,
      )
      .all(this.tenantId, this.branchId, fromDate, toDate) as {
      business_date: string;
      category: string;
      method: string;
      amount_paisa: number | bigint;
    }[];
    for (const e of expRows) {
      entries.push({
        date: e.business_date,
        kind: `Expense (${e.method})`,
        ref: e.category,
        inP: 0n,
        outP: toBigIntValue(e.amount_paisa),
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
        ref: sp.name,
        inP: 0n,
        outP: toBigIntValue(sp.debit_paisa),
      });
    }

    let inSum = 0n;
    let outSum = 0n;
    const rows: ExportRow[] = entries.map((e) => {
      inSum += e.inP;
      outSum += e.outP;
      return {
        date: e.date,
        kind: e.kind,
        ref: e.ref,
        inflow: e.inP > 0n ? fmtMoney(e.inP) : "-",
        outflow: e.outP > 0n ? fmtMoney(e.outP) : "-",
      };
    });

    return {
      reportId: "finance_day_book",
      title: "Cash & Day Book",
      fromDate,
      toDate,
      columns: [
        { key: "date", label: "Date" },
        { key: "kind", label: "Entry Type" },
        { key: "ref", label: "Reference" },
        { key: "inflow", label: "Receipt (In)", numeric: true },
        { key: "outflow", label: "Payment (Out)", numeric: true },
      ],
      rows,
      totalsRow: {
        date: "NET",
        kind: fmtMoney(inSum - outSum),
        ref: "",
        inflow: fmtMoney(inSum),
        outflow: fmtMoney(outSum),
      },
      primaryTotalPaisa: inSum - outSum,
      secondaryTotalPaisa: inSum,
    };
  }

  private financeSimplePnl(fromDate: string, toDate: string): ReportResult {
    const salesRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(total_paisa), 0) AS sales_p,
                COALESCE(SUM(tax_paisa), 0) AS tax_p
         FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND status = 'FINALIZED'
           AND business_date BETWEEN ? AND ?`,
      )
      .get(this.tenantId, this.branchId, fromDate, toDate) as {
      sales_p: number | bigint;
      tax_p: number | bigint;
    };

    const cogsRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM((sl.base_qty_milli * sl.cost_paisa) / 1000), 0) AS cogs_p
         FROM sale_lines sl
         JOIN sales s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.status = 'FINALIZED'
           AND s.business_date BETWEEN ? AND ?`,
      )
      .get(this.tenantId, this.branchId, fromDate, toDate) as { cogs_p: number | bigint };

    const expRow = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(amount_paisa), 0) AS exp_p
         FROM expenses
         WHERE tenant_id = ? AND branch_id = ? AND business_date BETWEEN ? AND ?`,
      )
      .get(this.tenantId, this.branchId, fromDate, toDate) as { exp_p: number | bigint };

    const salesP = toBigIntValue(salesRow.sales_p);
    const cogsP = toBigIntValue(cogsRow.cogs_p);
    const grossProfitP = salesP - cogsP;
    const expP = toBigIntValue(expRow.exp_p);
    const netProfitP = grossProfitP - expP;

    const rows: ExportRow[] = [
      { line: "Net Sales Revenue", amount: fmtMoney(salesP) },
      { line: "Less: Cost of Goods Sold (COGS)", amount: `-${fmtMoney(cogsP)}` },
      { line: "Gross Profit", amount: fmtMoney(grossProfitP) },
      { line: "Less: Operating Expenses", amount: `-${fmtMoney(expP)}` },
    ];

    return {
      reportId: "finance_simple_pnl",
      title: "Simple Profit & Loss",
      fromDate,
      toDate,
      columns: [
        { key: "line", label: "Account" },
        { key: "amount", label: "Amount", numeric: true },
      ],
      rows,
      totalsRow: { line: "NET PROFIT", amount: fmtMoney(netProfitP) },
      primaryTotalPaisa: netProfitP,
      secondaryTotalPaisa: salesP,
    };
  }

  private financeReceivables(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT c.name, c.phone, c.credit_limit_paisa,
                COALESCE(SUM(cl.debit_paisa - cl.credit_paisa), 0) AS balance_p
         FROM customers c
         LEFT JOIN customer_ledger cl
           ON cl.tenant_id = c.tenant_id AND cl.customer_id = c.id
         WHERE c.tenant_id = ?
         GROUP BY c.id, c.name, c.phone, c.credit_limit_paisa
         HAVING COALESCE(SUM(cl.debit_paisa - cl.credit_paisa), 0) <> 0
         ORDER BY balance_p DESC`,
      )
      .all(this.tenantId) as {
      name: string;
      phone: string | null;
      credit_limit_paisa: number | bigint;
      balance_p: number | bigint;
    }[];

    let balSum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const bal = toBigIntValue(r.balance_p);
      balSum += bal;
      return {
        customer: r.name,
        phone: r.phone ?? "-",
        limit: fmtMoney(toBigIntValue(r.credit_limit_paisa)),
        balance: fmtMoney(bal),
      };
    });

    return {
      reportId: "finance_receivables_aging",
      title: "Customer Receivables (Khata)",
      fromDate,
      toDate,
      columns: [
        { key: "customer", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "limit", label: "Credit Limit", numeric: true },
        { key: "balance", label: "Receivable Balance", numeric: true },
      ],
      rows,
      totalsRow: { customer: "TOTAL", phone: "", limit: "", balance: fmtMoney(balSum) },
      primaryTotalPaisa: balSum,
      secondaryTotalPaisa: 0n,
    };
  }

  private financePayables(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT s.name, s.phone, s.terms_days,
                COALESCE(SUM(sl.credit_paisa - sl.debit_paisa), 0) AS payable_p
         FROM suppliers s
         LEFT JOIN supplier_ledger sl
           ON sl.tenant_id = s.tenant_id AND sl.supplier_id = s.id
         WHERE s.tenant_id = ?
         GROUP BY s.id, s.name, s.phone, s.terms_days
         HAVING COALESCE(SUM(sl.credit_paisa - sl.debit_paisa), 0) <> 0
         ORDER BY payable_p DESC`,
      )
      .all(this.tenantId) as {
      name: string;
      phone: string | null;
      terms_days: number;
      payable_p: number | bigint;
    }[];

    let paySum = 0n;
    const rows: ExportRow[] = rowsRaw.map((r) => {
      const pay = toBigIntValue(r.payable_p);
      paySum += pay;
      return {
        supplier: r.name,
        phone: r.phone ?? "-",
        terms: `${r.terms_days}d`,
        balance: fmtMoney(pay),
      };
    });

    return {
      reportId: "finance_payables_aging",
      title: "Supplier Payables Aging",
      fromDate,
      toDate,
      columns: [
        { key: "supplier", label: "Supplier" },
        { key: "phone", label: "Phone" },
        { key: "terms", label: "Terms", numeric: true },
        { key: "balance", label: "Payable Balance", numeric: true },
      ],
      rows,
      totalsRow: { supplier: "TOTAL", phone: "", terms: "", balance: fmtMoney(paySum) },
      primaryTotalPaisa: paySum,
      secondaryTotalPaisa: 0n,
    };
  }

  private complianceGapsAndHash(fromDate: string, toDate: string): ReportResult {
    const entries = this.sales.getHashChainEntries();
    const chain = verifyHashChain(entries);
    const saleNums = this.conn.raw
      .prepare(
        `SELECT number FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND status = 'FINALIZED' AND number IS NOT NULL
         ORDER BY number ASC`,
      )
      .all(this.tenantId, this.branchId) as { number: string }[];

    let gaps = 0;
    const lastByPrefix = new Map<string, number>();
    for (const r of saleNums) {
      const parts = r.number.split("-");
      const prefix = `${parts[0] ?? ""}-${parts[1] ?? ""}`;
      const seq = parseInt(parts[2] ?? "0", 10);
      const prev = lastByPrefix.get(prefix);
      if (prev !== undefined && seq !== prev + 1) {
        gaps += 1;
      }
      lastByPrefix.set(prefix, seq);
    }

    const rows: ExportRow[] = [
      { check: "Finalized Sales Count", result: String(saleNums.length) },
      { check: "Document Number Gaps", result: String(gaps) },
      {
        check: "Tamper-Evident Hash Chain",
        result: chain.valid ? "VALID" : `BROKEN at #${chain.brokenAtIndex}`,
      },
      { check: "SQLite PRAGMA integrity_check", result: this.conn.checkIntegrity() },
    ];

    return {
      reportId: "compliance_gaps_and_hash",
      title: "Document Sequence Gaps & Hash Chain",
      fromDate,
      toDate,
      columns: [
        { key: "check", label: "Compliance Check" },
        { key: "result", label: "Result" },
      ],
      rows,
      totalsRow: {
        check: "OVERALL",
        result: chain.valid && gaps === 0 ? "PASS" : "REVIEW REQUIRED",
      },
      primaryTotalPaisa: BigInt(gaps),
      secondaryTotalPaisa: BigInt(saleNums.length),
    };
  }

  private controlOverridesAndAudit(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT a.created_at, a.action, a.entity, a.reason,
                COALESCE(u1.name, a.actor_id) AS actor_name,
                COALESCE(u2.name, '-') AS approver_name
         FROM audit_log a
         LEFT JOIN users u1 ON u1.tenant_id = a.tenant_id AND u1.id = a.actor_id
         LEFT JOIN users u2 ON u2.tenant_id = a.tenant_id AND u2.id = a.approver_id
         WHERE a.tenant_id = ? AND substr(a.created_at, 1, 10) BETWEEN ? AND ?
         ORDER BY a.created_at DESC
         LIMIT 200`,
      )
      .all(this.tenantId, fromDate, toDate) as {
      created_at: string;
      action: string;
      entity: string;
      reason: string | null;
      actor_name: string;
      approver_name: string;
    }[];

    const rows: ExportRow[] = rowsRaw.map((r) => ({
      timestamp: r.created_at.slice(0, 19).replace("T", " "),
      action: r.action,
      entity: r.entity,
      actor: r.actor_name,
      approver: r.approver_name,
      reason: r.reason ?? "-",
    }));

    return {
      reportId: "control_overrides_and_audit",
      title: "Overrides, Voids & Audit Trail",
      fromDate,
      toDate,
      columns: [
        { key: "timestamp", label: "Timestamp" },
        { key: "action", label: "Action" },
        { key: "entity", label: "Entity" },
        { key: "actor", label: "Actor" },
        { key: "approver", label: "Approver" },
        { key: "reason", label: "Reason" },
      ],
      rows,
      totalsRow: {
        timestamp: "TOTAL",
        action: `${rows.length} events`,
        entity: "",
        actor: "",
        approver: "",
        reason: "",
      },
      primaryTotalPaisa: BigInt(rows.length),
      secondaryTotalPaisa: 0n,
    };
  }

  private controlBackupStatus(fromDate: string, toDate: string): ReportResult {
    const rowsRaw = this.conn.raw
      .prepare(
        `SELECT created_at, trigger_kind, size_bytes, integrity_status, restore_drill_ok, retention_tier
         FROM backup_runs
         WHERE tenant_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .all(this.tenantId) as {
      created_at: string;
      trigger_kind: string;
      size_bytes: number;
      integrity_status: string;
      restore_drill_ok: number;
      retention_tier: string;
    }[];

    const rows: ExportRow[] = rowsRaw.map((r) => ({
      timestamp: r.created_at.slice(0, 19).replace("T", " "),
      trigger: r.trigger_kind,
      tier: r.retention_tier,
      size: `${Math.max(1, Math.round(r.size_bytes / 1024))} KB`,
      integrity: r.integrity_status,
      drill: r.restore_drill_ok === 1 ? "Verified" : "Pending",
    }));

    return {
      reportId: "control_backup_status",
      title: "Backup & Restore Drill Status",
      fromDate,
      toDate,
      columns: [
        { key: "timestamp", label: "Created At" },
        { key: "trigger", label: "Trigger" },
        { key: "tier", label: "Tier" },
        { key: "size", label: "Size", numeric: true },
        { key: "integrity", label: "Integrity" },
        { key: "drill", label: "Restore Drill" },
      ],
      rows,
      totalsRow: {
        timestamp: "TOTAL",
        trigger: `${rows.length} backups`,
        tier: "",
        size: "",
        integrity: "",
        drill: "",
      },
      primaryTotalPaisa: BigInt(rows.length),
      secondaryTotalPaisa: 0n,
    };
  }
}
