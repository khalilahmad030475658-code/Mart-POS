import { useEffect, useRef, useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import {
  formatPkr,
  formatQuantity,
  Money,
  Quantity,
  type DigitStyle,
  type GroupingStyle,
} from "@mart-pos/domain";
import type { LocaleCode, Translator } from "@mart-pos/i18n";
import { Banner, Button, Dialog, Input, type DensityMode } from "@mart-pos/ui";
import {
  bigintFromWire,
  type CatalogItemWire,
  type CustomerWire,
  type HeldBillSummaryWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "../lib/api-client.js";
import { paisaToRupeesInput, parseRupeesToPaisa } from "../lib/money-input.js";
import type { CartLine } from "../store/checkout-store.js";

/* --- Customer Dialog (F3) --- */
export function CustomerDialog({
  open,
  grouping,
  numerals,
  t,
  onClose,
  onSelectCustomer,
}: {
  readonly open: boolean;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onSelectCustomer: (customer: CustomerWire | null) => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly CustomerWire[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    void getTerminalApi()
      .searchCustomers("")
      .then((list) => setResults(list));
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  async function handleQueryChange(next: string): Promise<void> {
    setQuery(next);
    setActiveIdx(0);
    const list = await getTerminalApi().searchCustomers(next);
    setResults(list);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = results[activeIdx];
      if (chosen) {
        onSelectCustomer(chosen);
        onClose();
      }
    } else if (event.altKey && event.key.toLowerCase() === "w") {
      event.preventDefault();
      onSelectCustomer(null);
      onClose();
    }
  }

  return (
    <Dialog open={open} title={t("customer.title")} wide hideFooter onClose={onClose}>
      <div className="chk-form-stack" onKeyDown={handleKeyDown} data-testid="customer-dialog">
        <Input
          id="customer-search-input"
          inputRef={inputRef}
          label={t("customer.searchLabel")}
          placeholder={t("customer.searchPlaceholder")}
          value={query}
          data-testid="customer-search-input"
          onChange={(e) => void handleQueryChange(e.target.value)}
        />

        {results.length === 0 ? (
          <p className="mp-hint">{t("customer.noMatches")}</p>
        ) : (
          <ul className="chk-search-list" role="listbox" style={{ maxBlockSize: "240px" }}>
            {results.map((cust, idx) => (
              <li
                key={cust.id}
                role="option"
                aria-selected={idx === activeIdx}
                className="chk-search-row"
                data-active={idx === activeIdx ? "true" : undefined}
                onClick={() => {
                  onSelectCustomer(cust);
                  onClose();
                }}
              >
                <div>
                  <div className="chk-search-name">{cust.name}</div>
                  <div className="chk-search-sub" dir="ltr">
                    {cust.phone ?? ""}
                  </div>
                </div>
                <span className="chk-search-sub">
                  {t("checkout.customerKhata", {
                    balance: formatPkr(Money.fromPaisa(bigintFromWire(cust.balancePaisa)), {
                      grouping,
                      digits: numerals,
                    }),
                    limit: formatPkr(Money.fromPaisa(bigintFromWire(cust.creditLimitPaisa)), {
                      grouping,
                      digits: numerals,
                    }),
                  })}
                </span>
                <span />
              </li>
            ))}
          </ul>
        )}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="secondary"
            shortcut="Alt+W"
            onClick={() => {
              onSelectCustomer(null);
              onClose();
            }}
          >
            {t("customer.useWalkIn")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/* --- Recall Held Bill Dialog (F5) --- */
export function RecallBillDialog({
  open,
  heldBills,
  grouping,
  numerals,
  t,
  onClose,
  onRecall,
}: {
  readonly open: boolean;
  readonly heldBills: readonly HeldBillSummaryWire[];
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onRecall: (draftId: string) => void;
}): JSX.Element {
  const [activeIdx, setActiveIdx] = useState(0);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveIdx(0);
    setTimeout(() => listRef.current?.focus(), 0);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLUListElement>): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIdx((i) => Math.min(heldBills.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = heldBills[activeIdx];
      if (target) {
        onRecall(target.draftId);
      }
    }
  }

  return (
    <Dialog open={open} title={t("recall.title")} wide hideFooter onClose={onClose}>
      <div className="chk-form-stack" data-testid="recall-dialog">
        {heldBills.length === 0 ? (
          <p className="mp-hint">{t("recall.empty")}</p>
        ) : (
          <ul
            ref={listRef}
            tabIndex={0}
            className="chk-search-list"
            role="listbox"
            aria-label={t("recall.title")}
            style={{ maxBlockSize: "280px" }}
            onKeyDown={handleKeyDown}
          >
            {heldBills.map((hb, idx) => {
              const mins = Math.floor(hb.ageSeconds / 60);
              const ageText = t("recall.ageMinutes", { minutes: mins });
              return (
                <li
                  key={hb.draftId}
                  role="option"
                  aria-selected={idx === activeIdx}
                  className="chk-search-row"
                  data-active={idx === activeIdx ? "true" : undefined}
                  data-testid={`held-bill-row-${idx}`}
                  onClick={() => onRecall(hb.draftId)}
                >
                  <div>
                    <div className="chk-search-name">
                      {hb.customerName ?? hb.note ?? t("checkout.walkInCustomer")}
                    </div>
                    <div className="chk-search-sub">
                      {t("recall.billMeta", { lineCount: hb.lineCount, age: ageText })}
                    </div>
                  </div>
                  <span className="chk-search-price mp-tabular" dir="ltr">
                    {formatPkr(Money.fromPaisa(bigintFromWire(hb.totalPaisa)), {
                      grouping,
                      digits: numerals,
                    })}
                  </span>
                  <span />
                </li>
              );
            })}
          </ul>
        )}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          {heldBills[activeIdx] ? (
            <Button
              variant="primary"
              shortcut="Enter"
              onClick={() => {
                const chosen = heldBills[activeIdx];
                if (chosen) onRecall(chosen.draftId);
              }}
            >
              {t("recall.selectAction")}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/* --- Price Check Dialog (F7, no line added) --- */
export function PriceCheckDialog({
  open,
  grouping,
  numerals,
  t,
  onClose,
}: {
  readonly open: boolean;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onClose: () => void;
}): JSX.Element {
  const [code, setCode] = useState("");
  const [result, setResult] = useState<CatalogItemWire | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode("");
    setResult(null);
    setNotFoundCode(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  async function handleLookup(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) return;
    const res = await getTerminalApi().lookupBarcode(trimmed);
    if (res.kind === "found") {
      setResult(res.item);
      setNotFoundCode(null);
    } else {
      setResult(null);
      setNotFoundCode(trimmed);
    }
    setCode("");
    inputRef.current?.focus();
  }

  return (
    <Dialog open={open} title={t("priceCheck.title")} hideFooter onClose={onClose}>
      <form className="chk-form-stack" onSubmit={(e) => void handleLookup(e)}>
        <Input
          id="price-check-input"
          inputRef={inputRef}
          label={t("priceCheck.inputLabel")}
          ltr
          value={code}
          data-testid="price-check-input"
          onChange={(e) => setCode(e.target.value)}
        />

        {result ? (
          <div className="chk-summary-box" data-testid="price-check-result">
            <div className="chk-search-name">{result.item.nameEn}</div>
            {result.item.nameUr ? <div>{result.item.nameUr}</div> : null}
            <div className="chk-summary-big" dir="ltr">
              {formatPkr(Money.fromPaisa(bigintFromWire(result.effectivePricePaisa)), {
                grouping,
                digits: numerals,
              })}{" "}
              / {result.unit.unitName}
            </div>
            <div className="mp-hint">
              {t("checkout.stockShort", {
                qty: formatQuantity(Quantity.fromMilli(bigintFromWire(result.stockOnHandMilli))),
              })}
            </div>
          </div>
        ) : null}

        {notFoundCode ? (
          <Banner tone="warning" title={t("priceCheck.notFound", { barcode: notFoundCode })} />
        ) : null}

        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.close")}
          </Button>
          <Button type="submit" variant="primary" shortcut="Enter">
            {t("fkey.priceCheck")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* --- Help & Shortcut Map Dialog (F1) --- */
export function HelpShortcutsDialog({
  open,
  t,
  onClose,
}: {
  readonly open: boolean;
  readonly t: Translator;
  readonly onClose: () => void;
}): JSX.Element {
  const rows: readonly [string, string][] = [
    ["F1", t("fkey.help")],
    ["F2", t("fkey.find")],
    ["F3", t("fkey.customer")],
    ["F4", t("fkey.hold")],
    ["F5", t("fkey.recall")],
    ["F6", t("fkey.discount")],
    ["F7", t("fkey.priceCheck")],
    ["F8", t("fkey.return")],
    ["F9", t("checkout.pay")],
    ["F10", t("fkey.manager")],
    ["F12", t("fkey.drawer")],
    ["3* + scan", t("checkout.scanHint")],
    ["+ / - / Delete", `${t("checkout.colQty")} / ${t("action.remove")}`],
    ["Alt+L", `${t("topbar.switchToEnglish")} / ${t("topbar.switchToUrdu")}`],
    ["Ctrl+P", t("fkey.reprint")],
  ];

  return (
    <Dialog open={open} title={t("help.title")} wide hideFooter onClose={onClose}>
      <table className="chk-shortcut-table">
        <tbody>
          {rows.map(([key, desc]) => (
            <tr key={key}>
              <td dir="ltr" style={{ fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                {key}
              </td>
              <td>{desc}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mp-dialog-actions">
        <Button variant="primary" shortcut="Esc" autoFocus onClick={onClose}>
          {t("action.close")}
        </Button>
      </div>
    </Dialog>
  );
}

/* --- Manager Menu Dialog (F10) --- */
export function ManagerMenuDialog({
  open,
  hasSelectedLine,
  grouping,
  numerals,
  density,
  t,
  onClose,
  onOpenPriceOverride,
  onSetGrouping,
  onSetNumerals,
  onSetDensity,
}: {
  readonly open: boolean;
  readonly hasSelectedLine: boolean;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly density: DensityMode;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onOpenPriceOverride: () => void;
  readonly onSetGrouping: (g: GroupingStyle) => void;
  readonly onSetNumerals: (n: DigitStyle) => void;
  readonly onSetDensity: (d: DensityMode) => void;
}): JSX.Element {
  return (
    <Dialog open={open} title={t("manager.title")} wide hideFooter onClose={onClose}>
      <div className="chk-form-stack">
        <Button variant="secondary" disabled={!hasSelectedLine} onClick={onOpenPriceOverride}>
          {t("manager.priceOverride")}
        </Button>

        <div className="mp-field">
          <span className="mp-label">{t("manager.groupingLabel")}</span>
          <div className="chk-method-row">
            <Button
              variant={grouping === "international" ? "primary" : "secondary"}
              onClick={() => onSetGrouping("international")}
            >
              {t("manager.groupingInternational")}
            </Button>
            <Button
              variant={grouping === "south-asian" ? "primary" : "secondary"}
              onClick={() => onSetGrouping("south-asian")}
            >
              {t("manager.groupingSouthAsian")}
            </Button>
          </div>
        </div>

        <div className="mp-field">
          <span className="mp-label">{t("manager.numeralsLabel")}</span>
          <div className="chk-method-row">
            <Button
              variant={numerals === "latin" ? "primary" : "secondary"}
              onClick={() => onSetNumerals("latin")}
            >
              {t("manager.numeralsLatin")}
            </Button>
            <Button
              variant={numerals === "arabic-indic" ? "primary" : "secondary"}
              onClick={() => onSetNumerals("arabic-indic")}
            >
              {t("manager.numeralsUrdu")}
            </Button>
          </div>
        </div>

        <div className="mp-field">
          <span className="mp-label">{t("manager.densityLabel")}</span>
          <div className="chk-method-row">
            <Button
              variant={density === "comfortable" ? "primary" : "secondary"}
              onClick={() => onSetDensity("comfortable")}
            >
              {t("manager.densityComfortable")}
            </Button>
            <Button
              variant={density === "compact" ? "primary" : "secondary"}
              onClick={() => onSetDensity("compact")}
            >
              {t("manager.densityCompact")}
            </Button>
            <Button
              variant={density === "touch" ? "primary" : "secondary"}
              onClick={() => onSetDensity("touch")}
            >
              {t("manager.densityTouch")}
            </Button>
          </div>
        </div>

        <div className="mp-dialog-actions">
          <Button variant="primary" shortcut="Esc" autoFocus onClick={onClose}>
            {t("action.close")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/* --- Price Override Dialog (permissioned + reason) --- */
export function PriceOverrideDialog({
  open,
  bootstrap,
  line,
  t,
  onClose,
  onApply,
}: {
  readonly open: boolean;
  readonly bootstrap: TerminalBootstrapWire;
  readonly line: CartLine | null;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onApply: (lineId: string, newPricePaisa: bigint, reason: string) => void;
}): JSX.Element {
  const [priceInput, setPriceInput] = useState("");
  const [reason, setReason] = useState("");
  const [mgrLogin, setMgrLogin] = useState("");
  const [mgrPin, setMgrPin] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const priceRef = useRef<HTMLInputElement | null>(null);
  const hasPerm = bootstrap.cashier.permissions.includes("price_override");

  useEffect(() => {
    if (!open || !line) return;
    setPriceInput(paisaToRupeesInput(line.unitPricePaisa));
    setReason("");
    setMgrLogin("");
    setMgrPin("");
    setErrorText(null);
    setTimeout(() => {
      priceRef.current?.focus();
      priceRef.current?.select();
    }, 0);
  }, [open, line]);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!line) return;
    setErrorText(null);
    let newPrice: bigint;
    try {
      newPrice = parseRupeesToPaisa(priceInput.trim());
    } catch {
      setErrorText(t("error.invalidInput"));
      return;
    }
    if (!reason.trim()) {
      setErrorText(t("error.invalidInput"));
      return;
    }
    if (!hasPerm) {
      try {
        await getTerminalApi().verifyManagerApproval({
          requesterUserId: bootstrap.cashier.userId,
          approverLogin: mgrLogin.trim(),
          approverPin: mgrPin.trim(),
          requiredPermission: "price_override",
          action: "PRICE_OVERRIDE",
          entity: "item",
          entityId: line.itemId,
          reason: reason.trim(),
        });
      } catch (err) {
        setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
        return;
      }
    }
    onApply(line.lineId, newPrice, reason.trim());
    onClose();
  }

  return (
    <Dialog open={open} title={t("priceOverride.title")} hideFooter onClose={onClose}>
      <form className="chk-form-stack" onSubmit={(e) => void handleSubmit(e)}>
        <Input
          id="override-price-input"
          inputRef={priceRef}
          label={t("priceOverride.newPriceLabel")}
          numeric
          value={priceInput}
          onChange={(e) => setPriceInput(e.target.value)}
        />
        <Input
          id="override-reason-input"
          label={t("approval.reasonLabel")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {!hasPerm ? (
          <div className="chk-form-row">
            <Input
              id="override-mgr-login"
              label={t("approval.loginLabel")}
              ltr
              value={mgrLogin}
              onChange={(e) => setMgrLogin(e.target.value)}
            />
            <Input
              id="override-mgr-pin"
              label={t("approval.pinLabel")}
              type="password"
              ltr
              value={mgrPin}
              onChange={(e) => setMgrPin(e.target.value)}
            />
          </div>
        ) : null}
        {errorText ? <Banner tone="danger" title={errorText} /> : null}
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" variant="primary" shortcut="Enter">
            {t("action.apply")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* --- Manual Weight Prompt (for weighed quick-tab items) --- */
export function WeighedPromptDialog({
  open,
  item,
  locale,
  t,
  onClose,
  onConfirmWeight,
}: {
  readonly open: boolean;
  readonly item: CatalogItemWire | null;
  readonly locale: LocaleCode;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onConfirmWeight: (item: CatalogItemWire, qtyMilli: bigint) => void;
}): JSX.Element {
  const [weightStr, setWeightStr] = useState("1.000");
  const [errorText, setErrorText] = useState<string | null>(null);
  const weightRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setWeightStr("1.000");
    setErrorText(null);
    setTimeout(() => {
      weightRef.current?.focus();
      weightRef.current?.select();
    }, 0);
  }, [open]);

  function handleSubmit(event: FormEvent): void {
    event.preventDefault();
    if (!item) return;
    try {
      const qtyMilli = Quantity.fromDecimalString(weightStr.trim()).milli;
      if (qtyMilli <= 0n) {
        setErrorText(t("error.invalidInput"));
        return;
      }
      onConfirmWeight(item, qtyMilli);
      onClose();
    } catch {
      setErrorText(t("error.invalidInput"));
    }
  }

  const displayItemName = item
    ? locale === "ur" && item.item.nameUr.trim()
      ? item.item.nameUr
      : item.item.nameEn
    : "";

  return (
    <Dialog
      open={open}
      title={item ? t("weighed.titleForItem", { item: displayItemName }) : t("weighed.title")}
      hideFooter
      onClose={onClose}
    >
      <form className="chk-form-stack" onSubmit={handleSubmit}>
        <Input
          id="weighed-qty-input"
          inputRef={weightRef}
          label={t("weighed.weightLabel", { unit: item?.unit.unitName ?? "kg" })}
          numeric
          value={weightStr}
          onChange={(e) => setWeightStr(e.target.value)}
        />
        {errorText ? <Banner tone="danger" title={errorText} /> : null}
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" variant="primary" shortcut="Enter">
            {t("action.add")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* --- Post-Payment Void Line Reason Dialog --- */
export function VoidLineReasonDialog({
  open,
  itemName,
  t,
  onClose,
  onConfirm,
}: {
  readonly open: boolean;
  readonly itemName: string;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onConfirm: (reason: string) => void;
}): JSX.Element {
  const [reason, setReason] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  function handleSubmit(event: FormEvent): void {
    event.preventDefault();
    if (!reason.trim()) return;
    onConfirm(reason.trim());
  }

  return (
    <Dialog
      open={open}
      title={t("voidLine.title")}
      description={t("voidLine.description", { item: itemName })}
      hideFooter
      onClose={onClose}
    >
      <form className="chk-form-stack" onSubmit={handleSubmit}>
        <Input
          id="void-line-reason-input"
          inputRef={inputRef}
          label={t("voidLine.reasonLabel")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" variant="destructive" shortcut="Enter" disabled={!reason.trim()}>
            {t("action.remove")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/* --- No-Sale Drawer Manager Approval Dialog (F12) --- */
export function DrawerApprovalDialog({
  open,
  bootstrap,
  t,
  onClose,
  onApproved,
}: {
  readonly open: boolean;
  readonly bootstrap: TerminalBootstrapWire;
  readonly t: Translator;
  readonly onClose: () => void;
  readonly onApproved: () => void;
}): JSX.Element {
  const [login, setLogin] = useState("");
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("Make change");
  const [errorText, setErrorText] = useState<string | null>(null);
  const loginRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setLogin("");
    setPin("");
    setReason("Make change");
    setErrorText(null);
    setTimeout(() => loginRef.current?.focus(), 0);
  }, [open]);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrorText(null);
    try {
      await getTerminalApi().openNoSaleDrawer({
        requesterUserId: bootstrap.cashier.userId,
        reason: reason.trim(),
        managerApproval: {
          approverLogin: login.trim(),
          approverPin: pin.trim(),
          reason: reason.trim(),
        },
      });
      onApproved();
      onClose();
    } catch (err) {
      setErrorText(err instanceof ApiClientError ? err.message : t("error.permissionDenied"));
    }
  }

  return (
    <Dialog
      open={open}
      title={t("approval.title")}
      description={t("approval.description", { action: t("fkey.drawer") })}
      hideFooter
      onClose={onClose}
    >
      <form className="chk-form-stack" onSubmit={(e) => void handleSubmit(e)}>
        <div className="chk-form-row">
          <Input
            id="drawer-mgr-login"
            inputRef={loginRef}
            label={t("approval.loginLabel")}
            ltr
            value={login}
            onChange={(e) => setLogin(e.target.value)}
          />
          <Input
            id="drawer-mgr-pin"
            label={t("approval.pinLabel")}
            type="password"
            ltr
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
        </div>
        <Input
          id="drawer-reason"
          label={t("approval.reasonLabel")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {errorText ? <Banner tone="danger" title={errorText} /> : null}
        <div className="mp-dialog-actions">
          <Button variant="secondary" shortcut="Esc" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" variant="primary" shortcut="Enter">
            {t("approval.approveAction")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
