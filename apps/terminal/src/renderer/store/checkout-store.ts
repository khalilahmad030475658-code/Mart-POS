/**
 * Checkout UI state store (Zustand, Blueprint 4.2, M1, 5.3, 7.5-7.9).
 *
 * Invariants:
 * - All monetary amounts are bigint paisa; quantities are bigint milli-units.
 * - Live totals derive strictly from @mart-pos/domain computeInvoiceTotals & computeCashRounding.
 * - Switching language (en/ur) or theme (light/dark) never clears or mutates the current bill.
 * - Draft autosave runs serially to SQLite without blocking scan-to-line UI updates.
 */
import {
  computeInvoiceTotals,
  findActiveTaxCode,
  Money,
  Quantity,
  type ComputedInvoiceTotals,
  type DigitStyle,
  type GroupingStyle,
  type TaxCode,
} from "@mart-pos/domain";
import type { LocaleCode } from "@mart-pos/i18n";
import type { DensityMode, ThemeName } from "@mart-pos/ui";
import { create } from "zustand";
import {
  bigintFromWire,
  bigintToWire,
  type CatalogItemWire,
  type CustomerWire,
  type HeldBillSummaryWire,
  type HydratedDraftWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import type { QuickTabKind } from "../../main/services/catalog-service.js";
import { getTerminalApi } from "../lib/api-client.js";

export interface CartLine {
  readonly lineId: string;
  readonly itemId: string;
  readonly unitId: string;
  readonly batchId: string | null;
  readonly code: string;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly unitName: string;
  readonly factorToBaseMilli: bigint;
  readonly taxCode: string;
  readonly priceIncludesTax: boolean;
  readonly isWeighed: boolean;
  readonly stockOnHandMilli: bigint;
  readonly qtyMilli: bigint;
  readonly unitPricePaisa: bigint;
  readonly lineDiscountPaisa: bigint;
  readonly priceOverrideReason: string | null;
}

export type TerminalViewId =
  | "checkout"
  | "shifts"
  | "purchasing"
  | "stock"
  | "customers"
  | "expenses"
  | "import"
  | "reports"
  | "users"
  | "backup"
  | "hardware";

export interface LastFinalizedBanner {
  readonly saleId: string;
  readonly number: string;
  readonly totalPaisa: bigint;
  readonly tenderedCashPaisa: bigint;
  readonly changeDuePaisa: bigint;
  readonly fbrOffline: boolean;
  readonly printJobId: string | null;
  readonly printStatus: "PRINTED" | "FAILED" | "QUEUED" | "SKIPPED";
  readonly printError: string | null;
}

export type ActiveModal =
  | null
  | { readonly kind: "payment" }
  | { readonly kind: "discount" }
  | { readonly kind: "customer" }
  | { readonly kind: "recall" }
  | { readonly kind: "quick_add"; readonly barcode: string }
  | { readonly kind: "price_check" }
  | { readonly kind: "help" }
  | { readonly kind: "manager" }
  | { readonly kind: "price_override"; readonly lineId: string }
  | { readonly kind: "weighed_prompt"; readonly item: CatalogItemWire }
  | {
      readonly kind: "qty_guard";
      readonly item: CatalogItemWire;
      readonly qtyMilli: bigint;
      readonly overrideUnitPricePaisa?: bigint;
    }
  | { readonly kind: "void_line_reason"; readonly lineId: string }
  | { readonly kind: "drawer_approval" }
  | { readonly kind: "status_connectivity" }
  | { readonly kind: "status_fbr" }
  | { readonly kind: "switch_user" };

export interface CheckoutBannerMessage {
  readonly tone: "info" | "success" | "warning" | "danger";
  readonly title: string;
  readonly actionText?: string;
  readonly details?: string;
  readonly unknownBarcode?: string;
  readonly retryPrintJobId?: string;
}

interface CheckoutState {
  readonly loading: boolean;
  readonly activeView: TerminalViewId;
  readonly bootstrap: TerminalBootstrapWire | null;
  readonly taxCodes: readonly TaxCode[];
  readonly draftId: string;
  readonly lines: readonly CartLine[];
  readonly selectedLineId: string | null;
  readonly lastChangedLineId: string | null;
  readonly customer: CustomerWire | null;
  readonly billDiscountPaisa: bigint;
  readonly paymentStarted: boolean;
  readonly pendingMultiplierMilli: bigint | null;
  readonly recoveredDraft: HydratedDraftWire | null;
  readonly heldBills: readonly HeldBillSummaryWire[];
  readonly activeTab: QuickTabKind;
  readonly selectedCategoryId: string | null;
  readonly quickItems: readonly CatalogItemWire[];
  readonly activeModal: ActiveModal;
  readonly banner: CheckoutBannerMessage | null;
  readonly toast: string | null;
  readonly lastFinalized: LastFinalizedBanner | null;
  readonly finalizing: boolean;
  readonly scanFlashError: boolean;
  readonly locale: LocaleCode;
  readonly theme: ThemeName;
  readonly density: DensityMode;
  readonly grouping: GroupingStyle;
  readonly numerals: DigitStyle;
  readonly soundVolume: number;

  initialize(): Promise<void>;
  setActiveView(view: TerminalViewId): void;
  setLocale(locale: LocaleCode): void;
  toggleLocale(): void;
  toggleTheme(): void;
  setDensity(density: DensityMode): void;
  setGrouping(grouping: GroupingStyle): void;
  setNumerals(numerals: DigitStyle): void;
  setActiveTab(tab: QuickTabKind, categoryId?: string | null): Promise<void>;
  setSelectedLineId(lineId: string | null): void;
  setPendingMultiplier(qtyMilli: bigint | null): void;
  setActiveModal(modal: ActiveModal): void;
  setBanner(banner: CheckoutBannerMessage | null): void;
  showToast(message: string): void;
  clearLastFinalized(): void;
  triggerScanFlashError(): void;
  addOrIncrementItem(
    item: CatalogItemWire,
    qtyMilli: bigint,
    overrideUnitPricePaisa?: bigint,
  ): void;
  adjustLineQty(lineId: string, deltaMilli: bigint): void;
  removeLineImmediate(lineId: string): void;
  applyLineDiscount(lineId: string, discountPaisa: bigint): void;
  applyBillDiscount(discountPaisa: bigint): void;
  applyPriceOverride(lineId: string, newPricePaisa: bigint, reason: string): void;
  attachCustomer(customer: CustomerWire | null): void;
  markPaymentStarted(): void;
  resumeRecoveredDraft(): void;
  discardRecoveredDraft(): Promise<void>;
  holdCurrentBill(): Promise<void>;
  recallBill(draftId: string): Promise<void>;
  completeFinalizedBill(result: {
    readonly saleId: string;
    readonly number: string;
    readonly totalPaisa: bigint;
    readonly tenderedCashPaisa: bigint;
    readonly changeDuePaisa: bigint;
    readonly nextDraftId: string;
    readonly printJobId: string | null;
    readonly printStatus: "PRINTED" | "FAILED" | "QUEUED" | "SKIPPED";
    readonly printError: string | null;
  }): void;
  setFinalizing(val: boolean): void;
  refreshHeldBills(): Promise<void>;
}

let lineCounter = 0;
function nextLineId(): string {
  lineCounter += 1;
  return `line-${lineCounter}`;
}

let pendingDraftState: CheckoutState | null = null;
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;
let draftSaveInFlight: Promise<void> | null = null;

function buildDraftPayload(state: CheckoutState) {
  const boot = state.bootstrap;
  if (!boot) return null;
  return {
    draftId: state.draftId,
    shiftId: boot.shift.id,
    cashierId: boot.cashier.userId,
    customerId: state.customer?.id ?? null,
    billDiscountPaisa: bigintToWire(state.billDiscountPaisa),
    paymentStarted: state.paymentStarted,
    lines: state.lines.map((l) => ({
      lineId: l.lineId,
      itemId: l.itemId,
      unitId: l.unitId,
      batchId: l.batchId,
      qtyMilli: bigintToWire(l.qtyMilli),
      unitPricePaisa: bigintToWire(l.unitPricePaisa),
      lineDiscountPaisa: bigintToWire(l.lineDiscountPaisa),
      priceOverrideReason: l.priceOverrideReason,
    })),
  };
}

function drainDraftSaves(): Promise<void> {
  if (draftSaveInFlight) return draftSaveInFlight;
  const nextState = pendingDraftState;
  pendingDraftState = null;
  if (!nextState) return Promise.resolve();
  const payload = buildDraftPayload(nextState);
  if (!payload) return Promise.resolve();

  const run: Promise<void> = getTerminalApi()
    .saveDraft(payload)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      draftSaveInFlight = null;
      if (pendingDraftState && !draftSaveTimer) {
        void drainDraftSaves();
      }
    });
  draftSaveInFlight = run;
  return run;
}

