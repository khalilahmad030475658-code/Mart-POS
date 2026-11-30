import { memo, type JSX, type KeyboardEvent, type RefObject } from "react";
import {
  formatPkr,
  formatQuantity,
  Money,
  Quantity,
  type DigitStyle,
  type GroupingStyle,
} from "@mart-pos/domain";
import type { LocaleCode, Translator } from "@mart-pos/i18n";
import { Banner, Button } from "@mart-pos/ui";
import type { QuickTabKind } from "../../main/services/catalog-service.js";
import { bigintFromWire, type CatalogItemWire } from "../../shared/ipc.js";
import type { CheckoutBannerMessage } from "../store/checkout-store.js";

interface QuickItemsGridProps {
  readonly quickItems: readonly CatalogItemWire[];
  readonly locale: LocaleCode;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly onSelectItem: (item: CatalogItemWire) => void;
}

const QuickItemsGrid = memo(function QuickItemsGrid({
  quickItems,
  locale,
  grouping,
  numerals,
  onSelectItem,
}: QuickItemsGridProps): JSX.Element {
  return (
    <div className="chk-quick-grid" data-testid="quick-items-grid">
      {quickItems.map((entry) => {
        const name =
          locale === "ur" && entry.item.nameUr.trim() ? entry.item.nameUr : entry.item.nameEn;
        const priceText = formatPkr(Money.fromPaisa(bigintFromWire(entry.effectivePricePaisa)), {
          grouping,
          digits: numerals,
        });
        return (
          <button
            key={`${entry.item.id}-${entry.unit.id}`}
            type="button"
            className="chk-item-tile"
            onClick={() => onSelectItem(entry)}
          >
            <span className="chk-tile-name">{name}</span>
            <span className="chk-tile-price mp-tabular" dir="ltr">
              {priceText}
            </span>
          </button>
        );
      })}
    </div>
  );
});

export interface ScanAndCatalogPaneProps {
  readonly scanInputRef: RefObject<HTMLInputElement | null>;
  readonly scanQuery: string;
  readonly scanFlashError: boolean;
  readonly pendingMultiplierMilli: bigint | null;
  readonly activeTab: QuickTabKind;
  readonly selectedCategoryId: string | null;
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly quickItems: readonly CatalogItemWire[];
  readonly searchResults: readonly CatalogItemWire[];
  readonly searchOpen: boolean;
  readonly activeSearchIndex: number;
  readonly banner: CheckoutBannerMessage | null;
  readonly locale: LocaleCode;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly t: Translator;
  readonly onScanQueryChange: (next: string) => void;
  readonly onScanKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly onSelectTab: (tab: QuickTabKind, categoryId?: string | null) => void;
  readonly onSelectItem: (item: CatalogItemWire) => void;
  readonly onClearSearch: () => void;
  readonly onQuickAddUnknown: (barcode: string) => void;
  readonly onRetryPrint?: (jobId: string) => void;
  readonly onCopyErrorDetails: (details: string) => void;
}

