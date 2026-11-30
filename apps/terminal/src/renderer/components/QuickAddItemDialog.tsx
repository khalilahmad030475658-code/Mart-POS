import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import type { Translator } from "@mart-pos/i18n";
import { Banner, Button, Dialog, Input } from "@mart-pos/ui";
import {
  bigintToWire,
  type CatalogItemWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";
import { parseRupeesToPaisa } from "../lib/money-input.js";

export interface QuickAddItemDialogProps {
  readonly open: boolean;
  readonly barcode: string;
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onCreated: (item: CatalogItemWire) => void;
}

export function QuickAddItemDialog({
  open,
  barcode,
  bootstrap,
  t,
  onClose,
  onCreated,
}: QuickAddItemDialogProps): JSX.Element {
  const [nameEn, setNameEn] = useState("");
  const [nameUr, setNameUr] = useState("");
  const [baseUnit, setBaseUnit] = useState("pcs");
  const [priceInput, setPriceInput] = useState("");
  const [taxCode, setTaxCode] = useState(bootstrap.taxCodes[0]?.code ?? "EXEMPT");
  const [mgrLogin, setMgrLogin] = useState("");
  const [mgrPin, setMgrPin] = useState("");
  const [mgrReason, setMgrReason] = useState("New item at counter");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement | null>(null);
  const hasDirectPerm = bootstrap.cashier.permissions.includes("edit_items");

  useEffect(() => {
    if (!open) return;
    setNameEn("");
    setNameUr("");
    setBaseUnit("pcs");
    setPriceInput("");
    setTaxCode(
      bootstrap.taxCodes.find((tc) => tc.code === "EXEMPT")?.code ??
        bootstrap.taxCodes[0]?.code ??
        "EXEMPT",
    );
    setMgrLogin("");
    setMgrPin("");
    setMgrReason("New item at counter");
    setErrorText(null);
    setSubmitting(false);
    setTimeout(() => {
      nameRef.current?.focus();
    }, 0);
  }, [open, barcode, bootstrap.taxCodes]);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrorText(null);
    let pricePaisa: bigint;
    try {
      pricePaisa = parseRupeesToPaisa(priceInput.trim());
    } catch {
      setErrorText(t("error.invalidInput"));
      return;
    }

    if (!nameEn.trim() || !baseUnit.trim()) {
      setErrorText(t("error.invalidInput"));
      return;
    }

    if (!hasDirectPerm) {
      if (!mgrLogin.trim() || !/^\d{4,8}$/.test(mgrPin.trim()) || !mgrReason.trim()) {
        setErrorText(t("error.permissionDenied"));
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await getTerminalApi().quickAddItem({
        requesterUserId: bootstrap.cashier.userId,
        barcode,
        nameEn: nameEn.trim(),
        nameUr: nameUr.trim(),
        baseUnit: baseUnit.trim(),
        taxCode,
        pricePaisa: bigintToWire(pricePaisa),
        priceIncludesTax: true,
        ...(!hasDirectPerm
          ? {
              managerApproval: {
                approverLogin: mgrLogin.trim(),
                approverPin: mgrPin.trim(),
                reason: mgrReason.trim(),
              },
            }
          : {}),
      });
      onCreated(res.item);
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"));
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      title={t("quickAdd.title")}
      description={t("quickAdd.description")}
      wide
      hideFooter
      onClose={onClose}
    >
      <form
        className="chk-form-stack"
        data-testid="quick-add-form"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <Input
          id="qa-barcode"
          label={t("quickAdd.barcodeLabel")}
          ltr
          tabIndex={-1}
          value={barcode}
          readOnly
        />

        <div className="chk-form-row">
          <Input
            id="qa-name-en"
            inputRef={nameRef}
            autoFocus
            label={t("quickAdd.nameEnLabel")}
            value={nameEn}
            data-testid="qa-name-en-input"
            onChange={(e) => setNameEn(e.target.value)}
          />
          <Input
            id="qa-name-ur"
            label={t("quickAdd.nameUrLabel")}
            value={nameUr}
            data-testid="qa-name-ur-input"
            onChange={(e) => setNameUr(e.target.value)}
          />
        </div>

        <div className="chk-form-row">
          <Input
            id="qa-price"
            label={t("quickAdd.priceLabel")}
            numeric
            value={priceInput}
            data-testid="qa-price-input"
            onChange={(e) => setPriceInput(e.target.value)}
          />
          <Input
            id="qa-unit"
            label={t("quickAdd.unitLabel")}
            value={baseUnit}
            data-testid="qa-unit-input"
            onChange={(e) => setBaseUnit(e.target.value)}
          />
        </div>

        <div className="mp-field">
          <label className="mp-label" htmlFor="qa-tax-code">
            {t("quickAdd.taxCodeLabel")}
          </label>
          <select
            id="qa-tax-code"
            className="chk-select"
            value={taxCode}
            onChange={(e) => setTaxCode(e.target.value)}
          >
            {bootstrap.taxCodes.map((tc) => (
              <option key={tc.code} value={tc.code}>
                {tc.label} ({tc.code})
              </option>
            ))}
          </select>
        </div>

        {!hasDirectPerm ? (
          <div className="chk-summary-box" data-testid="qa-manager-approval">
            <div className="mp-hint">
              {t("approval.description", { action: t("quickAdd.title") })}
            </div>
            <div className="chk-form-row">
              <Input
                id="qa-mgr-login"
                label={t("approval.loginLabel")}
                ltr
                value={mgrLogin}
                data-testid="qa-mgr-login-input"
                onChange={(e) => setMgrLogin(e.target.value)}
              />
              <Input
                id="qa-mgr-pin"
                label={t("approval.pinLabel")}
                type="password"
                ltr
                value={mgrPin}
                data-testid="qa-mgr-pin-input"
                onChange={(e) => setMgrPin(e.target.value)}
              />
            </div>
            <Input
              id="qa-mgr-reason"
              label={t("approval.reasonLabel")}
              value={mgrReason}
              data-testid="qa-mgr-reason-input"
              onChange={(e) => setMgrReason(e.target.value)}
            />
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
            data-testid="qa-submit-btn"
          >
            {t("quickAdd.saveAndAdd")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
