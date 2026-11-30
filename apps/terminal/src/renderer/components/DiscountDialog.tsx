import { useEffect, useRef, useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import {
  divRoundHalfUp,
  formatPkr,
  Money,
  type DigitStyle,
  type GroupingStyle,
} from "@mart-pos/domain";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Dialog, Input } from "@mart-pos/ui";
import { bigintFromWire, type TerminalBootstrapWire } from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";
import { parseRupeesToPaisa } from "../lib/money-input.js";
import type { CartLine } from "../store/checkout-store.js";

export interface DiscountDialogProps {
  readonly open: boolean;
  readonly bootstrap: TerminalBootstrapWire;
  readonly draftId: string;
  readonly selectedLine: CartLine | null;
  readonly selectedLineGrossPaisa: bigint;
  readonly billSubtotalAfterLineDiscPaisa: bigint;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onApplyLine: (lineId: string, discountPaisa: bigint) => void;
  readonly onApplyBill: (discountPaisa: bigint) => void;
}

export function DiscountDialog({
  open,
  bootstrap,
  draftId,
  selectedLine,
  selectedLineGrossPaisa,
  billSubtotalAfterLineDiscPaisa,
  grouping,
  numerals,
  t,
  onClose,
  onApplyLine,
  onApplyBill,
}: DiscountDialogProps): JSX.Element {
  const [scope, setScope] = useState<"line" | "bill">(selectedLine ? "line" : "bill");
  const [mode, setMode] = useState<"amount" | "percent">("amount");
  const [valueInput, setValueInput] = useState("");
  const [reason, setReason] = useState("Customer discount");
  const [mgrLogin, setMgrLogin] = useState("");
  const [mgrPin, setMgrPin] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const valRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setScope(selectedLine ? "line" : "bill");
    setMode("amount");
    setValueInput("");
    setReason("Customer discount");
    setMgrLogin("");
    setMgrPin("");
    setErrorText(null);
    setSubmitting(false);
    setTimeout(() => {
      valRef.current?.focus();
    }, 0);
  }, [open, selectedLine]);

  const capBp = bigintFromWire(bootstrap.cashierDiscountCapBp);
  const capPaisa = bigintFromWire(bootstrap.cashierDiscountCapPaisa);
  const hasUnlimited = bootstrap.cashier.permissions.includes("discount_unlimited");
  const hasBasePerm = bootstrap.cashier.permissions.includes(
    scope === "line" ? "discount_line" : "discount_bill",
  );

  const basePaisa = scope === "line" ? selectedLineGrossPaisa : billSubtotalAfterLineDiscPaisa;

  function computeDiscountPaisa(): bigint | null {
    const trimmed = valueInput.trim();
    if (!trimmed) return 0n;
    try {
      if (mode === "amount") {
        return parseRupeesToPaisa(trimmed);
      }
      // Percent with up to 2 decimal places converted strictly to integer basis points (100% = 10000 bp)
      const bp = parseRupeesToPaisa(trimmed);
      if (bp < 0n || bp > 10_000n) return null;
      return divRoundHalfUp(basePaisa * bp, 10_000n);
    } catch {
      return null;
    }
  }

  const computedDiscount = computeDiscountPaisa();
  const maxAllowedByPercent = divRoundHalfUp(basePaisa * capBp, 10_000n);
  const needsApproval =
    !hasBasePerm ||
    (!hasUnlimited &&
      computedDiscount !== null &&
      (computedDiscount > capPaisa || computedDiscount > maxAllowedByPercent));

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrorText(null);
    if (scope === "line" && !selectedLine) {
      setErrorText(t("discount.noLineSelected"));
      return;
    }
    if (computedDiscount === null || computedDiscount < 0n || computedDiscount > basePaisa) {
      setErrorText(t("error.invalidInput"));
      return;
    }
    if (!reason.trim()) {
      setErrorText(t("error.invalidInput"));
      return;
    }

    if (needsApproval) {
      if (!mgrLogin.trim() || !/^\d{4,8}$/.test(mgrPin.trim())) {
        setErrorText(t("error.permissionDenied"));
        return;
      }
      setSubmitting(true);
      try {
        await getTerminalApi().verifyManagerApproval({
          requesterUserId: bootstrap.cashier.userId,
          approverLogin: mgrLogin.trim(),
          approverPin: mgrPin.trim(),
          requiredPermission: "discount_unlimited",
          action: scope === "line" ? "DISCOUNT_LINE_OVERRIDE" : "DISCOUNT_BILL_OVERRIDE",
          entity: "sale_draft",
          entityId: draftId,
          reason: reason.trim(),
        });
      } catch (err) {
        setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
    }

    if (scope === "line" && selectedLine) {
      onApplyLine(selectedLine.lineId, computedDiscount);
    } else {
      onApplyBill(computedDiscount);
    }
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.altKey) {
      if (event.key === "1") {
        event.preventDefault();
        setScope("line");
      } else if (event.key === "2") {
        event.preventDefault();
        setScope("bill");
      } else if (event.key.toLowerCase() === "a") {
        event.preventDefault();
        setMode("amount");
      } else if (event.key.toLowerCase() === "p") {
        event.preventDefault();
        setMode("percent");
      }
    }
  }

  return (
    <Dialog open={open} title={t("discount.title")} hideFooter onClose={onClose}>
      <form
        className="chk-form-stack"
        data-testid="discount-dialog-form"
        onSubmit={(e) => void handleSubmit(e)}
        onKeyDown={handleKeyDown}
      >
        <div className="chk-method-row">
          <Button
            variant={scope === "line" ? "primary" : "secondary"}
            shortcut="Alt+1"
            disabled={!selectedLine}
            data-testid="discount-scope-line"
            onClick={() => setScope("line")}
          >
            {t("discount.scopeLine")}
          </Button>
          <Button
            variant={scope === "bill" ? "primary" : "secondary"}
            shortcut="Alt+2"
            data-testid="discount-scope-bill"
            onClick={() => setScope("bill")}
          >
            {t("discount.scopeBill")}
          </Button>
        </div>

        <div className="chk-method-row">
          <Button
            variant={mode === "amount" ? "primary" : "secondary"}
            shortcut="Alt+A"
            onClick={() => setMode("amount")}
          >
            {t("discount.modeAmount")}
          </Button>
          <Button
            variant={mode === "percent" ? "primary" : "secondary"}
            shortcut="Alt+P"
            onClick={() => setMode("percent")}
          >
            {t("discount.modePercent")}
          </Button>
        </div>

        <Input
          id="discount-value-input"
          inputRef={valRef}
          autoFocus
          label={t("discount.valueLabel")}
          numeric
          value={valueInput}
          data-testid="discount-value-input"
          hint={t("discount.capNotice", {
            maxPercent: Number(capBp) / 100,
            maxAmount: formatPkr(Money.fromPaisa(capPaisa), { grouping, digits: numerals }),
          })}
          onChange={(e) => setValueInput(e.target.value)}
        />

        <Input
          id="discount-reason-input"
          label={t("discount.reasonLabel")}
          value={reason}
          data-testid="discount-reason-input"
          onChange={(e) => setReason(e.target.value)}
        />

        {needsApproval ? (
          <div className="chk-summary-box" data-testid="discount-manager-approval">
            <div className="mp-hint">
              {t("approval.description", {
                action: scope === "line" ? t("discount.scopeLine") : t("discount.scopeBill"),
              })}
            </div>
            <div className="chk-form-row">
              <Input
                id="discount-mgr-login"
                label={t("approval.loginLabel")}
                ltr
                value={mgrLogin}
                data-testid="discount-mgr-login"
                onChange={(e) => setMgrLogin(e.target.value)}
              />
              <Input
                id="discount-mgr-pin"
                label={t("approval.pinLabel")}
                type="password"
                ltr
                value={mgrPin}
                data-testid="discount-mgr-pin"
                onChange={(e) => setMgrPin(e.target.value)}
              />
            </div>
          </div>
        ) : null}

        {errorText ? <Banner tone="danger" title={errorText} /> : null}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            shortcut="Enter"
            disabled={submitting}
            data-testid="discount-apply-btn"
          >
            {t("action.apply")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
