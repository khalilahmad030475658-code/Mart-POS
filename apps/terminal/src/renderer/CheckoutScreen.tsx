import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { formatPkr, formatQuantity, Quantity } from "@mart-pos/domain";
import { createTranslator, getLocaleDirection } from "@mart-pos/i18n";
import { Banner, Button, Dialog } from "@mart-pos/ui";
import { bigintFromWire, type CatalogItemWire } from "../shared/ipc.js";
import { ApiClientError, getTerminalApi } from "./lib/api-client.js";
import { playFeedbackTone } from "./lib/audio.js";
import { exceedsQuantityGuard, HidScannerDetector, parseScanInput } from "./lib/scanner.js";
import { BackupRestoreView } from "./components/BackupRestoreView.js";
import { BillPane } from "./components/BillPane.js";
import {
  CustomerDialog,
  DrawerApprovalDialog,
  HelpShortcutsDialog,
  ManagerMenuDialog,
  PriceCheckDialog,
  PriceOverrideDialog,
  RecallBillDialog,
  VoidLineReasonDialog,
  WeighedPromptDialog,
} from "./components/CheckoutDialogs.js";
import { CustomersKhataView } from "./components/CustomersKhataView.js";
import { DiscountDialog } from "./components/DiscountDialog.js";
import { ExpensesDayBookView } from "./components/ExpensesDayBookView.js";
import { FunctionKeyBar } from "./components/FunctionKeyBar.js";
import { HardwareDiagnosticsView } from "./components/HardwareDiagnosticsView.js";
import { ItemImportView } from "./components/ItemImportView.js";
import { PaymentDialog } from "./components/PaymentDialog.js";
import { PurchasingView } from "./components/PurchasingView.js";
import { QuickAddItemDialog } from "./components/QuickAddItemDialog.js";
import { ReportsView } from "./components/ReportsView.js";
import { ScanAndCatalogPane } from "./components/ScanAndCatalogPane.js";
import { ShiftsView } from "./components/ShiftsView.js";
import { StockControlView } from "./components/StockControlView.js";
import { TopBar } from "./components/TopBar.js";
import { UsersRolesView } from "./components/UsersRolesView.js";
import { UserSwitchDialog } from "./components/UserSwitchDialog.js";
import {
  cancelPendingDraftSave,
  computeCartTotals,
  hydrateWireLines,
  useCheckoutStore,
} from "./store/checkout-store.js";