export const ScanAndCatalogPane = memo(function ScanAndCatalogPane({
  scanInputRef,
  scanQuery,
  scanFlashError,
  pendingMultiplierMilli,
  activeTab,
  selectedCategoryId,
  categories,
  quickItems,
  searchResults,
  searchOpen,
  activeSearchIndex,
  banner,
  locale,
  grouping,
  numerals,
  t,
  onScanQueryChange,
  onScanKeyDown,
  onSelectTab,
  onSelectItem,
  onClearSearch,
  onQuickAddUnknown,
  onRetryPrint,
  onCopyErrorDetails,
}: ScanAndCatalogPaneProps): JSX.Element {
  const tabs: readonly { readonly id: QuickTabKind; readonly label: string }[] = [
    { id: "frequent", label: t("checkout.tabFrequent") },
    { id: "weighed", label: t("checkout.tabWeighed") },
    { id: "categories", label: t("checkout.tabCategories") },
    { id: "quick_keys", label: t("checkout.tabQuickKeys") },
  ];

  function displayName(entry: CatalogItemWire): string {
    if (locale === "ur" && entry.item.nameUr.trim()) {
      return entry.item.nameUr;
    }
    return entry.item.nameEn;
  }

  return (
    <main className="chk-pane" aria-label={t("checkout.title")}>
      <div className="chk-scan-row">
        <label htmlFor="checkout-scan-input" className="visually-hidden">
          {t("checkout.scanLabel")}
        </label>
        <div className="chk-scan-input-wrap">
          {pendingMultiplierMilli !== null ? (
            <span className="chk-multiplier-chip" dir="ltr" data-testid="multiplier-badge">
              {formatQuantity(Quantity.fromMilli(pendingMultiplierMilli))}x
            </span>
          ) : null}
          <input
            ref={scanInputRef}
            id="checkout-scan-input"
            data-testid="scan-input"
            type="text"
            autoComplete="off"
            spellCheck={false}
            className="chk-scan-input"
            data-error-flash={scanFlashError ? "true" : undefined}
            placeholder={t("checkout.scanPlaceholder")}
            value={scanQuery}
            onChange={(e) => onScanQueryChange(e.target.value)}
            onKeyDown={onScanKeyDown}
          />
        </div>

        {banner ? (
          <div data-testid="checkout-banner">
            <Banner
              tone={banner.tone}
              title={banner.title}
              {...(banner.actionText ? { actionText: banner.actionText } : {})}
              {...(banner.details ? { details: banner.details } : {})}
              {...(banner.details ? { onCopyDetails: onCopyErrorDetails } : {})}
            />
            {banner.unknownBarcode ? (
              <div style={{ marginBlockStart: "8px" }}>
                <Button
                  variant="secondary"
                  shortcut="Alt+A"
                  data-testid="inline-add-item-btn"
                  onClick={() => onQuickAddUnknown(banner.unknownBarcode ?? "")}
                >
                  {t("action.addItem")}
                </Button>
              </div>
            ) : null}
            {banner.retryPrintJobId && onRetryPrint ? (
              <div style={{ marginBlockStart: "8px" }}>
                <Button
                  variant="primary"
                  data-testid="retry-print-banner-btn"
                  onClick={() => onRetryPrint(banner.retryPrintJobId ?? "")}
                >
                  {t("print.retryAction")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {searchOpen ? (
        <div className="chk-search-panel" data-testid="search-results-panel">
          <div className="chk-search-header">
            <span>{t("checkout.searchResultsHeading", { count: searchResults.length })}</span>
            <Button variant="secondary" shortcut="Esc" onClick={onClearSearch}>
              {t("checkout.clearSearch")}
            </Button>
          </div>
          {searchResults.length === 0 ? (
            <div className="mp-empty">
              <p style={{ margin: 0 }}>{t("checkout.searchNoResults")}</p>
              <Button variant="secondary" shortcut="Esc" onClick={onClearSearch}>
                {t("checkout.clearSearch")}
              </Button>
            </div>
          ) : (
            <ul className="chk-search-list" role="listbox" aria-label={t("checkout.scanLabel")}>
              {searchResults.map((entry, idx) => {
                const isActive = idx === activeSearchIndex;
                const priceText = formatPkr(
                  Money.fromPaisa(bigintFromWire(entry.effectivePricePaisa)),
                  {
                    grouping,
                    digits: numerals,
                  },
                );
                return (
                  <li
                    key={`${entry.item.id}-${entry.unit.id}`}
                    role="option"
                    aria-selected={isActive}
                    className="chk-search-row"
                    data-active={isActive ? "true" : undefined}
                    data-testid={`search-row-${idx}`}
                    onClick={() => onSelectItem(entry)}
                  >
                    <div>
                      <div className="chk-search-name">{displayName(entry)}</div>
                      <div className="chk-search-sub" dir="ltr">
                        {entry.item.code}
                        {entry.primaryBarcode ? ` · ${entry.primaryBarcode}` : ""} ·{" "}
                        {entry.unit.unitName}
                      </div>
                    </div>
                    <span className="chk-search-sub">
                      {t("checkout.stockShort", {
                        qty: formatQuantity(
                          Quantity.fromMilli(bigintFromWire(entry.stockOnHandMilli)),
                        ),
                      })}
                    </span>
                    <span className="chk-search-price mp-tabular" dir="ltr">
                      {priceText}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <>
          <div className="chk-tabs" role="tablist" aria-label={t("checkout.title")}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className="chk-tab"
                data-testid={`tab-${tab.id}`}
                onClick={() => onSelectTab(tab.id, null)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === "categories" ? (
            <div className="chk-cat-chips">
              <button
                type="button"
                className="chk-cat-chip"
                aria-pressed={selectedCategoryId === null}
                onClick={() => onSelectTab("categories", null)}
              >
                {t("checkout.allCategories")}
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className="chk-cat-chip"
                  aria-pressed={selectedCategoryId === cat.id}
                  onClick={() => onSelectTab("categories", cat.id)}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          ) : null}

          <QuickItemsGrid
            quickItems={quickItems}
            locale={locale}
            grouping={grouping}
            numerals={numerals}
            onSelectItem={onSelectItem}
          />
        </>
      )}
    </main>
  );
});
