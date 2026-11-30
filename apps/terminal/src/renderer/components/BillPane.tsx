import { memo, type JSX } from "react";
import {
  formatPkr,
  formatQuantity,
  Money,
  Quantity,
  type ComputedInvoiceTotals,
  type DigitStyle,
  type GroupingStyle,
} from "@mart-pos/domain";
import type { LocaleCode, Translator } from "@mart-pos/i18n";
import { Button } from "@mart-pos/ui";
import { bigintFromWire, type CustomerWire } from "../../shared/ipc.js";
import type { CartLine, LastFinalizedBanner } from "../store/checkout-store.js";

interface BillLineRowProps {
  readonly line: CartLine;
  readonly lineTotalPaisa: bigint;
  readonly totalDiscountPaisa: bigint;
  readonly selected: boolean;
  readonly deferred: boolean;
  readonly locale: LocaleCode;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onSelect: (lineId: string) => void;
}

const BillLineRow = memo(function BillLineRow({
  line,
  lineTotalPaisa,
  totalDiscountPaisa,
  selected,
  deferred,
  locale,
  grouping,
  numerals,
  t,
  onSelect,
}: BillLineRowProps): JSX.Element {
  const title = locale === "ur" && line.nameUr.trim() ? line.nameUr : line.nameEn;
  const qtyText = formatQuantity(Quantity.fromMilli(line.qtyMilli));
  const unitPriceText = formatPkr(Money.fromPaisa(line.unitPricePaisa), {
    grouping,
    digits: numerals,
    symbol: "",
  }).trim();
  const totalText = formatPkr(Money.fromPaisa(lineTotalPaisa), {
    grouping,
    digits: numerals,
    symbol: "",
  }).trim();

  return (
    <tr
      className={deferred ? "chk-bill-row chk-bill-row-deferred" : "chk-bill-row"}
      data-selected={selected ? "true" : undefined}
      data-testid={`bill-line-${line.itemId}`}
      onClick={() => onSelect(line.lineId)}
    >
      <td>
        <div>{title}</div>
        {totalDiscountPaisa > 0n || line.priceOverrideReason ? (
          <div className="chk-line-badges">
            {totalDiscountPaisa > 0n ? (
              <span className="chk-line-badge">
                {t("checkout.lineDiscountBadge", {
                  amount: formatPkr(Money.fromPaisa(totalDiscountPaisa), {
                    grouping,
                    digits: numerals,
                    symbol: "",
                  }).trim(),
                })}
              </span>
            ) : null}
            {line.priceOverrideReason ? (
              <span className="chk-line-badge">{t("checkout.priceOverrideBadge")}</span>
            ) : null}
          </div>
        ) : null}
      </td>
      <td data-numeric="true">
        <bdi dir="ltr">
          {qtyText} {line.unitName}
        </bdi>
      </td>
      <td data-numeric="true">
        <bdi dir="ltr">{unitPriceText}</bdi>
      </td>
      <td data-numeric="true">
        <bdi dir="ltr">{totalText}</bdi>
      </td>
    </tr>
  );
});

export interface BillPaneProps {
  readonly lines: readonly CartLine[];
  readonly totals: ComputedInvoiceTotals;
  readonly selectedLineId: string | null;
  readonly customer: CustomerWire | null;
  readonly heldCount: number;
  readonly lastFinalized: LastFinalizedBanner | null;
  readonly locale: LocaleCode;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onSelectLine: (lineId: string) => void;
  readonly onOpenCustomer: () => void;
  readonly onOpenFind: () => void;
  readonly onOpenPay: () => void;
  readonly onReprintLast: () => void;
}