export function CheckoutScreen(): JSX.Element {
  const store = useCheckoutStore();
  const {
    loading,
    activeView,
    bootstrap,
    taxCodes,
    draftId,
    lines,
    selectedLineId,
    customer,
    billDiscountPaisa,
    pendingMultiplierMilli,
    recoveredDraft,
    heldBills,
    activeTab,
    selectedCategoryId,
    quickItems,
    activeModal,
    banner,
    toast,
    lastFinalized,
    scanFlashError,
    locale,
    theme,
    density,
    grouping,
    numerals,
    soundVolume,
  } = store;

  const t = useMemo(() => createTranslator(locale), [locale]);
  const [scanQuery, setScanQuery] = useState("");
  const [searchForced, setSearchForced] = useState(false);
  const [searchResults, setSearchResults] = useState<readonly CatalogItemWire[]>([]);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);

  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const liveRegionRef = useRef<HTMLDivElement | null>(null);
  const announceLive = useCallback((message: string) => {
    if (liveRegionRef.current) {
      liveRegionRef.current.textContent = message;
    }
  }, []);
  const hidDetectorRef = useRef<HidScannerDetector>(
    new HidScannerDetector({ maxInterKeyMs: 35, minLength: 4 }),
  );
  const searchSeqRef = useRef(0);
  const scanQueueRef = useRef<Promise<void>>(Promise.resolve());

  const focusScanInput = useCallback(() => {
    if (document.activeElement === scanInputRef.current) return;
    setTimeout(() => {
      if (useCheckoutStore.getState().activeModal === null) {
        scanInputRef.current?.focus();
      }
    }, 0);
  }, []);

  // Initialize terminal bootstrap on mount
  useEffect(() => {
    void useCheckoutStore
      .getState()
      .initialize()
      .then(() => {
        focusScanInput();
      });
  }, [focusScanInput]);

  // Sync <html lang, dir, data-theme, data-density> for instant EN/UR RTL & theme switch
  useEffect(() => {
    const html = document.documentElement;
    html.lang = locale;
    html.dir = getLocaleDirection(locale);
    html.setAttribute("data-theme", theme);
    html.setAttribute("data-density", density);
  }, [locale, theme, density]);

  // Always return focus to the scan field whenever any modal closes
  useEffect(() => {
    if (activeModal === null && !loading) {
      focusScanInput();
    }
  }, [activeModal, loading, focusScanInput]);

  const totals = useMemo(
    () =>
      computeCartTotals(
        lines,
        billDiscountPaisa,
        taxCodes,
        bootstrap?.businessDate ?? "2026-11-30",
      ),
    [lines, billDiscountPaisa, taxCodes, bootstrap?.businessDate],
  );

  const selectedLine = useMemo(
    () => lines.find((l) => l.lineId === selectedLineId) ?? null,
    [lines, selectedLineId],
  );

  const selectedLineCalc = useMemo(() => {
    if (!selectedLine) return null;
    const idx = lines.findIndex((l) => l.lineId === selectedLine.lineId);
    return idx >= 0 ? (totals.lines[idx] ?? null) : null;
  }, [lines, selectedLine, totals.lines]);

  const recoveredTotalText = useMemo(() => {
    if (!recoveredDraft) return "";
    const hydrated = hydrateWireLines(recoveredDraft);
    const recTotals = computeCartTotals(
      hydrated,
      bigintFromWire(recoveredDraft.billDiscountPaisa),
      taxCodes,
      bootstrap?.businessDate ?? "2026-11-30",
    );
    return formatPkr(recTotals.total, { grouping, digits: numerals });
  }, [recoveredDraft, taxCodes, bootstrap?.businessDate, grouping, numerals]);

  const qtyGuardThresholdMilli = bootstrap
    ? bigintFromWire(bootstrap.qtyGuardThresholdMilli)
    : 100_000n;

  const commitItemToCart = useCallback(
    (item: CatalogItemWire, qtyMilli: bigint, overrideUnitPricePaisa?: bigint) => {
      const state = useCheckoutStore.getState();
      state.addOrIncrementItem(item, qtyMilli, overrideUnitPricePaisa);
      playFeedbackTone("scan_ok", state.soundVolume);

      const unitPrice = overrideUnitPricePaisa ?? bigintFromWire(item.effectivePricePaisa);
      const onHand = bigintFromWire(item.stockOnHandMilli);
      const displayName =
        state.locale === "ur" && item.item.nameUr.trim() ? item.item.nameUr : item.item.nameEn;

      if (unitPrice === 0n) {
        state.setBanner({
          tone: "warning",
          title: t("warning.zeroPrice", { item: displayName }),
        });
      } else if (onHand < qtyMilli) {
        state.setBanner({
          tone: "warning",
          title: t("warning.negativeStock", {
            item: displayName,
            onHand: formatQuantity(Quantity.fromMilli(onHand)),
          }),
        });
      }
      announceLive(`${displayName} ${formatQuantity(Quantity.fromMilli(qtyMilli))}`);
    },
    [announceLive, t],
  );

  const addItemWithGuards = useCallback(
    (
      item: CatalogItemWire,
      qtyMilli: bigint,
      options: { readonly overrideUnitPricePaisa?: bigint; readonly fromQuickGrid?: boolean } = {},
    ) => {
      if (options.fromQuickGrid && item.item.isWeighed && qtyMilli === 1_000n) {
        useCheckoutStore.getState().setActiveModal({ kind: "weighed_prompt", item });
        return;
      }
      if (exceedsQuantityGuard(qtyMilli, qtyGuardThresholdMilli)) {
        useCheckoutStore.getState().setActiveModal({
          kind: "qty_guard",
          item,
          qtyMilli,
          ...(options.overrideUnitPricePaisa !== undefined
            ? { overrideUnitPricePaisa: options.overrideUnitPricePaisa }
            : {}),
        });
        return;
      }
      commitItemToCart(item, qtyMilli, options.overrideUnitPricePaisa);
    },
    [commitItemToCart, qtyGuardThresholdMilli],
  );

  const runLiveSearch = useCallback(async (rawQuery: string, forceOpen: boolean) => {
    const trimmed = rawQuery.trim();
    const looksLikeSearch = forceOpen || (trimmed.length >= 2 && /[^\d*]/.test(trimmed));
    if (!looksLikeSearch) {
      setSearchResults([]);
      setActiveSearchIndex(0);
      return;
    }

    const seq = ++searchSeqRef.current;
    const hits = trimmed ? await getTerminalApi().searchItems(trimmed, 24) : [];
    if (seq !== searchSeqRef.current) return;
    setSearchResults(hits);
    setActiveSearchIndex(0);
  }, []);

  const handleScanQueryChange = useCallback(
    (next: string) => {
      // Immediate 3* prefix recognition when cashier finishes typing multiplier with '*'
      if (next.endsWith("*")) {
        const parsed = parseScanInput(next);
        if (parsed.kind === "prefix_only") {
          useCheckoutStore.getState().setPendingMultiplier(parsed.qtyMilli);
          setScanQuery("");
          setSearchForced(false);
          setSearchResults([]);
          return;
        }
      }
      setScanQuery(next);
      void runLiveSearch(next, searchForced);
    },
    [runLiveSearch, searchForced],
  );

  const handleCodeSubmit = useCallback(
    async (
      rawInput: string,
      snapshotSearchResults: readonly CatalogItemWire[] = [],
      snapshotActiveIdx = 0,
    ) => {
      const state = useCheckoutStore.getState();
      const parsed = parseScanInput(rawInput);
      if (parsed.kind === "empty") return;

      if (parsed.kind === "prefix_only") {
        state.setPendingMultiplier(parsed.qtyMilli);
        return;
      }

      const code = parsed.code;
      const multiplier =
        parsed.kind === "item_with_qty"
          ? parsed.qtyMilli
          : (state.pendingMultiplierMilli ?? 1_000n);

      const res = await getTerminalApi().lookupBarcode(code);
      if (res.kind === "found") {
        const resolvedBaseQty = bigintFromWire(res.qtyMilli);
        const totalQty =
          resolvedBaseQty !== 1_000n && multiplier === 1_000n
            ? resolvedBaseQty
            : (resolvedBaseQty * multiplier) / 1_000n;
        const overridePrice =
          res.overrideUnitPricePaisa !== undefined
            ? bigintFromWire(res.overrideUnitPricePaisa)
            : undefined;
        addItemWithGuards(res.item, totalQty > 0n ? totalQty : 1_000n, {
          ...(overridePrice !== undefined ? { overrideUnitPricePaisa: overridePrice } : {}),
        });
        focusScanInput();
        return;
      }

      // If search overlay had an active match and user typed a non-barcode query, select it
      const isPureDigits = /^\d{4,}$/.test(code);
      if (!isPureDigits && snapshotSearchResults.length > 0) {
        const chosen = snapshotSearchResults[snapshotActiveIdx] ?? snapshotSearchResults[0];
        if (chosen) {
          addItemWithGuards(chosen, multiplier, { fromQuickGrid: false });
          focusScanInput();
          return;
        }
      }

      // Unknown barcode: sound + red visual flash + calm inline Add item prompt (Blueprint M1 & Scenario 4)
      playFeedbackTone("scan_error", state.soundVolume);
      state.triggerScanFlashError();
      state.setBanner({
        tone: "danger",
        title: t("error.unknownBarcode", { barcode: code }),
        unknownBarcode: code,
      });
      announceLive(t("error.unknownBarcode", { barcode: code }));
      focusScanInput();
    },
    [addItemWithGuards, announceLive, focusScanInput, t],
  );

  const searchOpen =
    searchForced || (scanQuery.trim().length >= 2 && /[^\d*]/.test(scanQuery.trim()));

  const handleScanKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (searchOpen && searchResults.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setActiveSearchIndex((i) => Math.min(searchResults.length - 1, i + 1));
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setActiveSearchIndex((i) => Math.max(0, i - 1));
          return;
        }
      }

      if (event.key === "Enter") {
        event.preventDefault();
        const submitted = scanQuery.trim();
        if (submitted.length > 0) {
          // Clear synchronously before async lookup so rapid back-to-back scans never drop characters
          cancelPendingDraftSave();
          setScanQuery("");
          setSearchForced(false);
          const snapResults = searchResults;
          const snapIdx = activeSearchIndex;
          setSearchResults([]);
          scanQueueRef.current = scanQueueRef.current.then(() =>
            handleCodeSubmit(submitted, snapResults, snapIdx),
          );
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setScanQuery("");
        setSearchForced(false);
        setSearchResults([]);
        useCheckoutStore.getState().setPendingMultiplier(null);
        useCheckoutStore.getState().setBanner(null);
        return;
      }

      // Line manipulation shortcuts when scan field is empty (Blueprint 7.6)
      if (scanQuery === "") {
        const state = useCheckoutStore.getState();
        if (event.key === "ArrowDown" && state.lines.length > 0) {
          event.preventDefault();
          const curIdx = state.lines.findIndex((l) => l.lineId === state.selectedLineId);
          const next = state.lines[Math.min(state.lines.length - 1, curIdx + 1)];
          if (next) state.setSelectedLineId(next.lineId);
        } else if (event.key === "ArrowUp" && state.lines.length > 0) {
          event.preventDefault();
          const curIdx = state.lines.findIndex((l) => l.lineId === state.selectedLineId);
          const prev = state.lines[Math.max(0, curIdx - 1)];
          if (prev) state.setSelectedLineId(prev.lineId);
        } else if ((event.key === "+" || event.key === "=") && state.selectedLineId) {
          event.preventDefault();
          state.adjustLineQty(state.selectedLineId, 1_000n);
        } else if (event.key === "-" && state.selectedLineId) {
          event.preventDefault();
          state.adjustLineQty(state.selectedLineId, -1_000n);
        } else if (event.key === "Delete" && state.selectedLineId) {
          event.preventDefault();
          if (state.paymentStarted) {
            state.setActiveModal({ kind: "void_line_reason", lineId: state.selectedLineId });
          } else {
            state.removeLineImmediate(state.selectedLineId);
          }
        }
      }
    },
    [activeSearchIndex, handleCodeSubmit, scanQuery, searchOpen, searchResults],
  );

  const handleHoldAction = useCallback(async () => {
    const state = useCheckoutStore.getState();
    if (state.lines.length === 0) {
      state.setBanner({ tone: "warning", title: t("error.emptyBillHold") });
      return;
    }
    try {
      await state.holdCurrentBill();
      state.showToast(t("hold.heldToast"));
      focusScanInput();
    } catch (err) {
      state.setBanner({
        tone: "danger",
        title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
      });
    }
  }, [focusScanInput, t]);

  const handleOpenPay = useCallback(() => {
    const state = useCheckoutStore.getState();
    if (state.lines.length === 0) {
      state.setBanner({ tone: "warning", title: t("error.emptyBillPay") });
      return;
    }
    state.markPaymentStarted();
    state.setActiveModal({ kind: "payment" });
  }, [t]);

  const handleReprint = useCallback(async () => {
    const state = useCheckoutStore.getState();
    if (!state.lastFinalized || !state.bootstrap) return;
    try {
      const outcome = await getTerminalApi().reprintSale({
        saleId: state.lastFinalized.saleId,
        actorId: state.bootstrap.cashier.userId,
      });
      if (outcome.printed) {
        state.setBanner(null);
        state.showToast(t("print.reprintSuccess", { number: state.lastFinalized.number }));
      } else {
        state.setBanner({
          tone: "warning",
          title: t("print.savedPrinterProblemTitle", { number: state.lastFinalized.number }),
          actionText:
            outcome.errorMessage ??
            t("print.reprintFailed", { number: state.lastFinalized.number }),
          retryPrintJobId: outcome.job.id,
        });
      }
    } catch (err) {
      state.setBanner({
        tone: "danger",
        title:
          err instanceof ApiClientError
            ? err.message
            : t("print.reprintFailed", { number: state.lastFinalized.number }),
      });
    }
  }, [t]);

  const handleRetryPrint = useCallback(
    async (jobId: string) => {
      const state = useCheckoutStore.getState();
      try {
        const outcome = await getTerminalApi().retryPrintJob(jobId);
        if (outcome.printed) {
          state.setBanner(null);
          state.showToast(t("print.reprintSuccess", { number: outcome.job.docNumber }));
        } else {
          state.setBanner({
            tone: "warning",
            title: t("print.savedPrinterProblemTitle", { number: outcome.job.docNumber }),
            actionText: outcome.errorMessage ?? t("hw.statusProblem"),
            retryPrintJobId: outcome.job.id,
          });
        }
      } catch (err) {
        state.setBanner({
          tone: "danger",
          title: err instanceof ApiClientError ? err.message : t("error.serviceUnavailable"),
        });
      }
    },
    [t],
  );

  const handleOpenDrawer = useCallback(async () => {
    const state = useCheckoutStore.getState();
    if (!state.bootstrap) return;
    if (state.bootstrap.cashier.permissions.includes("no_sale_drawer_open")) {
      await getTerminalApi().openNoSaleDrawer({
        requesterUserId: state.bootstrap.cashier.userId,
        reason: "Cashier drawer open",
      });
      state.showToast(t("warning.drawerLogged"));
    } else {
      state.setActiveModal({ kind: "drawer_approval" });
    }
  }, [t]);

  // Global keyboard shortcuts (Blueprint 7.6) + HID scanner fallback capture
  useEffect(() => {
    function onWindowKeyDown(event: KeyboardEvent): void {
      const state = useCheckoutStore.getState();

      // Always intercept POS function keys so browser defaults never hijack the counter
      if (
        /^F([1-9]|10|12)$/.test(event.key) ||
        (event.ctrlKey && event.key.toLowerCase() === "p")
      ) {
        event.preventDefault();
      }

      if (event.altKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        state.toggleLocale();
        return;
      }

      if (state.activeModal !== null || state.activeView !== "checkout") {
        return;
      }

      if (event.altKey && event.key.toLowerCase() === "a" && state.banner?.unknownBarcode) {
        event.preventDefault();
        state.setActiveModal({ kind: "quick_add", barcode: state.banner.unknownBarcode });
        return;
      }

      if (event.altKey && event.key.toLowerCase() === "r" && state.recoveredDraft) {
        event.preventDefault();
        state.resumeRecoveredDraft();
        focusScanInput();
        return;
      }

      if (event.ctrlKey && event.key.toLowerCase() === "p") {
        void handleReprint();
        return;
      }

      switch (event.key) {
        case "F1":
          state.setActiveModal({ kind: "help" });
          return;
        case "F2":
          setSearchForced(true);
          focusScanInput();
          return;
        case "F3":
          state.setActiveModal({ kind: "customer" });
          return;
        case "F4":
          void handleHoldAction();
          return;
        case "F5":
          if (state.heldBills.length > 0) {
            void state.refreshHeldBills();
            state.setActiveModal({ kind: "recall" });
          }
          return;
        case "F6":
          if (state.lines.length > 0) {
            state.setActiveModal({ kind: "discount" });
          }
          return;
        case "F7":
          state.setActiveModal({ kind: "price_check" });
          return;
        case "F8":
          state.setBanner({ tone: "info", title: t("warning.returnsNotReady") });
          return;
        case "F9":
          handleOpenPay();
          return;
        case "F10":
          state.setActiveModal({ kind: "manager" });
          return;
        case "F12":
          void handleOpenDrawer();
          return;
        default:
          break;
      }

      // HID scanner inter-key capture when focus drifted onto a non-input control
      if (document.activeElement !== scanInputRef.current) {
        const hit = hidDetectorRef.current.feedKey(event.key, performance.now());
        if (hit) {
          event.preventDefault();
          void handleCodeSubmit(hit.code);
        }
      }
    }

    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [
    focusScanInput,
    handleCodeSubmit,
    handleHoldAction,
    handleOpenDrawer,
    handleOpenPay,
    handleReprint,
    t,
  ]);

  const handleSelectLine = useCallback(
    (id: string) => {
      useCheckoutStore.getState().setSelectedLineId(id);
      focusScanInput();
    },
    [focusScanInput],
  );

  const handleOpenConnectivity = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "status_connectivity" });
  }, []);

  const handleOpenFbr = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "status_fbr" });
  }, []);

  const handleOpenCustomer = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "customer" });
  }, []);

  const handleOpenFind = useCallback(() => {
    setSearchForced(true);
    focusScanInput();
  }, [focusScanInput]);

  const handleOpenHelp = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "help" });
  }, []);

  const handleOpenRecall = useCallback(() => {
    const s = useCheckoutStore.getState();
    void s.refreshHeldBills();
    s.setActiveModal({ kind: "recall" });
  }, []);

  const handleOpenDiscount = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "discount" });
  }, []);

  const handleOpenPriceCheck = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "price_check" });
  }, []);

  const handleOpenReturnNotice = useCallback(() => {
    useCheckoutStore.getState().setBanner({ tone: "info", title: t("warning.returnsNotReady") });
  }, [t]);

  const handleOpenManager = useCallback(() => {
    useCheckoutStore.getState().setActiveModal({ kind: "manager" });
  }, []);

  const handleCloseModal = useCallback(() => {
    useCheckoutStore.getState().setActiveModal(null);
  }, []);

  const handleSelectTab = useCallback(
    (tab: typeof activeTab, catId?: string | null) => {
      void useCheckoutStore.getState().setActiveTab(tab, catId);
      focusScanInput();
    },
    [focusScanInput],
  );

  const handleSelectCatalogItem = useCallback(
    (entry: CatalogItemWire) => {
      const mult = useCheckoutStore.getState().pendingMultiplierMilli ?? 1_000n;
      addItemWithGuards(entry, mult, { fromQuickGrid: !searchOpen });
      setScanQuery("");
      setSearchForced(false);
      setSearchResults([]);
      focusScanInput();
    },
    [addItemWithGuards, focusScanInput, searchOpen],
  );

  const handleClearSearch = useCallback(() => {
    setScanQuery("");
    setSearchForced(false);
    setSearchResults([]);
    focusScanInput();
  }, [focusScanInput]);

  const handleQuickAddUnknown = useCallback((bc: string) => {
    useCheckoutStore.getState().setActiveModal({ kind: "quick_add", barcode: bc });
  }, []);

  const handleCopyErrorDetails = useCallback((details: string) => {
    void navigator.clipboard?.writeText(details);
  }, []);

  const handleHoldButtonClick = useCallback(() => {
    void handleHoldAction();
  }, [handleHoldAction]);

  const handleDrawerButtonClick = useCallback(() => {
    void handleOpenDrawer();
  }, [handleOpenDrawer]);

  if (loading || !bootstrap) {
    return (
      <div className="chk-shell" style={{ placeItems: "center" }}>
        <p className="mp-hint">{t("checkout.loading")}</p>
      </div>
    );
  }

  const lineGrossBeforeLineDisc = selectedLineCalc ? selectedLineCalc.grossValue.paisa : 0n;
  const billSubtotalAfterLineDisc = totals.subtotal.paisa - totals.lineDiscountTotal.paisa;

  return (
    <div className="chk-shell" data-testid="checkout-shell">
      <TopBar
        bootstrap={bootstrap}
        activeView={activeView}
        locale={locale}
        theme={theme}
        t={t}
        onSelectView={store.setActiveView}
        onSwitchUser={() => store.setActiveModal({ kind: "switch_user" })}
        onToggleLocale={store.toggleLocale}
        onToggleTheme={store.toggleTheme}
        onOpenConnectivity={handleOpenConnectivity}
        onOpenFbr={handleOpenFbr}
      />

      {activeView === "checkout" && recoveredDraft ? (
        <div className="chk-recovery-strip" data-testid="recovered-draft-banner">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <Banner
              tone="warning"
              title={t("recovery.title")}
              actionText={t("recovery.body", {
                count: recoveredDraft.lines.length,
                total: recoveredTotalText,
              })}
            />
            <div className="chk-recovery-actions">
              <Button
                variant="primary"
                shortcut="Alt+R"
                data-testid="resume-draft-btn"
                onClick={() => {
                  store.resumeRecoveredDraft();
                  focusScanInput();
                }}
              >
                {t("action.resume")}
              </Button>
              <Button
                variant="secondary"
                data-testid="discard-draft-btn"
                onClick={() => void store.discardRecoveredDraft()}
              >
                {t("action.discard")}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div aria-hidden="true" />
      )}

      {activeView === "hardware" ? (
        <HardwareDiagnosticsView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "shifts" ? (
        <ShiftsView
          bootstrap={bootstrap}
          t={t}
          onNotify={store.showToast}
          onRefreshBootstrap={async () => {
            await store.initialize();
          }}
        />
      ) : activeView === "purchasing" ? (
        <PurchasingView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "stock" ? (
        <StockControlView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "customers" ? (
        <CustomersKhataView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "expenses" ? (
        <ExpensesDayBookView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "import" ? (
        <ItemImportView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "reports" ? (
        <ReportsView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "users" ? (
        <UsersRolesView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : activeView === "backup" ? (
        <BackupRestoreView bootstrap={bootstrap} t={t} onNotify={store.showToast} />
      ) : (
        <div className="chk-workspace">
          <ScanAndCatalogPane
            scanInputRef={scanInputRef}
            scanQuery={scanQuery}
            scanFlashError={scanFlashError}
            pendingMultiplierMilli={pendingMultiplierMilli}
            activeTab={activeTab}
            selectedCategoryId={selectedCategoryId}
            categories={bootstrap.categories}
            quickItems={quickItems}
            searchResults={searchResults}
            searchOpen={searchOpen}
            activeSearchIndex={activeSearchIndex}
            banner={banner}
            locale={locale}
            grouping={grouping}
            numerals={numerals}
            t={t}
            onScanQueryChange={handleScanQueryChange}
            onScanKeyDown={handleScanKeyDown}
            onSelectTab={handleSelectTab}
            onSelectItem={handleSelectCatalogItem}
            onClearSearch={handleClearSearch}
            onQuickAddUnknown={handleQuickAddUnknown}
            onRetryPrint={(jobId) => void handleRetryPrint(jobId)}
            onCopyErrorDetails={handleCopyErrorDetails}
          />

          <BillPane
            lines={lines}
            totals={totals}
            selectedLineId={selectedLineId}
            customer={customer}
            heldCount={heldBills.length}
            lastFinalized={lastFinalized}
            locale={locale}
            grouping={grouping}
            numerals={numerals}
            t={t}
            onSelectLine={handleSelectLine}
            onOpenCustomer={handleOpenCustomer}
            onOpenFind={handleOpenFind}
            onOpenPay={handleOpenPay}
            onReprintLast={() => void handleReprint()}
          />
        </div>
      )}

      {activeView === "checkout" ? (
        <FunctionKeyBar
          hasLines={lines.length > 0}
          heldCount={heldBills.length}
          hasLastFinalized={lastFinalized !== null}
          t={t}
          onHelp={handleOpenHelp}
          onFind={handleOpenFind}
          onCustomer={handleOpenCustomer}
          onHold={handleHoldButtonClick}
          onRecall={handleOpenRecall}
          onDiscount={handleOpenDiscount}
          onPriceCheck={handleOpenPriceCheck}
          onReturn={handleOpenReturnNotice}
          onManager={handleOpenManager}
          onDrawer={handleDrawerButtonClick}
          onReprint={() => void handleReprint()}
        />
      ) : (
        <div aria-hidden="true" />
      )}

      {/* Centralized screen-reader live region (modern-web-guidance/accessibility) */}
      <div ref={liveRegionRef} className="visually-hidden" aria-live="polite" aria-atomic="true" />

      {toast ? (
        <div className="chk-toast" role="status" data-testid="checkout-toast">
          {toast}
        </div>
      ) : null}

      {/* Modal dialogs (native <dialog> via @mart-pos/ui) — mounted strictly on demand */}
      {activeModal?.kind === "payment" ? (
        <PaymentDialog
          open
          bootstrap={bootstrap}
          draftId={draftId}
          lines={lines}
          billDiscountPaisa={billDiscountPaisa}
          totalDuePaisa={totals.total.paisa}
          customer={customer}
          grouping={grouping}
          numerals={numerals}
          t={t}
          onClose={handleCloseModal}
          onCompleted={(res) => {
            store.completeFinalizedBill(res);
            playFeedbackTone("scan_ok", soundVolume);
            announceLive(t("checkout.billSavedTitle", { number: res.number }));
            if (res.printStatus === "FAILED") {
              store.setBanner({
                tone: "warning",
                title: t("print.savedPrinterProblemTitle", { number: res.number }),
                ...(res.printError ? { actionText: res.printError } : {}),
                ...(res.printJobId ? { retryPrintJobId: res.printJobId } : {}),
              });
            }
          }}
        />
      ) : null}

      {activeModal?.kind === "discount" ? (
        <DiscountDialog
          open
          bootstrap={bootstrap}
          draftId={draftId}
          selectedLine={selectedLine}
          selectedLineGrossPaisa={lineGrossBeforeLineDisc}
          billSubtotalAfterLineDiscPaisa={billSubtotalAfterLineDisc}
          grouping={grouping}
          numerals={numerals}
          t={t}
          onClose={handleCloseModal}
          onApplyLine={store.applyLineDiscount}
          onApplyBill={store.applyBillDiscount}
        />
      ) : null}

      {activeModal?.kind === "quick_add" ? (
        <QuickAddItemDialog
          open
          barcode={activeModal.barcode}
          bootstrap={bootstrap}
          t={t}
          onClose={handleCloseModal}
          onCreated={(created) => {
            store.setActiveModal(null);
            commitItemToCart(created, 1_000n);
          }}
        />
      ) : null}

      {activeModal?.kind === "customer" ? (
        <CustomerDialog
          open
          grouping={grouping}
          numerals={numerals}
          t={t}
          onClose={handleCloseModal}
          onSelectCustomer={store.attachCustomer}
        />
      ) : null}

      {activeModal?.kind === "recall" ? (
        <RecallBillDialog
          open
          heldBills={heldBills}
          grouping={grouping}
          numerals={numerals}
          t={t}
          onClose={handleCloseModal}
          onRecall={(id) => void store.recallBill(id)}
        />
      ) : null}

      {activeModal?.kind === "price_check" ? (
        <PriceCheckDialog
          open
          grouping={grouping}
          numerals={numerals}
          t={t}
          onClose={handleCloseModal}
        />
      ) : null}

      {activeModal?.kind === "help" ? (
        <HelpShortcutsDialog open t={t} onClose={handleCloseModal} />
      ) : null}

      {activeModal?.kind === "manager" ? (
        <ManagerMenuDialog
          open
          hasSelectedLine={selectedLine !== null}
          grouping={grouping}
          numerals={numerals}
          density={density}
          t={t}
          onClose={handleCloseModal}
          onOpenPriceOverride={() => {
            if (selectedLine) {
              store.setActiveModal({ kind: "price_override", lineId: selectedLine.lineId });
            }
          }}
          onSetGrouping={store.setGrouping}
          onSetNumerals={store.setNumerals}
          onSetDensity={store.setDensity}
        />
      ) : null}

      {activeModal?.kind === "price_override" ? (
        <PriceOverrideDialog
          open
          bootstrap={bootstrap}
          line={lines.find((l) => l.lineId === activeModal.lineId) ?? null}
          t={t}
          onClose={handleCloseModal}
          onApply={store.applyPriceOverride}
        />
      ) : null}

      {activeModal?.kind === "weighed_prompt" ? (
        <WeighedPromptDialog
          open
          item={activeModal.item}
          locale={locale}
          t={t}
          onClose={handleCloseModal}
          onConfirmWeight={(item, qtyMilli) => commitItemToCart(item, qtyMilli)}
        />
      ) : null}

      {activeModal?.kind === "qty_guard" ? (
        <Dialog
          open
          title={t("qtyGuard.title")}
          description={t("qtyGuard.description", {
            qty: formatQuantity(Quantity.fromMilli(activeModal.qtyMilli)),
            limit: formatQuantity(Quantity.fromMilli(qtyGuardThresholdMilli)),
          })}
          cancelLabel={t("action.cancel")}
          confirmLabel={t("action.confirm")}
          destructive
          onClose={handleCloseModal}
          onConfirm={() => {
            commitItemToCart(
              activeModal.item,
              activeModal.qtyMilli,
              activeModal.overrideUnitPricePaisa,
            );
            store.setActiveModal(null);
          }}
        />
      ) : null}

      {activeModal?.kind === "void_line_reason" ? (
        <VoidLineReasonDialog
          open
          itemName={(() => {
            const target = lines.find((l) => l.lineId === activeModal.lineId);
            if (!target) return "";
            return locale === "ur" && target.nameUr.trim() ? target.nameUr : target.nameEn;
          })()}
          t={t}
          onClose={handleCloseModal}
          onConfirm={(reason) => {
            const target = lines.find((l) => l.lineId === activeModal.lineId);
            if (!target) return;
            void getTerminalApi()
              .logPostPaymentLineVoid({
                requesterUserId: bootstrap.cashier.userId,
                draftId,
                itemId: target.itemId,
                reason,
              })
              .then(() => {
                store.removeLineImmediate(target.lineId);
                store.setActiveModal(null);
              });
          }}
        />
      ) : null}

      {activeModal?.kind === "drawer_approval" ? (
        <DrawerApprovalDialog
          open
          bootstrap={bootstrap}
          t={t}
          onClose={handleCloseModal}
          onApproved={() => store.showToast(t("warning.drawerLogged"))}
        />
      ) : null}

      {activeModal?.kind === "status_connectivity" ? (
        <Dialog
          open
          title={t("status.connectivityTitle")}
          description={t("status.connectivityBody", {
            outboxCount: bootstrap.status.outboxCount,
            lastSync: bootstrap.status.lastSyncText,
          })}
          cancelLabel={t("action.close")}
          onClose={handleCloseModal}
        />
      ) : null}

      {activeModal?.kind === "status_fbr" ? (
        <Dialog
          open
          title={t("status.fbrTitle")}
          description={t("status.fbrBody", {
            mode: bootstrap.status.fbrMode,
            pendingCount: bootstrap.status.fbrPendingCount,
          })}
          cancelLabel={t("action.close")}
          onClose={handleCloseModal}
        />
      ) : null}

      {activeModal?.kind === "switch_user" ? (
        <UserSwitchDialog
          open
          t={t}
          onClose={handleCloseModal}
          onSwitched={(name) => {
            store.setActiveView("checkout");
            store.showToast(t("auth.switchedToast", { name }));
            void store.initialize();
          }}
        />
      ) : null}
    </div>
  );
}