function enqueueDraftSave(state: CheckoutState, delayMs = 500): void {
  if (!state.bootstrap) return;
  pendingDraftState = state;
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
  }
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    void drainDraftSaves();
  }, delayMs);
}

export function cancelPendingDraftSave(): void {
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
  pendingDraftState = null;
}

async function waitInFlightDraftSave(): Promise<void> {
  cancelPendingDraftSave();
  if (draftSaveInFlight) {
    await draftSaveInFlight;
  }
}

export function hydrateWireLines(draft: HydratedDraftWire): CartLine[] {
  return draft.lines.map((l) => ({
    lineId: l.lineId,
    itemId: l.itemId,
    unitId: l.unitId,
    batchId: l.batchId,
    code: l.code,
    nameEn: l.nameEn,
    nameUr: l.nameUr,
    unitName: l.unitName,
    factorToBaseMilli: bigintFromWire(l.factorToBaseMilli),
    taxCode: l.taxCode,
    priceIncludesTax: l.priceIncludesTax,
    isWeighed: l.isWeighed,
    stockOnHandMilli: bigintFromWire(l.stockOnHandMilli),
    qtyMilli: bigintFromWire(l.qtyMilli),
    unitPricePaisa: bigintFromWire(l.unitPricePaisa),
    lineDiscountPaisa: bigintFromWire(l.lineDiscountPaisa),
    priceOverrideReason: l.priceOverrideReason,
  }));
}

