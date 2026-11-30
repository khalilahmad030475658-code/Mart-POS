import { useCallback, useEffect, useState, type JSX } from "react";
import { formatPkr, Money } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input } from "@mart-pos/ui";
import {
  bigintFromWire,
  type ExpensesDashboardWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";

function parseRsToPaisaString(raw: string): string | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const parts = s.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const frac = BigInt((parts[1] ?? "").padEnd(2, "0"));
  return (whole * 100n + frac).toString(10);
}

function downloadBase64File(filename: string, mimeType: string, dataBase64: string): void {
  const bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ExpensesDayBookViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
}

export function ExpensesDayBookView({
  bootstrap,
  t,
  onNotify,
}: ExpensesDayBookViewProps): JSX.Element {
  const [fromDate, setFromDate] = useState(bootstrap.businessDate);
  const [toDate, setToDate] = useState(bootstrap.businessDate);
  const [data, setData] = useState<ExpensesDashboardWire | null>(null);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  // Record expense form
  const [category, setCategory] = useState("Electricity");
  const [amountRs, setAmountRs] = useState("");
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");

  // Recurring template form
  const [recCategory, setRecCategory] = useState("Shop Rent");
  const [recAmountRs, setRecAmountRs] = useState("25000");
  const [recCadence, setRecCadence] = useState<"daily" | "weekly" | "monthly">("monthly");

  const load = useCallback(async () => {
    try {
      const res = await getTerminalApi().getExpensesDashboard({
        actorId: bootstrap.cashier.userId,
        fromDate,
        toDate,
      });
      setData(res);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }, [bootstrap.cashier.userId, fromDate, toDate, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRecordExpense(): Promise<void> {
    const amountPaisa = parseRsToPaisaString(amountRs);
    if (!category.trim() || !amountPaisa || amountPaisa === "0") {
      setBanner({ tone: "danger", title: "Enter expense category and a positive amount." });
      return;
    }
    setBanner(null);
    try {
      await getTerminalApi().recordExpense({
        actorId: bootstrap.cashier.userId,
        category: category.trim(),
        amountPaisa,
        method,
        note: note.trim() || null,
        businessDate: bootstrap.businessDate,
      });
      setAmountRs("");
      setNote("");
      setBanner({ tone: "success", title: "Expense recorded in day book." });
      onNotify("Expense saved.");
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleCreateRecurring(): Promise<void> {
    const amountPaisa = parseRsToPaisaString(recAmountRs);
    if (!recCategory.trim() || !amountPaisa || amountPaisa === "0") return;
    setBanner(null);
    try {
      await getTerminalApi().createRecurringExpense({
        actorId: bootstrap.cashier.userId,
        category: recCategory.trim(),
        amountPaisa,
        method: "cash",
        cadence: recCadence,
      });
      setBanner({ tone: "success", title: `Recurring expense '${recCategory}' added.` });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handlePostRecurring(recurringId: string): Promise<void> {
    setBanner(null);
    try {
      await getTerminalApi().postRecurringExpense({
        actorId: bootstrap.cashier.userId,
        recurringId,
      });
      setBanner({ tone: "success", title: "Recurring expense posted for today." });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  async function handleExport(format: "csv" | "xlsx"): Promise<void> {
    try {
      const res = await getTerminalApi().exportDayBook({
        actorId: bootstrap.cashier.userId,
        fromDate,
        toDate,
        format,
      });
      downloadBase64File(res.filename, res.mimeType, res.dataBase64);
      onNotify(`Exported ${res.filename}.`);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="expenses-view" aria-label={t("expenses.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <div className="hw-card-head">
            <h2 className="hw-heading">{t("expenses.title")}</h2>
            <div className="chk-method-row">
              <Button variant="secondary" onClick={() => void handleExport("csv")}>
                {t("expenses.exportCsv")}
              </Button>
              <Button
                variant="primary"
                data-testid="export-daybook-xlsx"
                onClick={() => void handleExport("xlsx")}
              >
                {t("expenses.exportXlsx")}
              </Button>
            </div>
          </div>
          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          <div className="chk-form-grid">
            <Input
              id="exp-from-date"
              label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <Input
              id="exp-to-date"
              label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>

          {data ? (
            <div className="chk-form-grid" data-testid="simple-profit-cards">
              <div className="chk-field">
                <span className="mp-label">Net sales</span>
                <strong className="mp-tabular">
                  {formatPkr(Money.fromPaisa(bigintFromWire(data.netSalesPaisa)))}
                </strong>
              </div>
              <div className="chk-field">
                <span className="mp-label">Cost of goods (COGS)</span>
                <strong className="mp-tabular">
                  {formatPkr(Money.fromPaisa(bigintFromWire(data.cogsPaisa)))}
                </strong>
              </div>
              <div className="chk-field">
                <span className="mp-label">Expenses</span>
                <strong className="mp-tabular" data-testid="expenses-total-value">
                  {formatPkr(Money.fromPaisa(bigintFromWire(data.expensesPaisa)))}
                </strong>
              </div>
              <div className="chk-field">
                <span className="mp-label">Simple net profit</span>
                <strong className="mp-tabular">
                  {formatPkr(Money.fromPaisa(bigintFromWire(data.netProfitPaisa)))}
                </strong>
              </div>
            </div>
          ) : null}

          <h3 className="hw-subheading" id="daybook-heading">
            {t("expenses.dayBookSection")}
          </h3>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="daybook-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="daybook-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Type</th>
                  <th scope="col">Reference</th>
                  <th scope="col" data-numeric="true">
                    Cash in
                  </th>
                  <th scope="col" data-numeric="true">
                    Cash out
                  </th>
                </tr>
              </thead>
              <tbody>
                {(data?.dayBook ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5}>No day book entries for this period.</td>
                  </tr>
                ) : (
                  (data?.dayBook ?? []).map((row, idx) => (
                    <tr key={`${row.date}-${idx}`}>
                      <th scope="row">
                        <bdi dir="ltr">{row.date}</bdi>
                      </th>
                      <td>{row.kind}</td>
                      <td>{row.reference}</td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatPkr(Money.fromPaisa(bigintFromWire(row.cashInPaisa)))}
                        </bdi>
                      </td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatPkr(Money.fromPaisa(bigintFromWire(row.cashOutPaisa)))}
                        </bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("expenses.recordSection")}</h3>
          <div className="chk-form-grid">
            <Input
              id="expense-category"
              label="Category"
              data-testid="expense-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
            <Input
              id="expense-amount"
              label="Amount (Rs)"
              data-testid="expense-amount"
              value={amountRs}
              onChange={(e) => setAmountRs(e.target.value)}
            />
            <label className="chk-field">
              <span className="mp-label">Method</span>
              <select
                className="chk-select"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="bank">Bank transfer</option>
                <option value="wallet">Mobile wallet</option>
              </select>
            </label>
            <Input
              id="expense-note"
              label="Note"
              data-testid="expense-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="LESCO bill"
            />
          </div>
          <Button
            variant="primary"
            data-testid="save-expense-btn"
            onClick={() => void handleRecordExpense()}
          >
            {t("expenses.recordAction")}
          </Button>
        </section>

        <section className="chk-pane hw-card">
          <h3 className="hw-subheading">{t("expenses.recurringSection")}</h3>
          <div className="chk-form-grid">
            <Input
              id="rec-expense-category"
              label="Category"
              value={recCategory}
              onChange={(e) => setRecCategory(e.target.value)}
            />
            <Input
              id="rec-expense-amount"
              label="Amount (Rs)"
              value={recAmountRs}
              onChange={(e) => setRecAmountRs(e.target.value)}
            />
            <label className="chk-field">
              <span className="mp-label">Cadence</span>
              <select
                className="chk-select"
                value={recCadence}
                onChange={(e) => setRecCadence(e.target.value as "daily" | "weekly" | "monthly")}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
          </div>
          <Button variant="secondary" onClick={() => void handleCreateRecurring()}>
            Save recurring template
          </Button>

          {(data?.recurring ?? []).length > 0 ? (
            <div
              tabIndex={0}
              role="region"
              aria-label="Recurring expenses"
              className="bo-table-wrapper"
            >
              <table className="bo-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Cadence</th>
                    <th scope="col" data-numeric="true">
                      Amount
                    </th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.recurring ?? []).map((r) => (
                    <tr key={r.id}>
                      <th scope="row">{r.category}</th>
                      <td>{r.cadence}</td>
                      <td data-numeric="true">
                        <bdi dir="ltr">
                          {formatPkr(Money.fromPaisa(bigintFromWire(r.amountPaisa)))}
                        </bdi>
                      </td>
                      <td>
                        <Button variant="secondary" onClick={() => void handlePostRecurring(r.id)}>
                          Post today
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}
