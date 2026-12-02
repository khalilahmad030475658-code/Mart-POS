import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
} from "react";
import {
  computeCashRounding,
  formatPkr,
  Money,
  type DigitStyle,
  type GroupingStyle,
} from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Dialog, Input } from "@mart-pos/ui";
import {
  bigintFromWire,
  bigintToWire,
  type CustomerWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";
import { paisaToRupeesInput, parseRupeesToPaisa } from "../lib/money-input.js";
import { cancelPendingDraftSave, type CartLine } from "../store/checkout-store.js";

type TenderMethod = "cash" | "card" | "wallet" | "credit";

interface SplitTenderRow {
  readonly id: string;
  readonly method: TenderMethod;
  readonly amountPaisa: bigint;
  readonly tenderedPaisa: bigint;
  readonly changePaisa: bigint;
  readonly reference: string | null;
}

export interface PaymentDialogProps {
  readonly open: boolean;
  readonly bootstrap: TerminalBootstrapWire;
  readonly draftId: string;
  readonly lines: readonly CartLine[];
  readonly billDiscountPaisa: bigint;
  readonly totalDuePaisa: bigint;
  readonly customer: CustomerWire | null;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onCompleted: (result: {
    readonly saleId: string;
    readonly number: string;
    readonly totalPaisa: bigint;
    readonly tenderedCashPaisa: bigint;
    readonly changeDuePaisa: bigint;
    readonly nextDraftId: string;
    readonly printJobId: string | null;
    readonly printStatus: "PRINTED" | "FAILED" | "QUEUED" | "SKIPPED";
    readonly printError: string | null;
  }) => void;
}

function parseRupeesSafe(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0n;
  try {
    return parseRupeesToPaisa(trimmed);
  } catch {
    return null;
  }
}

export function PaymentDialog({
  open,
  bootstrap,
  draftId,
  lines,
  billDiscountPaisa,
  totalDuePaisa,
  customer,
  grouping,
  numerals,
  t,
  onClose,
  onCompleted,
}: PaymentDialogProps): JSX.Element {
  const [wasOpen, setWasOpen] = useState(false);
  const [method, setMethod] = useState<TenderMethod>("cash");
  const [amountInput, setAmountInput] = useState("");
  const [reference, setReference] = useState("");
  const [splits, setSplits] = useState<readonly SplitTenderRow[]>([]);
  const [applyCashRounding, setApplyCashRounding] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [needsCreditOverride, setNeedsCreditOverride] = useState(false);
  const [mgrLogin, setMgrLogin] = useState("");
  const [mgrPin, setMgrPin] = useState("");
  const [mgrReason, setMgrReason] = useState("");

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMethod("cash");
      setSplits([]);
      setReference("");
      setApplyCashRounding(false);
      setErrorText(null);
      setSubmitting(false);
      setNeedsCreditOverride(false);
      setMgrLogin("");
      setMgrPin("");
      setMgrReason("");
      setAmountInput(paisaToRupeesInput(totalDuePaisa));
    }
  }

  const inFlightRef = useRef(false);
  const amountRef = useRef<HTMLInputElement | null>(null);

  const paidSoFarPaisa = useMemo(
    () => splits.reduce((acc, s) => acc + s.amountPaisa, 0n),
    [splits],
  );

  const cashPortionEstimate = useMemo(() => {
    const existingCash = splits
      .filter((s) => s.method === "cash")
      .reduce((acc, s) => acc + s.amountPaisa, 0n);
    const remainingBeforeRound =
      totalDuePaisa > paidSoFarPaisa ? totalDuePaisa - paidSoFarPaisa : 0n;
    return method === "cash" ? existingCash + remainingBeforeRound : existingCash;
  }, [splits, method, totalDuePaisa, paidSoFarPaisa]);

  const roundingPaisa = useMemo(
    () =>
      applyCashRounding ? computeCashRounding(Money.fromPaisa(cashPortionEstimate)).paisa : 0n,
    [applyCashRounding, cashPortionEstimate],
  );

  const grandTotalPaisa = totalDuePaisa + roundingPaisa;
  const remainingPaisa = grandTotalPaisa > paidSoFarPaisa ? grandTotalPaisa - paidSoFarPaisa : 0n;

  useEffect(() => {
    if (!open) return;
    inFlightRef.current = false;
    amountRef.current?.focus();
    amountRef.current?.select();
  }, [open]);

  const parsedCurrentPaisa = parseRupeesSafe(amountInput);
  const liveChangePaisa =
    method === "cash" && parsedCurrentPaisa !== null && parsedCurrentPaisa > remainingPaisa
      ? parsedCurrentPaisa - remainingPaisa
      : 0n;

  function selectMethod(next: TenderMethod): void {
    setMethod(next);
    setErrorText(null);
    setNeedsCreditOverride(false);
    setAmountInput(paisaToRupeesInput(remainingPaisa));
    setTimeout(() => {
      amountRef.current?.focus();
      amountRef.current?.select();
    }, 0);
  }

  function addCurrentAsSplit(): void {
    setErrorText(null);
    if (parsedCurrentPaisa === null || parsedCurrentPaisa <= 0n) {
      setErrorText(t("error.invalidInput"));
      return;
    }
    if (method === "credit" && !customer) {
      setErrorText(t("payment.creditRequiresCustomer"));
      return;
    }
    const applied = parsedCurrentPaisa > remainingPaisa ? remainingPaisa : parsedCurrentPaisa;
    const change =
      method === "cash" && parsedCurrentPaisa > remainingPaisa
        ? parsedCurrentPaisa - remainingPaisa
        : 0n;
    const nextSplits: SplitTenderRow[] = [
      ...splits,
      {
        id: `sp-${splits.length + 1}`,
        method,
        amountPaisa: applied,
        tenderedPaisa: method === "cash" ? parsedCurrentPaisa : applied,
        changePaisa: change,
        reference: reference.trim() || null,
      },
    ];
    setSplits(nextSplits);
    setReference("");
    const nextRem = grandTotalPaisa - nextSplits.reduce((acc, s) => acc + s.amountPaisa, 0n);
    setAmountInput(paisaToRupeesInput(nextRem > 0n ? nextRem : 0n));
    setTimeout(() => {
      amountRef.current?.focus();
      amountRef.current?.select();
    }, 0);
  }

  async function submitFinalize(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (inFlightRef.current || submitting) return;
    setErrorText(null);

    const allPayments: SplitTenderRow[] = [...splits];
    if (remainingPaisa > 0n) {
      if (parsedCurrentPaisa === null || parsedCurrentPaisa <= 0n) {
        setErrorText(t("error.invalidInput"));
        return;
      }
      if (method === "credit" && !customer) {
        setErrorText(t("payment.creditRequiresCustomer"));
        return;
      }
      if (parsedCurrentPaisa < remainingPaisa) {
        const shortfall = remainingPaisa - parsedCurrentPaisa;
        setErrorText(
          t("payment.insufficientTender", {
            shortfall: formatPkr(Money.fromPaisa(shortfall), { grouping, digits: numerals }),
          }),
        );
        return;
      }
      if (method !== "cash" && parsedCurrentPaisa !== remainingPaisa) {
        setErrorText(t("error.invalidInput"));
        return;
      }
      allPayments.push({
        id: `sp-final`,
        method,
        amountPaisa: remainingPaisa,
        tenderedPaisa: parsedCurrentPaisa,
        changePaisa: method === "cash" ? parsedCurrentPaisa - remainingPaisa : 0n,
        reference: reference.trim() || null,
      });
    }

    const totalCredit = allPayments
      .filter((p) => p.method === "credit")
      .reduce((acc, p) => acc + p.amountPaisa, 0n);

    let creditOverrideAuditId: string | null = null;
    if (totalCredit > 0n) {
      if (!customer) {
        setErrorText(t("payment.creditRequiresCustomer"));
        return;
      }
      const avail = bigintFromWire(customer.availableCreditPaisa);
      if (totalCredit > avail) {
        if (!needsCreditOverride) {
          setNeedsCreditOverride(true);
          setErrorText(
            t("payment.creditOverLimit", {
              name: customer.name,
              available: formatPkr(Money.fromPaisa(avail), { grouping, digits: numerals }),
            }),
          );
          return;
        }
        if (!mgrLogin.trim() || !/^\d{4,8}$/.test(mgrPin.trim()) || !mgrReason.trim()) {
          setErrorText(t("error.invalidInput"));
          return;
        }
      }
    }

    inFlightRef.current = true;
    cancelPendingDraftSave();
    setSubmitting(true);
    try {
      const api = getTerminalApi();
      if (needsCreditOverride && totalCredit > 0n && customer) {
        const approved = await api.verifyManagerApproval({
          requesterUserId: bootstrap.cashier.userId,
          approverLogin: mgrLogin.trim(),
          approverPin: mgrPin.trim(),
          requiredPermission: "credit_override",
          action: "CREDIT_LIMIT_OVERRIDE",
          entity: "customer",
          entityId: customer.id,
          reason: mgrReason.trim(),
        });
        creditOverrideAuditId = approved.auditId;
      }

      const res = await api.finalizeBill({
        draftId,
        shiftId: bootstrap.shift.id,
        cashierId: bootstrap.cashier.userId,
        customerId: customer?.id ?? null,
        billDiscountPaisa: bigintToWire(billDiscountPaisa),
        applyCashRounding,
        creditOverrideAuditId,
        lines: lines.map((l) => ({
          itemId: l.itemId,
          unitId: l.unitId,
          batchId: l.batchId,
          qtyMilli: bigintToWire(l.qtyMilli),
          unitPricePaisa: bigintToWire(l.unitPricePaisa),
          lineDiscountPaisa: bigintToWire(l.lineDiscountPaisa),
        })),
        payments: allPayments.map((p) => ({
          method: p.method,
          amountPaisa: bigintToWire(p.amountPaisa),
          tenderedPaisa: bigintToWire(p.tenderedPaisa),
          changePaisa: bigintToWire(p.changePaisa),
          reference: p.reference,
        })),
      });

      const tenderedCash = allPayments
        .filter((p) => p.method === "cash")
        .reduce((acc, p) => acc + p.tenderedPaisa, 0n);
      const changeDue = allPayments.reduce((acc, p) => acc + p.changePaisa, 0n);

      onCompleted({
        saleId: res.id,
        number: res.number,
        totalPaisa: bigintFromWire(res.totalPaisa),
        tenderedCashPaisa: tenderedCash,
        changeDuePaisa: changeDue,
        nextDraftId: res.nextDraftId,
        printJobId: res.printJobId ?? null,
        printStatus: res.printStatus ?? "SKIPPED",
        printError: res.printError ?? null,
      });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : t("error.serviceUnavailable");
      setErrorText(msg);
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.altKey) {
      if (event.key === "1") {
        event.preventDefault();
        selectMethod("cash");
      } else if (event.key === "2") {
        event.preventDefault();
        selectMethod("card");
      } else if (event.key === "3") {
        event.preventDefault();
        selectMethod("wallet");
      } else if (event.key === "4") {
        event.preventDefault();
        selectMethod("credit");
      } else if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        addCurrentAsSplit();
      }
    }
  }

  return (
    <Dialog open={open} title={t("payment.title")} wide hideFooter onClose={onClose}>
      <form
        className="chk-form-stack"
        data-testid="payment-dialog-form"
        onSubmit={(e) => void submitFinalize(e)}
        onKeyDown={handleDialogKeyDown}
      >
        <div className="chk-summary-box">
          <div className="chk-total-row">
            <span>{t("payment.dueAmount")}</span>
            <span className="chk-summary-big" dir="ltr" data-testid="payment-due-amount">
              {formatPkr(Money.fromPaisa(grandTotalPaisa), { grouping, digits: numerals })}
            </span>
          </div>
          {splits.length > 0 ? (
            <div className="chk-total-row">
              <span>{t("payment.remaining")}</span>
              <span className="chk-total-row-val" dir="ltr">
                {formatPkr(Money.fromPaisa(remainingPaisa), { grouping, digits: numerals })}
              </span>
            </div>
          ) : null}
          {liveChangePaisa > 0n ? (
            <div className="chk-total-row">
              <span>{t("payment.changeDue")}</span>
              <span className="chk-summary-big" dir="ltr" data-testid="payment-live-change">
                {formatPkr(Money.fromPaisa(liveChangePaisa), { grouping, digits: numerals })}
              </span>
            </div>
          ) : null}
        </div>

        <div className="chk-method-row">
          <Button
            variant={method === "cash" ? "primary" : "secondary"}
            shortcut="Alt+1"
            onClick={() => selectMethod("cash")}
          >
            {t("payment.methodCash")}
          </Button>
          <Button
            variant={method === "card" ? "primary" : "secondary"}
            shortcut="Alt+2"
            onClick={() => selectMethod("card")}
          >
            {t("payment.methodCard")}
          </Button>
          <Button
            variant={method === "wallet" ? "primary" : "secondary"}
            shortcut="Alt+3"
            onClick={() => selectMethod("wallet")}
          >
            {t("payment.methodWallet")}
          </Button>
          <Button
            variant={method === "credit" ? "primary" : "secondary"}
            shortcut="Alt+4"
            onClick={() => selectMethod("credit")}
          >
            {t("payment.methodCredit")}
          </Button>
        </div>

        {splits.length > 0 ? (
          <ul className="chk-split-list" aria-label={t("payment.splitLines")}>
            {splits.map((sp) => (
              <li key={sp.id} className="chk-split-item">
                <span>
                  {sp.method.toUpperCase()}
                  {sp.reference ? ` (${sp.reference})` : ""}
                </span>
                <span className="mp-tabular" dir="ltr">
                  {formatPkr(Money.fromPaisa(sp.amountPaisa), { grouping, digits: numerals })}
                </span>
                <Button
                  variant="secondary"
                  onClick={() => setSplits((prev) => prev.filter((x) => x.id !== sp.id))}
                >
                  {t("action.remove")}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="chk-form-row">
          <Input
            id="payment-amount-input"
            inputRef={amountRef}
            autoFocus
            label={method === "cash" ? t("payment.tenderedLabel") : t("payment.amountLabel")}
            numeric
            value={amountInput}
            data-testid="payment-amount-input"
            onChange={(e) => setAmountInput(e.target.value)}
          />
          {method === "card" || method === "wallet" ? (
            <Input
              id="payment-ref-input"
              label={t("payment.referenceLabel")}
              ltr
              value={reference}
              data-testid="payment-ref-input"
              onChange={(e) => setReference(e.target.value)}
            />
          ) : (
            <div className="chk-method-row" style={{ alignItems: "flex-end" }}>
              <Button
                variant="secondary"
                onClick={() => setAmountInput(paisaToRupeesInput(remainingPaisa))}
              >
                {t("payment.exactCash")}
              </Button>
              <Button variant="secondary" onClick={() => setAmountInput("1000")}>
                Rs 1,000
              </Button>
              <Button variant="secondary" onClick={() => setAmountInput("5000")}>
                Rs 5,000
              </Button>
            </div>
          )}
        </div>

        <label className="chk-checkbox-row">
          <input
            type="checkbox"
            checked={applyCashRounding}
            onChange={(e) => setApplyCashRounding(e.target.checked)}
          />
          <span>{t("payment.applyRounding")}</span>
        </label>

        {needsCreditOverride ? (
          <div className="chk-summary-box">
            <div className="chk-form-row">
              <Input
                id="credit-mgr-login"
                label={t("approval.loginLabel")}
                ltr
                value={mgrLogin}
                onChange={(e) => setMgrLogin(e.target.value)}
              />
              <Input
                id="credit-mgr-pin"
                label={t("approval.pinLabel")}
                type="password"
                ltr
                value={mgrPin}
                onChange={(e) => setMgrPin(e.target.value)}
              />
            </div>
            <Input
              id="credit-mgr-reason"
              label={t("approval.reasonLabel")}
              value={mgrReason}
              onChange={(e) => setMgrReason(e.target.value)}
            />
          </div>
        ) : null}

        {errorText ? <Banner tone="danger" title={errorText} /> : null}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button variant="secondary" shortcut="Alt+S" onClick={addCurrentAsSplit}>
            {t("payment.addSplit")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            shortcut="Enter"
            disabled={submitting}
            data-testid="confirm-pay-btn"
          >
            {submitting ? t("payment.processing") : t("payment.confirmPay")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
