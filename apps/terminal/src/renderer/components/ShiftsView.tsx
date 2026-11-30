import { useCallback, useEffect, useMemo, useState, type FormEvent, type JSX } from "react";
import { formatPkr, Money } from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Input, StatusPill } from "@mart-pos/ui";
import {
  bigintFromWire,
  bigintToWire,
  type ShiftReportWire,
  type ShiftsDashboardWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";
import { parseRupeesToPaisa } from "../lib/money-input.js";

const PKR_DENOMS: readonly { readonly paisa: string; readonly label: string }[] = [
  { paisa: "500000", label: "Rs 5,000" },
  { paisa: "100000", label: "Rs 1,000" },
  { paisa: "50000", label: "Rs 500" },
  { paisa: "10000", label: "Rs 100" },
  { paisa: "5000", label: "Rs 50" },
  { paisa: "2000", label: "Rs 20" },
  { paisa: "1000", label: "Rs 10" },
  { paisa: "500", label: "Rs 5" },
  { paisa: "200", label: "Rs 2" },
  { paisa: "100", label: "Rs 1" },
];

export interface ShiftsViewProps {
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onNotify: (message: string) => void;
  readonly onRefreshBootstrap: () => Promise<void>;
}

export function ShiftsView({
  bootstrap,
  t,
  onNotify,
  onRefreshBootstrap,
}: ShiftsViewProps): JSX.Element {
  const [data, setData] = useState<ShiftsDashboardWire | null>(null);
  const [floatInput, setFloatInput] = useState("5000");
  const [mvKind, setMvKind] = useState<"in" | "out" | "drop" | "payout">("drop");
  const [mvAmount, setMvAmount] = useState("");
  const [mvReason, setMvReason] = useState("");
  const [denoms, setDenoms] = useState<Record<string, number>>({});
  const [closeNote, setCloseNote] = useState("");
  const [needsMgrApproval, setNeedsMgrApproval] = useState(false);
  const [mgrLogin, setMgrLogin] = useState("manager");
  const [mgrPin, setMgrPin] = useState("");
  const [mgrReason, setMgrReason] = useState("");
  const [activeReport, setActiveReport] = useState<ShiftReportWire | null>(null);
  const [banner, setBanner] = useState<{
    readonly tone: "success" | "warning" | "danger" | "info";
    readonly title: string;
  } | null>(null);

  const perms = useMemo(
    () => new Set(bootstrap.cashier.permissions),
    [bootstrap.cashier.permissions],
  );

  const load = useCallback(async () => {
    try {
      const dash = await getTerminalApi().getShiftsDashboard(bootstrap.cashier.userId);
      setData(dash);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }, [bootstrap.cashier.userId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const countedTotalPaisa = useMemo(() => {
    let sum = 0n;
    for (const d of PKR_DENOMS) {
      const count = denoms[d.paisa] ?? 0;
      if (count > 0) sum += BigInt(d.paisa) * BigInt(count);
    }
    return sum;
  }, [denoms]);

  async function handleOpenShift(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBanner(null);
    try {
      const floatPaisa = parseRupeesToPaisa(floatInput);
      await getTerminalApi().openShift({
        actorId: bootstrap.cashier.userId,
        openingFloatPaisa: bigintToWire(floatPaisa),
      });
      onNotify("Shift opened.");
      await onRefreshBootstrap();
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.invalidInput"),
      });
    }
  }

  async function handleCashMovement(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!data?.activeShift) return;
    setBanner(null);
    try {
      const amtPaisa = parseRupeesToPaisa(mvAmount);
      await getTerminalApi().recordCashMovement({
        actorId: bootstrap.cashier.userId,
        shiftId: data.activeShift.id,
        kind: mvKind,
        amountPaisa: bigintToWire(amtPaisa),
        reason: mvReason.trim(),
      });
      setMvAmount("");
      setMvReason("");
      onNotify("Cash movement recorded.");
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.invalidInput"),
      });
    }
  }

  async function handleBlindClose(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!data?.activeShift) return;
    setBanner(null);
    try {
      const res = await getTerminalApi().blindCloseShift({
        actorId: bootstrap.cashier.userId,
        shiftId: data.activeShift.id,
        denominations: denoms,
        ...(closeNote.trim() ? { note: closeNote.trim() } : {}),
        ...(needsMgrApproval
          ? {
              managerApproval: {
                approverLogin: mgrLogin.trim(),
                approverPin: mgrPin.trim(),
                reason: mgrReason.trim(),
              },
            }
          : {}),
        printZReport: true,
        createBackup: true,
      });
      setActiveReport(res.zReport);
      setDenoms({});
      setCloseNote("");
      setNeedsMgrApproval(false);
      setMgrPin("");
      setMgrReason("");
      setBanner({
        tone: "success",
        title: `Shift closed. Immutable Z report ${res.zReport.zNumber ?? ""} generated${res.backupCreated ? " and encrypted backup saved." : "."}`,
      });
      await onRefreshBootstrap();
      await load();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "VARIANCE_APPROVAL_REQUIRED") {
        setNeedsMgrApproval(true);
        setBanner({ tone: "warning", title: err.message });
      } else {
        setBanner({
          tone: "danger",
          title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
        });
      }
    }
  }

  async function handleViewXReport(): Promise<void> {
    if (!data?.activeShift) return;
    setBanner(null);
    try {
      const xReport = await getTerminalApi().generateXReport({
        actorId: bootstrap.cashier.userId,
        shiftId: data.activeShift.id,
      });
      setActiveReport(xReport);
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  async function handlePrintReport(shiftId: string, kind: "X" | "Z"): Promise<void> {
    try {
      const res = await getTerminalApi().printShiftReport({
        actorId: bootstrap.cashier.userId,
        shiftId,
        kind,
      });
      onNotify(res.printed ? `${kind} report printed.` : (res.errorMessage ?? "Print failed."));
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.permissionDenied"),
      });
    }
  }

  async function handleCloseBusinessDay(): Promise<void> {
    setBanner(null);
    try {
      const res = await getTerminalApi().closeBusinessDay({
        actorId: bootstrap.cashier.userId,
        businessDate: bootstrap.businessDate,
        note: "Branch day close",
      });
      setBanner({
        tone: "success",
        title: `Business day ${res.businessDate} closed (${res.zReportCount} Z reports, ${formatPkr(Money.fromPaisa(bigintFromWire(res.totalSalesPaisa)))}).`,
      });
      await load();
    } catch (err) {
      setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }

  return (
    <main className="hw-layout" data-testid="shifts-view" aria-label={t("shifts.title")}>
      <div className="hw-left-col">
        <section className="chk-pane hw-card">
          <div className="hw-card-head">
            <h2 className="hw-heading">{t("shifts.title")}</h2>
            {data?.activeShift ? (
              <StatusPill status="Confirmed" label="OPEN" ariaLabel="Shift open" />
            ) : (
              <StatusPill status="Pending" label="CLOSED" ariaLabel="No open shift" />
            )}
          </div>
          {banner ? <Banner tone={banner.tone} title={banner.title} /> : null}

          {!data?.activeShift ? (
            <form className="chk-form-stack" onSubmit={(e) => void handleOpenShift(e)}>
              <p className="mp-hint" style={{ margin: 0 }}>
                {t("shifts.noOpenShift")}
              </p>
              <Input
                id="shift-float-input"
                label={t("shifts.openingFloatLabel")}
                numeric
                required
                data-testid="shift-float-input"
                value={floatInput}
                onChange={(e) => setFloatInput(e.target.value)}
              />
              <div>
                <Button type="submit" variant="primary" data-testid="open-shift-btn">
                  {t("shifts.openShiftAction")}
                </Button>
              </div>
            </form>
          ) : (
            <div className="chk-form-stack">
              <div className="chk-summary-box">
                <div className="chk-total-row">
                  <span>Cashier</span>
                  <strong>{data.activeShift.cashierName}</strong>
                </div>
                <div className="chk-total-row">
                  <span>Opening float</span>
                  <strong dir="ltr">
                    {formatPkr(Money.fromPaisa(bigintFromWire(data.activeShift.openingFloatPaisa)))}
                  </strong>
                </div>
                <div className="chk-total-row">
                  <span>Business date</span>
                  <strong dir="ltr">{data.activeShift.businessDate}</strong>
                </div>
              </div>
              {perms.has("view_x_report") ? (
                <div className="chk-method-row">
                  <Button
                    variant="secondary"
                    data-testid="view-x-report-btn"
                    onClick={() => void handleViewXReport()}
                  >
                    {t("shifts.xReportAction")}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {data?.activeShift && perms.has("cash_in_out") ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">{t("shifts.cashMovementTitle")}</h3>
            <form className="chk-form-stack" onSubmit={(e) => void handleCashMovement(e)}>
              <div className="chk-form-row">
                <div className="mp-field">
                  <label className="mp-label" htmlFor="cash-mv-kind">
                    Movement type
                  </label>
                  <select
                    id="cash-mv-kind"
                    className="chk-select"
                    value={mvKind}
                    onChange={(e) => setMvKind(e.target.value as typeof mvKind)}
                  >
                    <option value="in">Cash In</option>
                    <option value="out">Cash Out</option>
                    <option value="drop">Safe Drop</option>
                    <option value="payout">Payout</option>
                  </select>
                </div>
                <Input
                  id="cash-mv-amount"
                  label="Amount (Rs)"
                  numeric
                  required
                  value={mvAmount}
                  onChange={(e) => setMvAmount(e.target.value)}
                />
              </div>
              <Input
                id="cash-mv-reason"
                label="Reason"
                required
                value={mvReason}
                onChange={(e) => setMvReason(e.target.value)}
              />
              <div>
                <Button type="submit" variant="secondary" data-testid="record-cash-mv-btn">
                  Record cash movement
                </Button>
              </div>
            </form>
          </section>
        ) : null}

        {data?.activeShift ? (
          <section className="chk-pane hw-card">
            <h3 className="hw-subheading">{t("shifts.blindCloseTitle")}</h3>
            <p className="mp-hint" style={{ margin: 0 }}>
              {t("shifts.blindCloseHint")}
            </p>
            <form className="chk-form-stack" onSubmit={(e) => void handleBlindClose(e)}>
              <div className="bo-denom-grid">
                {PKR_DENOMS.map((d) => (
                  <Input
                    key={d.paisa}
                    id={`denom-${d.paisa}`}
                    label={d.label}
                    numeric
                    data-testid={`denom-${d.paisa}`}
                    value={String(denoms[d.paisa] ?? 0)}
                    onChange={(e) => {
                      const n = parseInt(e.target.value || "0", 10);
                      setDenoms((prev) => ({
                        ...prev,
                        [d.paisa]: Number.isFinite(n) && n >= 0 ? n : 0,
                      }));
                    }}
                  />
                ))}
              </div>
              <div className="chk-summary-box">
                <div className="chk-total-row">
                  <span>{t("shifts.countedTotalLabel")}</span>
                  <span className="chk-summary-big" dir="ltr" data-testid="blind-counted-total">
                    {formatPkr(Money.fromPaisa(countedTotalPaisa))}
                  </span>
                </div>
              </div>
              <Input
                id="blind-close-note"
                label="Closing note (optional)"
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
              />

              {needsMgrApproval ? (
                <div className="chk-summary-box" data-testid="variance-approval-box">
                  <div className="chk-form-row">
                    <Input
                      id="var-mgr-login"
                      label={t("approval.loginLabel")}
                      ltr
                      required
                      data-testid="var-mgr-login"
                      value={mgrLogin}
                      onChange={(e) => setMgrLogin(e.target.value)}
                    />
                    <Input
                      id="var-mgr-pin"
                      label={t("approval.pinLabel")}
                      type="password"
                      ltr
                      required
                      data-testid="var-mgr-pin"
                      value={mgrPin}
                      onChange={(e) => setMgrPin(e.target.value)}
                    />
                  </div>
                  <Input
                    id="var-mgr-reason"
                    label={t("approval.reasonLabel")}
                    required
                    data-testid="var-mgr-reason"
                    value={mgrReason}
                    onChange={(e) => setMgrReason(e.target.value)}
                  />
                </div>
              ) : null}

              <div>
                <Button type="submit" variant="primary" data-testid="blind-close-submit-btn">
                  {t("shifts.closeShiftAction")}
                </Button>
              </div>
            </form>
          </section>
        ) : null}

        {perms.has("close_business_day") ? (
          <section className="chk-pane hw-card">
            <div className="hw-card-head">
              <h3 className="hw-subheading">{t("shifts.dayCloseTitle")}</h3>
              <Button
                variant="secondary"
                data-testid="close-business-day-btn"
                onClick={() => void handleCloseBusinessDay()}
              >
                {t("shifts.closeDayAction")} ({bootstrap.businessDate})
              </Button>
            </div>
          </section>
        ) : null}
      </div>

      <aside className="chk-pane hw-preview-col">
        {activeReport ? (
          <div className="chk-form-stack" data-testid="active-shift-report">
            <div className="hw-card-head">
              <h3 className="hw-subheading">
                {activeReport.reportKind === "Z"
                  ? `Z Report ${activeReport.zNumber ?? ""}`
                  : "X Report (Interim)"}
              </h3>
              <Button
                variant="secondary"
                onClick={() =>
                  void handlePrintReport(activeReport.shiftId, activeReport.reportKind)
                }
              >
                Print thermal
              </Button>
            </div>
            <div className="chk-summary-box">
              <div className="chk-total-row">
                <span>Net Sales ({activeReport.saleCount} bills)</span>
                <strong dir="ltr">
                  {formatPkr(Money.fromPaisa(bigintFromWire(activeReport.netSalesPaisa)))}
                </strong>
              </div>
              <div className="chk-total-row">
                <span>Cash Sales</span>
                <span dir="ltr">
                  {formatPkr(Money.fromPaisa(bigintFromWire(activeReport.cashSalesPaisa)))}
                </span>
              </div>
              <div className="chk-total-row">
                <span>Expected Cash</span>
                <strong dir="ltr" data-testid="z-expected-cash">
                  {formatPkr(Money.fromPaisa(bigintFromWire(activeReport.expectedCashPaisa)))}
                </strong>
              </div>
              {activeReport.countedCashPaisa !== null ? (
                <div className="chk-total-row">
                  <span>Counted Cash</span>
                  <strong dir="ltr" data-testid="z-counted-cash">
                    {formatPkr(Money.fromPaisa(bigintFromWire(activeReport.countedCashPaisa)))}
                  </strong>
                </div>
              ) : null}
              {activeReport.variancePaisa !== null ? (
                <div className="chk-total-row">
                  <span>Variance</span>
                  <strong dir="ltr" data-testid="z-variance">
                    {formatPkr(Money.fromPaisa(bigintFromWire(activeReport.variancePaisa)))}
                  </strong>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        <h3 className="hw-subheading" id="z-reports-heading">
          {t("shifts.zReportsTitle")}
        </h3>
        {data && data.zReports.length > 0 ? (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="z-reports-heading"
            className="bo-table-wrapper"
          >
            <table className="bo-table" data-testid="z-reports-table">
              <thead>
                <tr>
                  <th scope="col">Z Number</th>
                  <th scope="col">Date</th>
                  <th scope="col" data-numeric="true">
                    Net Sales
                  </th>
                  <th scope="col" data-numeric="true">
                    Variance
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.zReports.map((z) => (
                  <tr key={z.shiftId} onClick={() => setActiveReport(z)}>
                    <th scope="row">
                      <bdi dir="ltr">{z.zNumber}</bdi>
                    </th>
                    <td>
                      <bdi dir="ltr">{z.businessDate}</bdi>
                    </td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {formatPkr(Money.fromPaisa(bigintFromWire(z.netSalesPaisa)))}
                      </bdi>
                    </td>
                    <td data-numeric="true">
                      <bdi dir="ltr">
                        {z.variancePaisa !== null
                          ? formatPkr(Money.fromPaisa(bigintFromWire(z.variancePaisa)))
                          : "-"}
                      </bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mp-hint">No closed Z reports yet.</p>
        )}
      </aside>
    </main>
  );
}