const lineCalcCache = new WeakMap<
  CartLine,
  {
    readonly taxKey: string;
    readonly computed: ComputedInvoiceTotals["lines"][number];
  }
>();

export function computeCartTotals(
  lines: readonly CartLine[],
  billDiscountPaisa: bigint,
  taxCodes: readonly TaxCode[],
  businessDate: string,
): ComputedInvoiceTotals {
  if (lines.length === 0) {
    return {
      lines: [],
      subtotal: Money.zero(),
      lineDiscountTotal: Money.zero(),
      billDiscountTotal: Money.zero(),
      discountTotal: Money.zero(),
      taxableNetTotal: Money.zero(),
      taxTotal: Money.zero(),
      total: Money.zero(),
    };
  }

  const fallbackTax: TaxCode = taxCodes[0] ?? {
    code: "EXEMPT",
    label: "Exempt",
    rateBp: 0n,
    kind: "exempt",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    flags: {},
  };

  const activeTaxMap = new Map<string, TaxCode>();
  for (const tc of taxCodes) {
    if (!activeTaxMap.has(tc.code)) {
      const resolved = findActiveTaxCode(taxCodes, tc.code, businessDate);
      if (resolved) activeTaxMap.set(tc.code, resolved);
    }
  }

  // Fast incremental path when there is no bill-level discount: each immutable CartLine's
  // domain calculation is cached by reference so scanning line #201 evaluates only 1 new line.
  if (billDiscountPaisa === 0n) {
    const computedLines: ComputedInvoiceTotals["lines"][number][] = [];
    let subtotalPaisa = 0n;
    let lineDiscPaisa = 0n;
    let taxableNetPaisa = 0n;
    let taxPaisa = 0n;
    let totalPaisa = 0n;

    for (const l of lines) {
      const tc = activeTaxMap.get(l.taxCode) ?? fallbackTax;
      const taxKey = `${tc.code}:${tc.rateBp}:${tc.kind}:${businessDate}`;
      const cached = lineCalcCache.get(l);
      let calc: ComputedInvoiceTotals["lines"][number];
      if (cached && cached.taxKey === taxKey) {
        calc = cached.computed;
      } else {
        const single = computeInvoiceTotals({
          lines: [
            {
              id: l.lineId,
              unitPrice: Money.fromPaisa(l.unitPricePaisa),
              quantity: Quantity.fromMilli(l.qtyMilli),
              lineDiscount: Money.fromPaisa(l.lineDiscountPaisa),
              taxCode: tc,
              priceIncludesTax: l.priceIncludesTax,
            },
          ],
          billDiscount: Money.zero(),
        });
        const first = single.lines[0];
        if (!first) continue;
        calc = first;
        lineCalcCache.set(l, { taxKey, computed: calc });
      }
      computedLines.push(calc);
      subtotalPaisa += calc.grossValue.paisa;
      lineDiscPaisa += calc.lineDiscount.paisa;
      taxableNetPaisa += calc.taxableNet.paisa;
      taxPaisa += calc.tax.paisa;
      totalPaisa += calc.lineTotal.paisa;
    }

    return {
      lines: computedLines,
      subtotal: Money.fromPaisa(subtotalPaisa),
      lineDiscountTotal: Money.fromPaisa(lineDiscPaisa),
      billDiscountTotal: Money.zero(),
      discountTotal: Money.fromPaisa(lineDiscPaisa),
      taxableNetTotal: Money.fromPaisa(taxableNetPaisa),
      taxTotal: Money.fromPaisa(taxPaisa),
      total: Money.fromPaisa(totalPaisa),
    };
  }

  return computeInvoiceTotals({
    lines: lines.map((l) => {
      const tc = activeTaxMap.get(l.taxCode) ?? fallbackTax;
      return {
        id: l.lineId,
        unitPrice: Money.fromPaisa(l.unitPricePaisa),
        quantity: Quantity.fromMilli(l.qtyMilli),
        lineDiscount: Money.fromPaisa(l.lineDiscountPaisa),
        taxCode: tc,
        priceIncludesTax: l.priceIncludesTax,
      };
    }),
    billDiscount: Money.fromPaisa(billDiscountPaisa),
  });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let flashTimer: ReturnType<typeof setTimeout> | null = null;

export const useCheckoutStore = create<CheckoutState>((set, get) => ({
  loading: true,
  activeView: "checkout",
  bootstrap: null,
  taxCodes: [],
  draftId: "draft-init",
  lines: [],
  selectedLineId: null,
  lastChangedLineId: null,
  customer: null,
  billDiscountPaisa: 0n,
  paymentStarted: false,
  pendingMultiplierMilli: null,
  recoveredDraft: null,
  heldBills: [],
  activeTab: "frequent",
  selectedCategoryId: null,
  quickItems: [],
  activeModal: null,
  banner: null,
  toast: null,
  lastFinalized: null,
  finalizing: false,
  scanFlashError: false,
  locale: "en",
  theme: "light",
  density: "comfortable",
  grouping: "international",
  numerals: "latin",
  soundVolume: 0.2,

  async initialize() {
    if (!get().bootstrap) {
      set({ loading: true });
    }
    const api = getTerminalApi();
    const [boot, quickItems] = await Promise.all([
      api.bootstrap(),
      api.listQuickTab("frequent", null, 16),
    ]);
    const taxCodes: TaxCode[] = boot.taxCodes.map((tc) => ({
      code: tc.code,
      label: tc.label,
      rateBp: bigintFromWire(tc.rateBp),
      kind: tc.kind,
      effectiveFrom: tc.effectiveFrom,
      effectiveTo: tc.effectiveTo,
      flags: tc.flags,
    }));

    set({
      loading: false,
      bootstrap: boot,
      taxCodes,
      draftId: boot.nextDraftId,
      recoveredDraft: boot.recoveredDraft,
      heldBills: boot.heldBills,
      quickItems,
    });
  },

  setActiveView(view) {
    set({ activeView: view });
  },

  setLocale(locale) {
    set({ locale });
  },

  toggleLocale() {
    set((s) => ({ locale: s.locale === "en" ? "ur" : "en" }));
  },

  toggleTheme() {
    set((s) => ({ theme: s.theme === "light" ? "dark" : "light" }));
  },

  setDensity(density) {
    set({ density });
  },

  setGrouping(grouping) {
    set({ grouping });
  },

  setNumerals(numerals) {
    set({ numerals });
  },

  async setActiveTab(tab, categoryId = null) {
    set({ activeTab: tab, selectedCategoryId: categoryId });
    const items = await getTerminalApi().listQuickTab(tab, categoryId, 16);
    set({ quickItems: items });
  },

  setSelectedLineId(lineId) {
    set({ selectedLineId: lineId });
  },

  setPendingMultiplier(qtyMilli) {
    set({ pendingMultiplierMilli: qtyMilli });
  },

  setActiveModal(modal) {
    set({ activeModal: modal });
  },

  setBanner(banner) {
    set({ banner });
  },

  showToast(message) {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = setTimeout(() => {
      set({ toast: null });
    }, 4000);
  },

  clearLastFinalized() {
    set({ lastFinalized: null });
  },

  triggerScanFlashError() {
    if (flashTimer) clearTimeout(flashTimer);
    set({ scanFlashError: true });
    flashTimer = setTimeout(() => {
      set({ scanFlashError: false });
    }, 650);
  },

  addOrIncrementItem(entry, qtyMilli, overrideUnitPricePaisa) {
    const unitPricePaisa = overrideUnitPricePaisa ?? bigintFromWire(entry.effectivePricePaisa);
    const factorToBaseMilli = bigintFromWire(entry.unit.factorToBaseMilli);
    const stockOnHandMilli = bigintFromWire(entry.stockOnHandMilli);

    set((state) => {
      // Starting a new scan clears the previous bill's Change Due screen automatically (Blueprint 7.5)
      const existingIdx =
        overrideUnitPricePaisa === undefined
          ? state.lines.findIndex(
              (l) =>
                l.itemId === entry.item.id &&
                l.unitId === entry.unit.id &&
                l.unitPricePaisa === unitPricePaisa &&
                l.priceOverrideReason === null,
            )
          : -1;

      let nextLines: CartLine[];
      let changedId: string;

      if (existingIdx >= 0) {
        const existing = state.lines[existingIdx];
        if (!existing) return state;
        changedId = existing.lineId;
        nextLines = state.lines.map((l, idx) =>
          idx === existingIdx ? { ...l, qtyMilli: l.qtyMilli + qtyMilli } : l,
        );
      } else {
        changedId = nextLineId();
        nextLines = [
          ...state.lines,
          {
            lineId: changedId,
            itemId: entry.item.id,
            unitId: entry.unit.id,
            batchId: null,
            code: entry.item.code,
            nameEn: entry.item.nameEn,
            nameUr: entry.item.nameUr,
            unitName: entry.unit.unitName,
            factorToBaseMilli,
            taxCode: entry.item.taxCode,
            priceIncludesTax: entry.item.priceIncludesTax,
            isWeighed: entry.item.isWeighed,
            stockOnHandMilli,
            qtyMilli,
            unitPricePaisa,
            lineDiscountPaisa: 0n,
            priceOverrideReason: null,
          },
        ];
      }

      const nextState: CheckoutState = {
        ...state,
        lines: nextLines,
        selectedLineId: changedId,
        lastChangedLineId: changedId,
        pendingMultiplierMilli: null,
        lastFinalized: null,
        banner: null,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  adjustLineQty(lineId, deltaMilli) {
    set((state) => {
      const target = state.lines.find((l) => l.lineId === lineId);
      if (!target) return state;
      const nextQty = target.qtyMilli + deltaMilli;
      if (nextQty <= 0n) {
        return state;
      }
      const nextLines = state.lines.map((l) =>
        l.lineId === lineId ? { ...l, qtyMilli: nextQty } : l,
      );
      const nextState: CheckoutState = {
        ...state,
        lines: nextLines,
        lastChangedLineId: lineId,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  removeLineImmediate(lineId) {
    set((state) => {
      const idx = state.lines.findIndex((l) => l.lineId === lineId);
      if (idx < 0) return state;
      const nextLines = state.lines.filter((l) => l.lineId !== lineId);
      const nextSelected = nextLines[Math.min(idx, nextLines.length - 1)]?.lineId ?? null;
      const nextState: CheckoutState = {
        ...state,
        lines: nextLines,
        selectedLineId: nextSelected,
        lastChangedLineId: null,
        billDiscountPaisa: nextLines.length === 0 ? 0n : state.billDiscountPaisa,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  applyLineDiscount(lineId, discountPaisa) {
    set((state) => {
      const nextLines = state.lines.map((l) =>
        l.lineId === lineId ? { ...l, lineDiscountPaisa: discountPaisa } : l,
      );
      const nextState: CheckoutState = {
        ...state,
        lines: nextLines,
        lastChangedLineId: lineId,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  applyBillDiscount(discountPaisa) {
    set((state) => {
      const nextState: CheckoutState = {
        ...state,
        billDiscountPaisa: discountPaisa,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  applyPriceOverride(lineId, newPricePaisa, reason) {
    set((state) => {
      const nextLines = state.lines.map((l) =>
        l.lineId === lineId
          ? { ...l, unitPricePaisa: newPricePaisa, priceOverrideReason: reason }
          : l,
      );
      const nextState: CheckoutState = {
        ...state,
        lines: nextLines,
        lastChangedLineId: lineId,
      };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  attachCustomer(customer) {
    set((state) => {
      const nextState: CheckoutState = { ...state, customer };
      enqueueDraftSave(nextState);
      return nextState;
    });
  },

  markPaymentStarted() {
    set((state) => {
      if (state.paymentStarted) return state;
      const nextState: CheckoutState = { ...state, paymentStarted: true };
      enqueueDraftSave(nextState, 800);
      return nextState;
    });
  },

  resumeRecoveredDraft() {
    const recovered = get().recoveredDraft;
    if (!recovered) return;
    const lines = hydrateWireLines(recovered);
    set({
      draftId: recovered.draftId,
      lines,
      selectedLineId: lines[lines.length - 1]?.lineId ?? null,
      customer: recovered.customer,
      billDiscountPaisa: bigintFromWire(recovered.billDiscountPaisa),
      paymentStarted: recovered.paymentStarted,
      recoveredDraft: null,
      lastFinalized: null,
      banner: null,
    });
  },

  async discardRecoveredDraft() {
    const recovered = get().recoveredDraft;
    if (!recovered) return;
    await getTerminalApi().discardDraft(recovered.draftId);
    set({ recoveredDraft: null });
  },

  async holdCurrentBill() {
    const state = get();
    const boot = state.bootstrap;
    if (!boot || state.lines.length === 0) return;

    await waitInFlightDraftSave();
    const res = await getTerminalApi().holdBill({
      draftId: state.draftId,
      shiftId: boot.shift.id,
      cashierId: boot.cashier.userId,
      customerId: state.customer?.id ?? null,
      billDiscountPaisa: bigintToWire(state.billDiscountPaisa),
      paymentStarted: state.paymentStarted,
      lines: state.lines.map((l) => ({
        lineId: l.lineId,
        itemId: l.itemId,
        unitId: l.unitId,
        batchId: l.batchId,
        qtyMilli: bigintToWire(l.qtyMilli),
        unitPricePaisa: bigintToWire(l.unitPricePaisa),
        lineDiscountPaisa: bigintToWire(l.lineDiscountPaisa),
        priceOverrideReason: l.priceOverrideReason,
      })),
    });

    set({
      draftId: res.nextDraftId,
      lines: [],
      selectedLineId: null,
      lastChangedLineId: null,
      customer: null,
      billDiscountPaisa: 0n,
      paymentStarted: false,
      pendingMultiplierMilli: null,
      heldBills: res.heldBills,
      lastFinalized: null,
    });
  },

  async recallBill(draftId) {
    const current = get();
    // If there are items on the current draft, automatically hold them so nothing is ever lost (Blueprint 7.1 #6)
    if (current.lines.length > 0 && current.draftId !== draftId) {
      await get().holdCurrentBill();
    }

    const recalled = await getTerminalApi().recallHeldBill(draftId);
    const heldBills = await getTerminalApi().listHeldBills();
    const lines = hydrateWireLines(recalled);

    set({
      draftId: recalled.draftId,
      lines,
      selectedLineId: lines[lines.length - 1]?.lineId ?? null,
      lastChangedLineId: null,
      customer: recalled.customer,
      billDiscountPaisa: bigintFromWire(recalled.billDiscountPaisa),
      paymentStarted: recalled.paymentStarted,
      heldBills,
      activeModal: null,
      lastFinalized: null,
      banner: null,
    });
  },

  completeFinalizedBill(result) {
    cancelPendingDraftSave();
    set((state) => ({
      draftId: result.nextDraftId,
      lines: [],
      selectedLineId: null,
      lastChangedLineId: null,
      customer: null,
      billDiscountPaisa: 0n,
      paymentStarted: false,
      pendingMultiplierMilli: null,
      activeModal: null,
      finalizing: false,
      banner: null,
      lastFinalized: {
        saleId: result.saleId,
        number: result.number,
        totalPaisa: result.totalPaisa,
        tenderedCashPaisa: result.tenderedCashPaisa,
        changeDuePaisa: result.changeDuePaisa,
        fbrOffline: false,
        printJobId: result.printJobId,
        printStatus: result.printStatus,
        printError: result.printError,
      },
      bootstrap: state.bootstrap
        ? {
            ...state.bootstrap,
            status: {
              ...state.bootstrap.status,
              outboxCount: state.bootstrap.status.outboxCount + 1,
            },
          }
        : null,
    }));
  },

  setFinalizing(val) {
    set({ finalizing: val });
  },

  async refreshHeldBills() {
    const heldBills = await getTerminalApi().listHeldBills();
    set({ heldBills });
  },
}));