export const BillPane = memo(function BillPane({
  lines,
  totals,
  selectedLineId,
  customer,
  heldCount,
  lastFinalized,
  locale,
  grouping,
  numerals,
  t,
  onSelectLine,
  onOpenCustomer,
  onOpenFind,
  onOpenPay,
  onReprintLast,
}: BillPaneProps): JSX.Element {
  const subtotalText = formatPkr(totals.subtotal, {
    grouping,
    digits: numerals,
    symbol: "",
  }).trim();
  const discountText =
    totals.discountTotal.paisa > 0n
      ? `-${formatPkr(totals.discountTotal, { grouping, digits: numerals, symbol: "" }).trim()}`
      : formatPkr(Money.zero(), { grouping, digits: numerals, symbol: "" }).trim();
  const taxText = formatPkr(totals.taxTotal, { grouping, digits: numerals, symbol: "" }).trim();
  const totalText = formatPkr(totals.total, { grouping, digits: numerals });

  return (
    <aside className="chk-pane" aria-label={t("checkout.draftBill")}>
      <div className="chk-bill-header">
        <div className="chk-bill-id">
          <span data-testid="bill-heading">
            {lastFinalized && lines.length === 0
              ? t("checkout.billNumber", { number: lastFinalized.number })
              : t("checkout.draftBill")}
          </span>
          {heldCount > 0 ? (
            <span className="chk-held-badge" data-testid="held-count-badge">
              {t("checkout.heldCount", { count: heldCount })}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          className="chk-customer-btn"
          data-testid="customer-attach-btn"
          onClick={onOpenCustomer}
        >
          <span>
            {customer
              ? t("checkout.customerAttached", { name: customer.name })
              : t("checkout.walkInCustomer")}
          </span>
          <kbd className="mp-btn-shortcut" dir="ltr">
            F3
          </kbd>
        </button>
      </div>

      {customer ? (
        <div className="mp-hint" data-testid="customer-khata-summary">
          {t("checkout.customerKhata", {
            balance: formatPkr(Money.fromPaisa(bigintFromWire(customer.balancePaisa)), {
              grouping,
              digits: numerals,
            }),
            limit: formatPkr(Money.fromPaisa(bigintFromWire(customer.creditLimitPaisa)), {
              grouping,
              digits: numerals,
            }),
          })}
        </div>
      ) : null}

      {lastFinalized && lines.length === 0 ? (
        <div className="chk-change-panel" role="status" data-testid="change-due-panel">
          <div className="chk-change-header">
            <span data-testid="saved-bill-number">
              {t("checkout.billSavedTitle", { number: lastFinalized.number })}
            </span>
            <Button variant="secondary" shortcut="Ctrl+P" onClick={onReprintLast}>
              {t("checkout.reprintAction")}
            </Button>
          </div>
          <div className="mp-hint">{t("checkout.changeDueLabel")}</div>
          <div className="chk-change-value" dir="ltr" data-testid="change-due-amount">
            {formatPkr(Money.fromPaisa(lastFinalized.changeDuePaisa), {
              grouping,
              digits: numerals,
            })}
          </div>
          <div className="mp-hint">{t("checkout.nextScanReady")}</div>
        </div>
      ) : null}

      <div className="chk-bill-lines-wrap" data-testid="bill-lines-container">
        {lines.length === 0 ? (
          <div className="mp-empty">
            <p style={{ margin: 0 }}>{t("checkout.emptyBillTitle")}</p>
            <Button variant="secondary" shortcut="F2" onClick={onOpenFind}>
              {t("checkout.emptyBillAction")}
            </Button>
          </div>
        ) : (
          <table className="chk-bill-table">
            <colgroup>
              <col />
              <col style={{ inlineSize: "84px" }} />
              <col style={{ inlineSize: "88px" }} />
              <col style={{ inlineSize: "96px" }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">{t("checkout.colItem")}</th>
                <th scope="col" data-numeric="true">
                  {t("checkout.colQty")}
                </th>
                <th scope="col" data-numeric="true">
                  {t("checkout.colRate")}
                </th>
                <th scope="col" data-numeric="true">
                  {t("checkout.colTotal")}
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const calc = totals.lines[index];
                return (
                  <BillLineRow
                    key={line.lineId}
                    line={line}
                    lineTotalPaisa={calc?.lineTotal.paisa ?? 0n}
                    totalDiscountPaisa={calc?.totalDiscount.paisa ?? 0n}
                    selected={line.lineId === selectedLineId}
                    deferred={false}
                    locale={locale}
                    grouping={grouping}
                    numerals={numerals}
                    t={t}
                    onSelect={onSelectLine}
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="chk-totals">
        <div className="chk-total-row">
          <span>{t("checkout.subtotal")}</span>
          <span className="chk-total-row-val" dir="ltr" data-testid="bill-subtotal">
            {subtotalText}
          </span>
        </div>
        <div className="chk-total-row">
          <span>{t("checkout.discount")}</span>
          <span className="chk-total-row-val" dir="ltr" data-testid="bill-discount">
            {discountText}
          </span>
        </div>
        <div className="chk-total-row">
          <span>{t("checkout.taxIncluded")}</span>
          <span className="chk-total-row-val" dir="ltr" data-testid="bill-tax">
            {taxText}
          </span>
        </div>
        <div className="chk-grand-total">
          <span className="chk-grand-label">{t("checkout.total")}</span>
          <span className="chk-grand-amount" dir="ltr" data-testid="bill-total">
            {totalText}
          </span>
        </div>
        <Button
          variant="primary"
          shortcut="F9"
          className="chk-pay-btn"
          data-testid="pay-button"
          disabled={lines.length === 0}
          onClick={onOpenPay}
        >
          {t("checkout.pay")}
        </Button>
      </div>
    </aside>
  );
});
