import { useCallback, useEffect, useState, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input } from "@mart-pos/ui";
import type { ReportResultWire, TerminalBootstrapWire } from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

type ReportId = ReportResultWire["reportId"];

const REPORT_OPTIONS: readonly {
  readonly id: ReportId;
  readonly group: string;
  readonly label: string;
}[] = [
  { id: "sales_daily", group: "Sales", label: "Daily Sales Summary" },
  { id: "sales_by_item", group: "Sales", label: "Sales by Item" },
  { id: "sales_by_category", group: "Sales", label: "Sales by Category" },
  { id: "sales_by_cashier", group: "Sales", label: "Sales by Cashier" },
  { id: "sales_by_payment_method", group: "Sales", label: "Sales by Payment Method" },
  { id: "sales_tax_summary", group: "Sales", label: "Sales Tax Summary" },
  { id: "inventory_valuation", group: "Inventory", label: "Stock on Hand & Valuation" },
  { id: "inventory_low_stock", group: "Inventory", label: "Low Stock & Reorder" },
  { id: "inventory_expiry", group: "Inventory", label: "Expiry Alert (30/60/90d)" },
  { id: "inventory_movements", group: "Inventory", label: "Stock Movement History" },
  { id: "finance_day_book", group: "Finance", label: "Cash & Day Book" },
  { id: "finance_simple_pnl", group: "Finance", label: "Simple Profit & Loss" },
  { id: "finance_receivables_aging", group: "Finance", label: "Customer Receivables (Khata)" },
  { id: "finance_payables_aging", group: "Finance", label: "Supplier Payables Aging" },
  { id: "compliance_gaps_and_hash", group: "Compliance", label: "Document Gaps & Hash Chain" },
  { id: "control_overrides_and_audit", group: "Control", label: "Overrides & Audit Trail" },
  { id: "control_backup_status", group: "Control", label: "Backup & Restore Status" },
];

function triggerBase64Download(filename: string, mimeType: string, base64: string): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ReportsViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function ReportsView({ bootstrap, t, onNotify }: ReportsViewProps): JSX.Element {
  const [reportId, setReportId] = useState<ReportId>("sales_daily");
  const [fromDate, setFromDate] = useState(bootstrap.businessDate);
  const [toDate, setToDate] = useState(bootstrap.businessDate);
  const [result, setResult] = useState<ReportResultWire | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const run = useCallback(
    async (id: ReportId, from: string, to: string) => {
      setErrorText(null);
      try {
        const res = await getTerminalApi().runReport({
          actorId: bootstrap.cashier.userId,
          reportId: id,
          fromDate: from,
          toDate: to,
        });
        setResult(res);
      } catch (err) {
        setResult(null);
        setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
      }
    },
    [bootstrap.cashier.userId, t],
  );

  useEffect(() => {
    void run(reportId, fromDate, toDate);
  }, [run, reportId, fromDate, toDate]);

  async function handleExport(format: "csv" | "xlsx" | "pdf"): Promise<void> {
    setErrorText(null);
    try {
      const exported = await getTerminalApi().exportReport({
        actorId: bootstrap.cashier.userId,
        reportId,
        fromDate,
        toDate,
        format,
      });
      triggerBase64Download(exported.filename, exported.mimeType, exported.contentBase64);
      onNotify(`Exported ${exported.filename}`);
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
    }
  }

  return (
    <main className="bo-single-col" data-testid="reports-view" aria-label={t("reports.title")}>
      <section className="chk-pane hw-card">
        <div className="hw-card-head">
          <h2 className="hw-heading">{t("reports.title")}</h2>
          <div className="chk-method-row">
            <Button
              variant="secondary"
              data-testid="export-csv-btn"
              onClick={() => void handleExport("csv")}
            >
              {t("reports.exportCsv")}
            </Button>
            <Button
              variant="secondary"
              data-testid="export-xlsx-btn"
              onClick={() => void handleExport("xlsx")}
            >
              {t("reports.exportXlsx")}
            </Button>
            <Button
              variant="secondary"
              data-testid="export-pdf-btn"
              onClick={() => void handleExport("pdf")}
            >
              {t("reports.exportPdf")}
            </Button>
          </div>
        </div>

        <div className="bo-filter-row">
          <div className="mp-field">
            <label className="mp-label" htmlFor="report-select">
              Report
            </label>
            <select
              id="report-select"
              className="chk-select"
              data-testid="report-select"
              value={reportId}
              onChange={(e) => setReportId(e.target.value as ReportId)}
            >
              {REPORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  [{opt.group}] {opt.label}
                </option>
              ))}
            </select>
          </div>

          <Input
            id="report-from"
            label={t("reports.fromLabel")}
            ltr
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            id="report-to"
            label={t("reports.toLabel")}
            ltr
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
          <div className="chk-method-row" style={{ alignItems: "flex-end" }}>
            <Button
              variant="secondary"
              onClick={() => {
                setFromDate(bootstrap.businessDate);
                setToDate(bootstrap.businessDate);
              }}
            >
              {t("reports.presetToday")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setFromDate(`${bootstrap.businessDate.slice(0, 7)}-01`);
                setToDate(bootstrap.businessDate);
              }}
            >
              {t("reports.presetMonth")}
            </Button>
            <Button
              variant="primary"
              data-testid="run-report-btn"
              onClick={() => void run(reportId, fromDate, toDate)}
            >
              {t("reports.runAction")}
            </Button>
          </div>
        </div>

        {errorText ? <Banner tone="danger" title={errorText} /> : null}

        {result ? (
          <div
            tabIndex={0}
            role="region"
            aria-label={result.title}
            className="bo-table-wrapper"
            data-testid="report-result-table"
          >
            <table className="bo-table">
              <thead>
                <tr>
                  {result.columns.map((c) => (
                    <th key={c.key} scope="col" data-numeric={c.numeric ? "true" : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.length === 0 ? (
                  <tr>
                    <td colSpan={result.columns.length}>No records found for this date range.</td>
                  </tr>
                ) : (
                  result.rows.map((row, idx) => (
                    <tr key={idx}>
                      {result.columns.map((c, cIdx) =>
                        cIdx === 0 ? (
                          <th key={c.key} scope="row">
                            <bdi dir="ltr">{row[c.key] ?? ""}</bdi>
                          </th>
                        ) : (
                          <td key={c.key} data-numeric={c.numeric ? "true" : undefined}>
                            <bdi dir="ltr">{row[c.key] ?? ""}</bdi>
                          </td>
                        ),
                      )}
                    </tr>
                  ))
                )}
              </tbody>
              {result.totalsRow ? (
                <tfoot>
                  <tr>
                    {result.columns.map((c) => (
                      <td key={c.key} data-numeric={c.numeric ? "true" : undefined}>
                        <bdi dir="ltr">{result.totalsRow?.[c.key] ?? ""}</bdi>
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        ) : null}
      </section>
    </main>
  );
}
