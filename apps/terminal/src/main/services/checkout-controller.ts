/**
 * Module invariants (Blueprint M1, M4, M8, M11, 5.2-5.4):
 * - Single main-process orchestrator backing both Electron IPC and local dev/E2E loopback bridge.
 * - All monetary values remain bigint paisa and quantities bigint milli-units internally.
 * - Drafts and held bills persist in SQLite sales (DRAFT/HELD) with held_at and draft_meta_json,
 *   surviving crashes and app restarts, and promote atomically to FINALIZED inside SalesService.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import {
  computeInvoiceTotals,
  divRoundHalfUp,
  DomainError,
  findActiveTaxCode,
  formatPkr,
  Money,
  Quantity,
  type Clock,
} from "@mart-pos/domain";
import {
  DEFAULT_QTY_GUARD_THRESHOLD_MILLI,
  DEFAULT_SCALE_BARCODE_CONFIG,
  parseScaleBarcode,
  type ScaleBarcodeConfig,
} from "../../renderer/lib/scanner.js";
import {
  bigintFromWire,
  bigintToWire,
  DrawerAuditRequestSchema,
  DraftIdRequestSchema,
  FinalizeBillRequestSchema,
  LookupBarcodeRequestSchema,
  PreviewReceiptRequestSchema,
  QuickAddItemRequestSchema,
  QuickTabRequestSchema,
  ReprintSaleRequestSchema,
  RetryPrintJobRequestSchema,
  SaveDraftRequestSchema,
  SearchCustomersRequestSchema,
  SearchItemsRequestSchema,
  SetSimulatedPrinterFaultRequestSchema,
  TestDrawerRequestSchema,
  TestPrintRequestSchema,
  TestScaleBarcodeRequestSchema,
  UpdatePrinterConfigRequestSchema,
  VerifyManagerApprovalRequestSchema,
  VoidLineAuditRequestSchema,
  type CatalogItemWire,
  type CustomerWire,
  type DraftLineHydratedWire,
  type HeldBillSummaryWire,
  type HydratedDraftWire,
  type LookupBarcodeResponseWire,
  type TerminalBootstrapWire,
} from "../../shared/ipc.js";
import {
  FakePrinter,
  HardwareDiagnosticsService,
  PrintQueueService,
  type PrinterConfig,
} from "../hardware/index.js";
import { AuditService } from "./audit-service.js";
import { AuthService } from "./auth-service.js";
import {
  CatalogService,
  type BarcodeLookupResult,
  type CatalogItemSummary,
  type QuickTabKind,
} from "./catalog-service.js";
import { CustomerService, type CustomerSummary } from "./customer-service.js";
import { SalesService, type FinalizedBillResult } from "./sales-service.js";
import { ShiftService } from "./shift-service.js";
import { StockService } from "./stock-service.js";
import type { FinalizeBillInput } from "@mart-pos/schemas";

export interface DraftLineInput {
  readonly lineId: string;
  readonly itemId: string;
  readonly unitId: string;
  readonly batchId: string | null;
  readonly qtyMilli: bigint;
  readonly unitPricePaisa: bigint;
  readonly lineDiscountPaisa: bigint;
  readonly priceOverrideReason: string | null;
}

export interface SaveDraftInput {
  readonly draftId: string;
  readonly shiftId: string;
  readonly cashierId: string;
  readonly customerId: string | null;
  readonly billDiscountPaisa: bigint;
  readonly paymentStarted: boolean;
  readonly note?: string | undefined;
  readonly lines: readonly DraftLineInput[];
}

export interface QuickAddItemInput {
  readonly requesterUserId: string;
  readonly barcode: string;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly baseUnit: string;
  readonly taxCode: string;
  readonly pricePaisa: bigint;
  readonly priceIncludesTax: boolean;
  readonly managerApproval?:
    | {
        readonly approverLogin: string;
        readonly approverPin: string;
        readonly reason: string;
      }
    | undefined;
}

interface StoredDraftMeta {
  readonly billDiscountPaisa: string;
  readonly paymentStarted: boolean;
  readonly note: string | null;
  readonly heldAtEpochMs: number | null;
  readonly lines: readonly {
    readonly lineId: string;
    readonly itemId: string;
    readonly unitId: string;
    readonly batchId: string | null;
    readonly qtyMilli: string;
    readonly unitPricePaisa: string;
    readonly lineDiscountPaisa: string;
    readonly priceOverrideReason: string | null;
  }[];
}

export type BarcodeResolution =
  | {
      readonly kind: "found";
      readonly item: BarcodeLookupResult["item"];
      readonly unit: BarcodeLookupResult["unit"];
      readonly effectivePricePaisa: bigint;
      readonly stockOnHandMilli: bigint;
      readonly qtyMilli: bigint;
      readonly overrideUnitPricePaisa?: bigint;
    }
  | { readonly kind: "not_found"; readonly barcode: string };

export interface HeldBillSummary {
  readonly draftId: string;
  readonly customerName: string | null;
  readonly note: string | null;
  readonly lineCount: number;
  readonly totalPaisa: bigint;
  readonly heldAt: string;
  readonly ageSeconds: number;
}

export interface HydratedDraft {
  readonly draftId: string;
  readonly shiftId: string;
  readonly cashierId: string;
  readonly customer: CustomerSummary | null;
  readonly billDiscountPaisa: bigint;
  readonly paymentStarted: boolean;
  readonly note: string | null;
  readonly heldAt: string | null;
  readonly lines: readonly (DraftLineInput & {
    readonly code: string;
    readonly nameEn: string;
    readonly nameUr: string;
    readonly unitName: string;
    readonly factorToBaseMilli: bigint;
    readonly taxCode: string;
    readonly priceIncludesTax: boolean;
    readonly isWeighed: boolean;
    readonly stockOnHandMilli: bigint;
  })[];
}

export const DEFAULT_CASHIER_DISCOUNT_CAP_BP = 500n; // 5%
export const DEFAULT_CASHIER_DISCOUNT_CAP_PAISA = 50_000n; // Rs 500.00

function toCatalogItemWire(entry: BarcodeLookupResult | CatalogItemSummary): CatalogItemWire {
  const base: CatalogItemWire = {
    item: entry.item,
    unit: {
      id: entry.unit.id,
      unitName: entry.unit.unitName,
      factorToBaseMilli: bigintToWire(entry.unit.factorToBaseMilli),
      priceOverridePaisa:
        entry.unit.priceOverridePaisa !== null ? bigintToWire(entry.unit.priceOverridePaisa) : null,
    },
    effectivePricePaisa: bigintToWire(entry.effectivePricePaisa),
    stockOnHandMilli: bigintToWire(entry.stockOnHandMilli),
    ...("primaryBarcode" in entry ? { primaryBarcode: entry.primaryBarcode } : {}),
    ...("categoryId" in entry ? { categoryId: entry.categoryId } : {}),
  };
  return base;
}

function toCustomerWire(c: CustomerSummary): CustomerWire {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    customerGroup: c.customerGroup,
    creditLimitPaisa: bigintToWire(c.creditLimitPaisa),
    balancePaisa: bigintToWire(c.balancePaisa),
    availableCreditPaisa: bigintToWire(c.availableCreditPaisa),
  };
}

function toHydratedDraftWire(draft: HydratedDraft): HydratedDraftWire {
  return {
    draftId: draft.draftId,
    shiftId: draft.shiftId,
    cashierId: draft.cashierId,
    customer: draft.customer ? toCustomerWire(draft.customer) : null,
    billDiscountPaisa: bigintToWire(draft.billDiscountPaisa),
    paymentStarted: draft.paymentStarted,
    note: draft.note,
    heldAt: draft.heldAt,
    lines: draft.lines.map((line): DraftLineHydratedWire => ({
      lineId: line.lineId,
      itemId: line.itemId,
      unitId: line.unitId,
      batchId: line.batchId,
      code: line.code,
      nameEn: line.nameEn,
      nameUr: line.nameUr,
      unitName: line.unitName,
      factorToBaseMilli: bigintToWire(line.factorToBaseMilli),
      taxCode: line.taxCode,
      priceIncludesTax: line.priceIncludesTax,
      isWeighed: line.isWeighed,
      stockOnHandMilli: bigintToWire(line.stockOnHandMilli),
      qtyMilli: bigintToWire(line.qtyMilli),
      unitPricePaisa: bigintToWire(line.unitPricePaisa),
      lineDiscountPaisa: bigintToWire(line.lineDiscountPaisa),
      priceOverrideReason: line.priceOverrideReason,
    })),
  };
}

function toHeldSummaryWire(h: HeldBillSummary): HeldBillSummaryWire {
  return {
    draftId: h.draftId,
    customerName: h.customerName,
    note: h.note,
    lineCount: h.lineCount,
    totalPaisa: bigintToWire(h.totalPaisa),
    heldAt: h.heldAt,
    ageSeconds: h.ageSeconds,
  };
}

export class CheckoutController {
  public readonly audit: AuditService;
  public readonly auth: AuthService;
  public readonly catalog: CatalogService;
  public readonly customers: CustomerService;
  public readonly stock: StockService;
  public readonly shifts: ShiftService;
  public readonly sales: SalesService;
  public readonly fakePrinter: FakePrinter;
  public readonly printQueue: PrintQueueService;
  public readonly hardware: HardwareDiagnosticsService;

  public constructor(
    public readonly conn: LocalDatabaseConnection,
    public readonly clock: Clock,
    public readonly tenantId: string,
    public readonly branchId: string,
    public readonly terminalCode: string,
    fakePrinter?: FakePrinter,
  ) {
    this.audit = new AuditService(conn, clock, tenantId, branchId, terminalCode);
    this.auth = new AuthService(conn, clock, this.audit, tenantId, branchId);
    this.catalog = new CatalogService(conn, clock, tenantId, branchId);
    this.customers = new CustomerService(conn, clock, tenantId);
    this.stock = new StockService(conn, clock, tenantId, branchId);
    this.shifts = new ShiftService(conn, clock, this.audit, tenantId, branchId, terminalCode);
    this.sales = new SalesService(
      conn,
      clock,
      this.stock,
      this.audit,
      tenantId,
      branchId,
      terminalCode,
    );
    this.fakePrinter = fakePrinter ?? new FakePrinter();
    let diagRef: HardwareDiagnosticsService | null = null;
    this.printQueue = new PrintQueueService(
      conn,
      clock,
      this.audit,
      tenantId,
      branchId,
      terminalCode,
      (): PrinterConfig => {
        if (!diagRef) {
          throw new DomainError("HARDWARE_NOT_READY", "Hardware service not initialized.");
        }
        return diagRef.getPrinterConfig();
      },
      this.fakePrinter,
    );
    diagRef = new HardwareDiagnosticsService(
      conn,
      clock,
      tenantId,
      branchId,
      terminalCode,
      this.fakePrinter,
      this.printQueue,
    );
    this.hardware = diagRef;
  }

  public static bootstrapDemoShop(
    conn: LocalDatabaseConnection,
    clock: Clock,
    options: { readonly extraCatalogItems?: number } = {},
  ): CheckoutController {
    const tenantId = "tenant-mart-1";
    const branchId = "branch-main";
    const terminalCode = "T01";
    const ctrl = new CheckoutController(conn, clock, tenantId, branchId, terminalCode);

    const existingUser = conn.raw
      .prepare("SELECT id FROM users WHERE tenant_id = ? LIMIT 1")
      .get(tenantId) as { id: string } | undefined;

    if (existingUser) {
      return ctrl;
    }

    let catStaplesId = "";
    conn.runInTransaction(() => {
      const cashierRole = ctrl.auth.createRole("Cashier", [
        "sell",
        "hold",
        "open_shift",
        "close_shift",
        "discount_line",
        "discount_bill",
      ]);
      const managerRole = ctrl.auth.createRole("Manager", [
        "sell",
        "hold",
        "open_shift",
        "close_shift",
        "discount_line",
        "discount_bill",
        "discount_unlimited",
        "edit_items",
        "change_prices",
        "price_override",
        "void_line",
        "credit_override",
        "no_sale_drawer_open",
      ]);

      const cashier = ctrl.auth.createUser({
        name: "Ali Raza",
        login: "ali",
        pin: "1234",
        roleId: cashierRole.id,
      });
      ctrl.auth.createUser({
        name: "Tariq Mahmood",
        login: "manager",
        pin: "9999",
        roleId: managerRole.id,
      });

      ctrl.shifts.openShift({ cashierId: cashier.id, openingFloatPaisa: 500_000n });

      ctrl.catalog.upsertTaxCode({
        code: "STD_18",
        label: "Standard 18%",
        rateBp: 1_800n,
        kind: "standard",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        flags: {},
      });
      ctrl.catalog.upsertTaxCode({
        code: "RED_10",
        label: "Reduced 10%",
        rateBp: 1_000n,
        kind: "reduced",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        flags: {},
      });
      ctrl.catalog.upsertTaxCode({
        code: "EXEMPT",
        label: "Exempt 0%",
        rateBp: 0n,
        kind: "exempt",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        flags: {},
      });

      const catStaples = ctrl.catalog.createCategory("Staples & Flour", 1);
      catStaplesId = catStaples.id;
      const catOil = ctrl.catalog.createCategory("Oil & Ghee", 2);
      const catTea = ctrl.catalog.createCategory("Tea & Dairy", 3);
      const catWeighed = ctrl.catalog.createCategory("Fresh & Weighed", 4);
      const catHousehold = ctrl.catalog.createCategory("Household", 5);

      ctrl.setSetting("shop.name", "Al-Madina Super Mart");
      ctrl.setSetting("checkout.scale_barcode_config", DEFAULT_SCALE_BARCODE_CONFIG);
      ctrl.setSetting(
        "checkout.cashier_discount_cap_bp",
        DEFAULT_CASHIER_DISCOUNT_CAP_BP.toString(),
      );
      ctrl.setSetting(
        "checkout.cashier_discount_cap_paisa",
        DEFAULT_CASHIER_DISCOUNT_CAP_PAISA.toString(),
      );
      ctrl.setSetting(
        "checkout.qty_guard_threshold_milli",
        DEFAULT_QTY_GUARD_THRESHOLD_MILLI.toString(),
      );

      const demoItems: readonly {
        readonly code: string;
        readonly barcode: string;
        readonly nameEn: string;
        readonly nameUr: string;
        readonly unit: string;
        readonly pricePaisa: bigint;
        readonly taxCode: string;
        readonly categoryId: string;
        readonly isWeighed?: boolean;
        readonly extraUnits?: readonly {
          readonly unitName: string;
          readonly factorToBaseMilli: bigint;
          readonly barcode: string;
          readonly priceOverridePaisa: bigint;
        }[];
      }[] = [
        {
          code: "SKU-00001",
          barcode: "8961000000001",
          nameEn: "Guard Basmati Rice 1kg",
          nameUr: "گارڈ باسمتی چاول 1 کلو",
          unit: "pkt",
          pricePaisa: 34_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
          extraUnits: [
            {
              unitName: "pack6",
              factorToBaseMilli: 6_000n,
              barcode: "8961000000101",
              priceOverridePaisa: 198_000n,
            },
          ],
        },
        {
          code: "SKU-00002",
          barcode: "8961000000002",
          nameEn: "Dalda Cooking Oil 1L",
          nameUr: "ڈالڈا کوکنگ آئل 1 لیٹر",
          unit: "pkt",
          pricePaisa: 52_000n,
          taxCode: "STD_18",
          categoryId: catOil.id,
          extraUnits: [
            {
              unitName: "carton5",
              factorToBaseMilli: 5_000n,
              barcode: "8961000000102",
              priceOverridePaisa: 255_000n,
            },
          ],
        },
        {
          code: "SKU-00003",
          barcode: "8961000000003",
          nameEn: "Chakki Atta 10kg",
          nameUr: "چکی آٹا 10 کلو",
          unit: "bag",
          pricePaisa: 125_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00004",
          barcode: "8961000000004",
          nameEn: "Tapal Danedar Tea 190g",
          nameUr: "ٹپال دانے دار چائے 190 گرام",
          unit: "pkt",
          pricePaisa: 46_000n,
          taxCode: "STD_18",
          categoryId: catTea.id,
          extraUnits: [
            {
              unitName: "box12",
              factorToBaseMilli: 12_000n,
              barcode: "8961000000104",
              priceOverridePaisa: 540_000n,
            },
          ],
        },
        {
          code: "SKU-00005",
          barcode: "8961000000005",
          nameEn: "Olpers Milk 1L",
          nameUr: "اولپرز دودھ 1 لیٹر",
          unit: "pkt",
          pricePaisa: 31_000n,
          taxCode: "STD_18",
          categoryId: catTea.id,
        },
        {
          code: "SKU-00006",
          barcode: "8961000000006",
          nameEn: "White Sugar 1kg",
          nameUr: "سفید چینی 1 کلو",
          unit: "kg",
          pricePaisa: 16_000n,
          taxCode: "STD_18",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00007",
          barcode: "8961000000007",
          nameEn: "Mezan Banaspati Ghee 1kg",
          nameUr: "میزان بناسپتی گھی 1 کلو",
          unit: "pkt",
          pricePaisa: 54_000n,
          taxCode: "STD_18",
          categoryId: catOil.id,
        },
        {
          code: "SKU-00008",
          barcode: "8961000000008",
          nameEn: "Daal Masoor 1kg",
          nameUr: "دال مسور 1 کلو",
          unit: "kg",
          pricePaisa: 29_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00009",
          barcode: "8961000000009",
          nameEn: "Surf Excel 1kg",
          nameUr: "سرف ایکسل 1 کلو",
          unit: "pkt",
          pricePaisa: 48_000n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00010",
          barcode: "8961000000010",
          nameEn: "Lux Bath Soap 120g",
          nameUr: "لکس صابن 120 گرام",
          unit: "pcs",
          pricePaisa: 14_500n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00011",
          barcode: "8961000000011",
          nameEn: "National Iodized Salt 800g",
          nameUr: "نیشنل آیوڈائزڈ نمک",
          unit: "pkt",
          pricePaisa: 7_500n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00012",
          barcode: "8961000000012",
          nameEn: "Shan Biryani Masala 50g",
          nameUr: "شان بریانی مصالحہ",
          unit: "box",
          pricePaisa: 13_000n,
          taxCode: "STD_18",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00013",
          barcode: "8961000000013",
          nameEn: "National Red Chilli 200g",
          nameUr: "نیشنل لال مرچ 200 گرام",
          unit: "pkt",
          pricePaisa: 32_000n,
          taxCode: "STD_18",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00014",
          barcode: "8961000000014",
          nameEn: "Kisan Canola Oil 1L",
          nameUr: "کسان کینولا آئل 1 لیٹر",
          unit: "btl",
          pricePaisa: 56_000n,
          taxCode: "STD_18",
          categoryId: catOil.id,
        },
        {
          code: "SKU-00015",
          barcode: "8961000000015",
          nameEn: "Nestle Everyday Tea Whitener 200g",
          nameUr: "نیسلے ایوری ڈے 200 گرام",
          unit: "pkt",
          pricePaisa: 38_000n,
          taxCode: "STD_18",
          categoryId: catTea.id,
        },
        {
          code: "SKU-00016",
          barcode: "8961000000016",
          nameEn: "Lipton Yellow Label 190g",
          nameUr: "لپٹن ییلو لیبل چائے",
          unit: "pkt",
          pricePaisa: 47_500n,
          taxCode: "STD_18",
          categoryId: catTea.id,
        },
        {
          code: "SKU-00017",
          barcode: "8961000000017",
          nameEn: "Daal Chana 1kg",
          nameUr: "دال چنا 1 کلو",
          unit: "kg",
          pricePaisa: 31_500n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00018",
          barcode: "8961000000018",
          nameEn: "Daal Moong 1kg",
          nameUr: "دال مونگ 1 کلو",
          unit: "kg",
          pricePaisa: 33_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00019",
          barcode: "8961000000019",
          nameEn: "Kabuli Chana 1kg",
          nameUr: "کابلی چنا 1 کلو",
          unit: "kg",
          pricePaisa: 39_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        {
          code: "SKU-00020",
          barcode: "8961000000020",
          nameEn: "Vim Dishwash Bar 250g",
          nameUr: "وم برتن دھونے کا صابن",
          unit: "pcs",
          pricePaisa: 9_500n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00021",
          barcode: "8961000000021",
          nameEn: "Harpic Toilet Cleaner 500ml",
          nameUr: "ہارپک کلینر 500 ملی لیٹر",
          unit: "btl",
          pricePaisa: 41_000n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00022",
          barcode: "8961000000022",
          nameEn: "Dettol Antiseptic 100ml",
          nameUr: "ڈیٹول 100 ملی لیٹر",
          unit: "btl",
          pricePaisa: 27_000n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00023",
          barcode: "8961000000023",
          nameEn: "Colgate Toothpaste 75g",
          nameUr: "کولگیٹ ٹوتھ پیسٹ",
          unit: "pcs",
          pricePaisa: 22_000n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00024",
          barcode: "8961000000024",
          nameEn: "Sunsilk Shampoo 185ml",
          nameUr: "سن سلک شیمپو",
          unit: "btl",
          pricePaisa: 44_000n,
          taxCode: "STD_18",
          categoryId: catHousehold.id,
        },
        {
          code: "SKU-00025",
          barcode: "8961000000025",
          nameEn: "Rooh Afza 800ml",
          nameUr: "روح افزا 800 ملی لیٹر",
          unit: "btl",
          pricePaisa: 52_500n,
          taxCode: "RED_10",
          categoryId: catTea.id,
        },
        {
          code: "SKU-00026",
          barcode: "8961000000026",
          nameEn: "Dawn Bread Large",
          nameUr: "ڈان ڈبل روٹی بڑی",
          unit: "pcs",
          pricePaisa: 23_000n,
          taxCode: "EXEMPT",
          categoryId: catStaples.id,
        },
        // Weighed items with 5-digit PLU codes for scale EAN-13 barcodes (prefix 20 weight / 21 price)
        {
          code: "00105",
          barcode: "8961000000105",
          nameEn: "Fresh Tomatoes (Weighed)",
          nameUr: "تازہ ٹماٹر (وزن)",
          unit: "kg",
          pricePaisa: 18_000n,
          taxCode: "EXEMPT",
          categoryId: catWeighed.id,
          isWeighed: true,
        },
        {
          code: "00106",
          barcode: "8961000000106",
          nameEn: "Fresh Onions (Weighed)",
          nameUr: "تازہ پیاز (وزن)",
          unit: "kg",
          pricePaisa: 14_000n,
          taxCode: "EXEMPT",
          categoryId: catWeighed.id,
          isWeighed: true,
        },
        {
          code: "00107",
          barcode: "8961000000107",
          nameEn: "Potatoes (Weighed)",
          nameUr: "آلو (وزن)",
          unit: "kg",
          pricePaisa: 12_000n,
          taxCode: "EXEMPT",
          categoryId: catWeighed.id,
          isWeighed: true,
        },
        {
          code: "00108",
          barcode: "8961000000108",
          nameEn: "Open Super Basmati (Weighed)",
          nameUr: "کھلا سپر باسمتی چاول (وزن)",
          unit: "kg",
          pricePaisa: 36_000n,
          taxCode: "EXEMPT",
          categoryId: catWeighed.id,
          isWeighed: true,
        },
      ];

      for (const item of demoItems) {
        const created = ctrl.catalog.createItem({
          code: item.code,
          nameEn: item.nameEn,
          nameUr: item.nameUr,
          receiptName: item.nameEn.slice(0, 36),
          categoryId: item.categoryId,
          baseUnit: item.unit,
          taxCode: item.taxCode,
          priceIncludesTax: true,
          trackBatch: false,
          isWeighed: item.isWeighed ?? false,
          reorderLevelMilli: 5_000n,
          pricePaisa: item.pricePaisa,
          primaryBarcode: item.barcode,
          ...(item.extraUnits ? { extraUnits: [...item.extraUnits] } : {}),
        });
        ctrl.stock.recordMovement({
          itemId: created.id,
          batchId: null,
          qtyDeltaMilli: 200_000n,
          reason: "purchase_receipt",
          sourceDocType: "opening",
          sourceDocId: "demo-open-1",
          costPaisa: item.pricePaisa - 2_000n > 0n ? item.pricePaisa - 2_000n : 0n,
        });
      }

      ctrl.customers.createCustomer({
        name: "Bilal Ahmed",
        phone: "0300-1234567",
        creditLimitPaisa: 50_000n,
      });
      ctrl.customers.createCustomer({
        name: "Sadia Khan",
        phone: "0321-9876543",
        creditLimitPaisa: 500_000n,
      });
      ctrl.customers.createCustomer({
        name: "Haji Traders",
        phone: "0333-5551122",
        creditLimitPaisa: 2_000_000n,
      });
    });

    // Optional large-catalog seed for 50,000-item search performance tests (Blueprint 1.4)
    const extraCount = options.extraCatalogItems ?? 0;
    if (extraCount > 0) {
      conn.runInTransaction(() => {
        const now = clock.nowUtcIso();
        const today = clock.todayBusinessDate();
        const itemStmt = conn.raw.prepare(
          `INSERT INTO items (
            id, tenant_id, code, name_en, name_ur, receipt_name, category_id, base_unit, tax_code,
            price_includes_tax, track_batch, is_weighed, reorder_level_milli, needs_review,
            active, created_at, updated_at, version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pcs', 'STD_18', 1, 0, 0, 5000, 0, 1, ?, ?, 1)`,
        );
        const unitStmt = conn.raw.prepare(
          `INSERT INTO item_units (
            id, tenant_id, item_id, unit_name, factor_to_base_milli, is_base,
            price_override_paisa, created_at, updated_at, version
          ) VALUES (?, ?, ?, 'pcs', 1000, 1, NULL, ?, ?, 1)`,
        );
        const bcStmt = conn.raw.prepare(
          `INSERT INTO item_barcodes (id, tenant_id, item_id, unit_id, barcode, is_primary, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`,
        );
        const priceStmt = conn.raw.prepare(
          `INSERT INTO item_prices (id, tenant_id, item_id, unit_id, price_list, price_paisa, effective_from, created_at)
           VALUES (?, ?, ?, ?, 'default', ?, ?, ?)`,
        );
        const ftsStmt = conn.raw.prepare(
          `INSERT INTO items_fts (item_id, tenant_id, code, barcodes, name_en, name_ur)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        const lvlStmt = conn.raw.prepare(
          `INSERT INTO stock_levels (tenant_id, branch_id, item_id, batch_id, batch_key, on_hand_milli, updated_at)
           VALUES (?, ?, ?, NULL, '', 100000, ?)`,
        );

        for (let i = 1; i <= extraCount; i += 1) {
          const id = `bulk-item-${i}`;
          const unitId = `bulk-unit-${i}`;
          const code = `BLK-${String(i).padStart(6, "0")}`;
          const barcode = `896500${String(i).padStart(7, "0")}`;
          const nameEn = `PakMart Grocery Pack ${i}`;
          const nameUr = `پاک مارٹ گروسری پیک ${i}`;
          const price = 15_000n + BigInt((i % 50) * 500);
          itemStmt.run(
            id,
            tenantId,
            code,
            nameEn,
            nameUr,
            nameEn.slice(0, 36),
            catStaplesId,
            now,
            now,
          );
          unitStmt.run(unitId, tenantId, id, now, now);
          bcStmt.run(`bulk-bc-${i}`, tenantId, id, unitId, barcode, now);
          priceStmt.run(`bulk-pr-${i}`, tenantId, id, unitId, price, today, now);
          ftsStmt.run(id, tenantId, code, barcode, nameEn, nameUr);
          lvlStmt.run(tenantId, branchId, id, now);
        }
      });
      // Update SQLite planner stats & checkpoint the bulk catalog seed out of WAL
      // so counter traffic starts from a clean persisted catalog (like a real mart PC).
      conn.raw.exec("ANALYZE;");
      conn.raw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    }

    return ctrl;
  }

  public setSetting(key: string, value: unknown): void {
    const now = this.clock.nowUtcIso();
    this.conn.raw
      .prepare(
        `INSERT INTO settings (id, tenant_id, scope, scope_id, key, value_json, created_at, updated_at, version)
         VALUES (?, ?, 'terminal', ?, ?, ?, ?, ?, 1)
         ON CONFLICT (tenant_id, scope, scope_id, key)
         DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, version = version + 1`,
      )
      .run(
        generateUuidV7(this.clock),
        this.tenantId,
        this.terminalCode,
        key,
        JSON.stringify(value),
        now,
        now,
      );
  }

  public getSetting<T>(key: string, fallback: T): T {
    const row = this.conn.raw
      .prepare(
        `SELECT value_json
         FROM settings
         WHERE tenant_id = ? AND scope = 'terminal' AND scope_id = ? AND key = ?`,
      )
      .get(this.tenantId, this.terminalCode, key) as { value_json: string } | undefined;
    if (!row) return fallback;
    return JSON.parse(row.value_json) as T;
  }

  public getBootstrapState(): TerminalBootstrapWire {
    const shiftRow = this.conn.raw
      .prepare(
        `SELECT s.id, s.cashier_id, s.opened_at, s.opening_float_paisa, u.name, u.login
         FROM shifts s
         JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.terminal_code = ? AND s.status = 'OPEN'
         LIMIT 1`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode) as
      | {
          id: string;
          cashier_id: string;
          opened_at: string;
          opening_float_paisa: number | bigint;
          name: string;
          login: string;
        }
      | undefined;

    if (!shiftRow) {
      throw new DomainError("SHIFT_NOT_OPEN", "Open a cashier shift before using checkout.");
    }

    const outboxRow = this.conn.raw
      .prepare("SELECT COUNT(*) AS c FROM outbox WHERE tenant_id = ? AND acked_at IS NULL")
      .get(this.tenantId) as { c: number };

    const taxCodes = this.catalog.listTaxCodes();
    const scaleConfig = this.getSetting<ScaleBarcodeConfig>(
      "checkout.scale_barcode_config",
      DEFAULT_SCALE_BARCODE_CONFIG,
    );
    const capBp = this.getSetting<string>(
      "checkout.cashier_discount_cap_bp",
      DEFAULT_CASHIER_DISCOUNT_CAP_BP.toString(),
    );
    const capPaisa = this.getSetting<string>(
      "checkout.cashier_discount_cap_paisa",
      DEFAULT_CASHIER_DISCOUNT_CAP_PAISA.toString(),
    );
    const qtyGuard = this.getSetting<string>(
      "checkout.qty_guard_threshold_milli",
      DEFAULT_QTY_GUARD_THRESHOLD_MILLI.toString(),
    );

    const recovered = this.getRecoveredDraft();
    const heldBills = this.listHeldBills();

    return {
      tenantId: this.tenantId,
      branchId: this.branchId,
      shopName: this.getSetting<string>("shop.name", "Mart POS"),
      terminalCode: this.terminalCode,
      businessDate: this.clock.todayBusinessDate(),
      cashier: {
        userId: shiftRow.cashier_id,
        name: shiftRow.name,
        login: shiftRow.login,
        permissions: this.auth.getUserPermissions(shiftRow.cashier_id),
      },
      shift: {
        id: shiftRow.id,
        openedAt: shiftRow.opened_at,
        openingFloatPaisa: bigintToWire(toBigIntValue(shiftRow.opening_float_paisa)),
      },
      taxCodes: taxCodes.map((tc) => ({
        code: tc.code,
        label: tc.label,
        rateBp: bigintToWire(tc.rateBp),
        kind: tc.kind,
        effectiveFrom: tc.effectiveFrom,
        effectiveTo: tc.effectiveTo,
        flags: tc.flags,
      })),
      categories: this.catalog.listCategories(),
      scaleConfig,
      cashierDiscountCapBp: capBp,
      cashierDiscountCapPaisa: capPaisa,
      qtyGuardThresholdMilli: qtyGuard,
      status: {
        connectivity: "Online",
        outboxCount: outboxRow.c,
        lastSyncText: "Local only",
        fbrMode: "Offline / Local",
        fbrStatus: "Confirmed",
        fbrPendingCount: 0,
      },
      nextDraftId: generateUuidV7(this.clock),
      recoveredDraft: recovered ? toHydratedDraftWire(recovered) : null,
      heldBills: heldBills.map(toHeldSummaryWire),
    };
  }

  public lookupBarcode(rawCode: string): BarcodeResolution {
    const trimmed = rawCode.trim();
    if (!trimmed) {
      return { kind: "not_found", barcode: "" };
    }

    const direct = this.catalog.findByBarcode(trimmed);
    if (direct) {
      return { kind: "found", ...direct, qtyMilli: 1_000n };
    }

    const scaleConfig = this.getSetting<ScaleBarcodeConfig>(
      "checkout.scale_barcode_config",
      DEFAULT_SCALE_BARCODE_CONFIG,
    );
    const decoded = parseScaleBarcode(trimmed, scaleConfig);
    if (decoded) {
      const byPlu = this.catalog.findByCode(decoded.itemCode);
      if (byPlu) {
        if (decoded.mode === "weight") {
          return { kind: "found", ...byPlu, qtyMilli: decoded.weightMilli };
        }
        if (byPlu.effectivePricePaisa > 0n) {
          const derivedQty = divRoundHalfUp(
            decoded.totalPricePaisa * 1_000n,
            byPlu.effectivePricePaisa,
          );
          const checkTotal = divRoundHalfUp(derivedQty * byPlu.effectivePricePaisa, 1_000n);
          if (derivedQty > 0n && checkTotal === decoded.totalPricePaisa) {
            return { kind: "found", ...byPlu, qtyMilli: derivedQty };
          }
        }
        return {
          kind: "found",
          ...byPlu,
          qtyMilli: 1_000n,
          overrideUnitPricePaisa: decoded.totalPricePaisa,
        };
      }
    }

    const byCode = this.catalog.findByCode(trimmed);
    if (byCode) {
      return { kind: "found", ...byCode, qtyMilli: 1_000n };
    }

    return { kind: "not_found", barcode: trimmed };
  }

  private computeDraftSummaryTotals(input: SaveDraftInput): {
    readonly subtotalPaisa: bigint;
    readonly discountPaisa: bigint;
    readonly taxPaisa: bigint;
    readonly totalPaisa: bigint;
  } {
    if (input.lines.length === 0) {
      return { subtotalPaisa: 0n, discountPaisa: 0n, taxPaisa: 0n, totalPaisa: 0n };
    }
    const taxCodes = this.catalog.listTaxCodes();
    const businessDate = this.clock.todayBusinessDate();
    const activeTaxByCode = new Map<string, (typeof taxCodes)[number]>();
    for (const tc of taxCodes) {
      if (!activeTaxByCode.has(tc.code)) {
        const resolved = findActiveTaxCode(taxCodes, tc.code, businessDate);
        if (resolved) activeTaxByCode.set(tc.code, resolved);
      }
    }
    const fallbackTax = taxCodes[0];
    if (!fallbackTax) {
      throw new DomainError("TAX_CODE_MISSING", "No active tax code found.");
    }
    const itemMetaStmt = this.conn.raw.prepare(
      "SELECT tax_code, price_includes_tax FROM items WHERE tenant_id = ? AND id = ?",
    );
    const calcLines = input.lines.map((line, idx) => {
      const metaRow = itemMetaStmt.get(this.tenantId, line.itemId) as
        { tax_code: string; price_includes_tax: number } | undefined;
      const tc = (metaRow ? activeTaxByCode.get(metaRow.tax_code) : undefined) ?? fallbackTax;
      return {
        id: String(idx + 1),
        unitPrice: Money.fromPaisa(line.unitPricePaisa),
        quantity: Quantity.fromMilli(line.qtyMilli),
        lineDiscount: Money.fromPaisa(line.lineDiscountPaisa),
        taxCode: tc,
        priceIncludesTax: metaRow ? metaRow.price_includes_tax === 1 : true,
      };
    });
    const computed = computeInvoiceTotals({
      lines: calcLines,
      billDiscount: Money.fromPaisa(input.billDiscountPaisa),
    });
    return {
      subtotalPaisa: computed.subtotal.paisa,
      discountPaisa: computed.discountTotal.paisa,
      taxPaisa: computed.taxTotal.paisa,
      totalPaisa: computed.total.paisa,
    };
  }

  private persistDraftOrHold(input: SaveDraftInput, targetStatus: "DRAFT" | "HELD"): void {
    const nowIso = this.clock.nowUtcIso();
    const nowMs = this.clock.nowEpochMs();
    const businessDate = this.clock.todayBusinessDate();
    const totals = this.computeDraftSummaryTotals(input);

    const meta: StoredDraftMeta = {
      billDiscountPaisa: bigintToWire(input.billDiscountPaisa),
      paymentStarted: input.paymentStarted,
      note: input.note?.trim() || null,
      heldAtEpochMs: targetStatus === "HELD" ? nowMs : null,
      lines: input.lines.map((line) => ({
        lineId: line.lineId,
        itemId: line.itemId,
        unitId: line.unitId,
        batchId: line.batchId,
        qtyMilli: bigintToWire(line.qtyMilli),
        unitPricePaisa: bigintToWire(line.unitPricePaisa),
        lineDiscountPaisa: bigintToWire(line.lineDiscountPaisa),
        priceOverrideReason: line.priceOverrideReason,
      })),
    };

    this.conn.runInTransaction(() => {
      const existing = this.conn.raw
        .prepare("SELECT id, status FROM sales WHERE tenant_id = ? AND draft_id = ?")
        .get(this.tenantId, input.draftId) as { id: string; status: string } | undefined;

      if (existing && existing.status === "FINALIZED") {
        return;
      }

      if (input.lines.length === 0 && targetStatus === "DRAFT") {
        if (existing) {
          this.conn.raw
            .prepare(
              `UPDATE sales
               SET status = 'VOIDED_DRAFT', draft_meta_json = NULL, held_at = NULL
               WHERE tenant_id = ? AND id = ? AND status IN ('DRAFT', 'HELD')`,
            )
            .run(this.tenantId, existing.id);
        }
        return;
      }

      if (existing) {
        this.conn.raw
          .prepare(
            `UPDATE sales
             SET customer_id = ?, subtotal_paisa = ?, discount_paisa = ?, tax_paisa = ?,
                 total_paisa = ?, status = ?, device_time = ?, business_date = ?,
                 held_at = ?, draft_meta_json = ?
             WHERE tenant_id = ? AND id = ?`,
          )
          .run(
            input.customerId,
            totals.subtotalPaisa,
            totals.discountPaisa,
            totals.taxPaisa,
            totals.totalPaisa,
            targetStatus,
            nowIso,
            businessDate,
            targetStatus === "HELD" ? nowIso : null,
            JSON.stringify(meta),
            this.tenantId,
            existing.id,
          );
      } else {
        this.conn.raw
          .prepare(
            `INSERT INTO sales (
              id, draft_id, number, tenant_id, branch_id, terminal_code, shift_id, cashier_id,
              customer_id, subtotal_paisa, discount_paisa, tax_paisa, rounding_paisa, total_paisa,
              status, fiscal_state, fiscal_number, device_time, business_date,
              prev_hash, hash, held_at, draft_meta_json, created_at
            ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'NONE', NULL, ?, ?, NULL, NULL, ?, ?, ?)`,
          )
          .run(
            generateUuidV7(this.clock),
            input.draftId,
            this.tenantId,
            this.branchId,
            this.terminalCode,
            input.shiftId,
            input.cashierId,
            input.customerId,
            totals.subtotalPaisa,
            totals.discountPaisa,
            totals.taxPaisa,
            totals.totalPaisa,
            targetStatus,
            nowIso,
            businessDate,
            targetStatus === "HELD" ? nowIso : null,
            JSON.stringify(meta),
            nowIso,
          );
      }
    });
  }

  public saveDraft(input: SaveDraftInput): void {
    this.persistDraftOrHold(input, "DRAFT");
  }

  public holdBill(input: SaveDraftInput): HeldBillSummary[] {
    if (input.lines.length === 0) {
      throw new DomainError("EMPTY_BILL_HOLD", "Add at least one item before holding a bill.");
    }
    this.persistDraftOrHold(input, "HELD");
    return this.listHeldBills();
  }

  public listHeldBills(): HeldBillSummary[] {
    const nowMs = this.clock.nowEpochMs();
    const rows = this.conn.raw
      .prepare(
        `SELECT s.draft_id, s.total_paisa, s.held_at, s.draft_meta_json, c.name AS customer_name
         FROM sales s
         LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
         WHERE s.tenant_id = ? AND s.branch_id = ? AND s.terminal_code = ? AND s.status = 'HELD'
         ORDER BY s.held_at ASC, s.rowid ASC`,
      )
      .all(this.tenantId, this.branchId, this.terminalCode) as {
      draft_id: string;
      total_paisa: number | bigint;
      held_at: string | null;
      draft_meta_json: string | null;
      customer_name: string | null;
    }[];

    return rows.map((r) => {
      const meta = r.draft_meta_json ? (JSON.parse(r.draft_meta_json) as StoredDraftMeta) : null;
      const heldAtMs = meta?.heldAtEpochMs ?? nowMs;
      const ageSeconds = Math.max(0, Math.floor((nowMs - heldAtMs) / 1000));
      return {
        draftId: r.draft_id,
        customerName: r.customer_name,
        note: meta?.note ?? null,
        lineCount: meta?.lines.length ?? 0,
        totalPaisa: toBigIntValue(r.total_paisa),
        heldAt: r.held_at ?? this.clock.nowUtcIso(),
        ageSeconds,
      };
    });
  }

  private hydrateSaleDraftRow(row: {
    draft_id: string;
    shift_id: string;
    cashier_id: string;
    customer_id: string | null;
    held_at: string | null;
    draft_meta_json: string | null;
  }): HydratedDraft {
    const meta = row.draft_meta_json ? (JSON.parse(row.draft_meta_json) as StoredDraftMeta) : null;
    const customer = row.customer_id
      ? (this.customers.getCustomerById(row.customer_id) ?? null)
      : null;

    const lines = (meta?.lines ?? []).flatMap((stored) => {
      const resolved = this.catalog.getItemById(stored.itemId, stored.unitId);
      if (!resolved) return [];
      return [
        {
          lineId: stored.lineId,
          itemId: stored.itemId,
          unitId: stored.unitId,
          batchId: stored.batchId,
          qtyMilli: bigintFromWire(stored.qtyMilli),
          unitPricePaisa: bigintFromWire(stored.unitPricePaisa),
          lineDiscountPaisa: bigintFromWire(stored.lineDiscountPaisa),
          priceOverrideReason: stored.priceOverrideReason,
          code: resolved.item.code,
          nameEn: resolved.item.nameEn,
          nameUr: resolved.item.nameUr,
          unitName: resolved.unit.unitName,
          factorToBaseMilli: resolved.unit.factorToBaseMilli,
          taxCode: resolved.item.taxCode,
          priceIncludesTax: resolved.item.priceIncludesTax,
          isWeighed: resolved.item.isWeighed,
          stockOnHandMilli: resolved.stockOnHandMilli,
        },
      ];
    });

    return {
      draftId: row.draft_id,
      shiftId: row.shift_id,
      cashierId: row.cashier_id,
      customer,
      billDiscountPaisa: meta ? bigintFromWire(meta.billDiscountPaisa) : 0n,
      paymentStarted: meta?.paymentStarted ?? false,
      note: meta?.note ?? null,
      heldAt: row.held_at,
      lines,
    };
  }

  public getRecoveredDraft(): HydratedDraft | null {
    const row = this.conn.raw
      .prepare(
        `SELECT draft_id, shift_id, cashier_id, customer_id, held_at, draft_meta_json
         FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ? AND status = 'DRAFT'
         ORDER BY rowid DESC
         LIMIT 1`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode) as
      | {
          draft_id: string;
          shift_id: string;
          cashier_id: string;
          customer_id: string | null;
          held_at: string | null;
          draft_meta_json: string | null;
        }
      | undefined;

    if (!row) return null;
    const hydrated = this.hydrateSaleDraftRow(row);
    return hydrated.lines.length > 0 ? hydrated : null;
  }

  public recallHeldBill(draftId: string): HydratedDraft {
    const row = this.conn.raw
      .prepare(
        `SELECT id, draft_id, shift_id, cashier_id, customer_id, held_at, draft_meta_json
         FROM sales
         WHERE tenant_id = ? AND branch_id = ? AND terminal_code = ?
           AND draft_id = ? AND status = 'HELD'`,
      )
      .get(this.tenantId, this.branchId, this.terminalCode, draftId) as
      | {
          id: string;
          draft_id: string;
          shift_id: string;
          cashier_id: string;
          customer_id: string | null;
          held_at: string | null;
          draft_meta_json: string | null;
        }
      | undefined;

    if (!row) {
      throw new DomainError("HELD_BILL_NOT_FOUND", "Held bill was not found on this counter.");
    }

    this.conn.raw
      .prepare(
        `UPDATE sales
         SET status = 'DRAFT', held_at = NULL
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(this.tenantId, row.id);

    return this.hydrateSaleDraftRow({ ...row, held_at: null });
  }

  public discardDraft(draftId: string): void {
    this.conn.raw
      .prepare(
        `UPDATE sales
         SET status = 'VOIDED_DRAFT', held_at = NULL, draft_meta_json = NULL
         WHERE tenant_id = ? AND draft_id = ? AND status IN ('DRAFT', 'HELD')`,
      )
      .run(this.tenantId, draftId);
  }

  public quickAddItem(
    input: QuickAddItemInput,
  ): CatalogItemSummary & { readonly needsReview: true } {
    const hasDirectPerm = this.auth.hasPermission(input.requesterUserId, "edit_items");
    let approverId: string | null = null;

    if (!hasDirectPerm) {
      if (!input.managerApproval) {
        throw new DomainError(
          "PERMISSION_DENIED",
          "Adding an item requires edit_items permission or manager PIN approval.",
        );
      }
      const approval = this.auth.verifyManagerApproval({
        requesterUserId: input.requesterUserId,
        approverLogin: input.managerApproval.approverLogin,
        approverPin: input.managerApproval.approverPin,
        requiredPermission: "edit_items",
        action: "QUICK_ADD_ITEM",
        entity: "item",
        entityId: input.barcode,
        reason: input.managerApproval.reason,
      });
      approverId = approval.approverId;
    }

    const codeSuffix = input.barcode.slice(-6);
    const uniqueCode = `QA-${codeSuffix}-${generateUuidV7(this.clock).slice(-4)}`;

    const created = this.catalog.createItem({
      code: uniqueCode,
      nameEn: input.nameEn.trim(),
      nameUr: input.nameUr.trim(),
      receiptName: input.nameEn.trim().slice(0, 36),
      baseUnit: input.baseUnit.trim(),
      taxCode: input.taxCode.trim(),
      priceIncludesTax: input.priceIncludesTax,
      trackBatch: false,
      isWeighed: false,
      reorderLevelMilli: 0n,
      needsReview: true,
      pricePaisa: input.pricePaisa,
      primaryBarcode: input.barcode.trim(),
    });

    this.audit.record({
      actorId: input.requesterUserId,
      approverId,
      action: "QUICK_ADD_UNKNOWN_ITEM",
      entity: "item",
      entityId: created.id,
      after: {
        barcode: input.barcode.trim(),
        nameEn: input.nameEn.trim(),
        pricePaisa: input.pricePaisa,
        needsReview: true,
      },
      reason: input.managerApproval?.reason ?? "Inline unknown barcode quick add",
    });

    const summary = this.catalog.getItemById(created.id, created.baseUnitId);
    if (!summary) {
      throw new DomainError("ITEM_CREATE_FAILED", "Created item could not be reloaded.");
    }
    return { ...summary, needsReview: true };
  }

  public finalizeBill(input: FinalizeBillInput): FinalizedBillResult {
    return this.sales.finalizeBill(input);
  }

  public logPostPaymentLineVoid(input: {
    readonly requesterUserId: string;
    readonly draftId: string;
    readonly itemId: string;
    readonly reason: string;
  }): string {
    return this.audit.record({
      actorId: input.requesterUserId,
      action: "VOID_LINE_AFTER_PAYMENT_STARTED",
      entity: "sale_draft",
      entityId: input.draftId,
      after: { itemId: input.itemId },
      reason: input.reason.trim(),
    });
  }

  public openNoSaleDrawer(input: {
    readonly requesterUserId: string;
    readonly reason: string;
    readonly managerApproval?:
      | {
          readonly approverLogin: string;
          readonly approverPin: string;
          readonly reason: string;
        }
      | undefined;
  }): string {
    const permitted = this.auth.hasPermission(input.requesterUserId, "no_sale_drawer_open");
    if (!permitted) {
      if (!input.managerApproval) {
        throw new DomainError(
          "PERMISSION_DENIED",
          "Opening the drawer without a sale requires manager PIN approval.",
        );
      }
      const approval = this.auth.verifyManagerApproval({
        requesterUserId: input.requesterUserId,
        approverLogin: input.managerApproval.approverLogin,
        approverPin: input.managerApproval.approverPin,
        requiredPermission: "no_sale_drawer_open",
        action: "NO_SALE_DRAWER_OPEN",
        entity: "cash_drawer",
        entityId: this.terminalCode,
        reason: input.managerApproval.reason,
      });
      return approval.auditId;
    }

    return this.audit.record({
      actorId: input.requesterUserId,
      action: "NO_SALE_DRAWER_OPEN",
      entity: "cash_drawer",
      entityId: this.terminalCode,
      reason: input.reason.trim(),
    });
  }

  /**
   * Typed IPC dispatcher shared identically by Electron ipcMain and local loopback bridge.
   */
  public async handleWireChannel(channel: string, rawPayload: unknown): Promise<unknown> {
    switch (channel) {
      case "checkout:bootstrap":
        return this.getBootstrapState();

      case "checkout:lookupBarcode": {
        const req = LookupBarcodeRequestSchema.parse(rawPayload);
        const res = this.lookupBarcode(req.code);
        if (res.kind === "not_found") {
          return res satisfies LookupBarcodeResponseWire;
        }
        return {
          kind: "found",
          item: toCatalogItemWire(res),
          qtyMilli: bigintToWire(res.qtyMilli),
          ...(res.overrideUnitPricePaisa !== undefined
            ? { overrideUnitPricePaisa: bigintToWire(res.overrideUnitPricePaisa) }
            : {}),
        } satisfies LookupBarcodeResponseWire;
      }

      case "checkout:searchItems": {
        const req = SearchItemsRequestSchema.parse(rawPayload);
        return this.catalog.searchItemsDetailed(req.query, req.limit ?? 24).map(toCatalogItemWire);
      }

      case "checkout:listQuickTab": {
        const req = QuickTabRequestSchema.parse(rawPayload);
        return this.catalog
          .listQuickTabItems(req.tab as QuickTabKind, req.categoryId ?? null, req.limit ?? 16)
          .map(toCatalogItemWire);
      }

      case "checkout:searchCustomers": {
        const req = SearchCustomersRequestSchema.parse(rawPayload);
        return this.customers.searchCustomers(req.query).map(toCustomerWire);
      }

      case "checkout:saveDraft": {
        const req = SaveDraftRequestSchema.parse(rawPayload);
        this.saveDraft({
          draftId: req.draftId,
          shiftId: req.shiftId,
          cashierId: req.cashierId,
          customerId: req.customerId,
          billDiscountPaisa: bigintFromWire(req.billDiscountPaisa),
          paymentStarted: req.paymentStarted,
          note: req.note,
          lines: req.lines.map((l) => ({
            lineId: l.lineId,
            itemId: l.itemId,
            unitId: l.unitId,
            batchId: l.batchId,
            qtyMilli: bigintFromWire(l.qtyMilli),
            unitPricePaisa: bigintFromWire(l.unitPricePaisa),
            lineDiscountPaisa: bigintFromWire(l.lineDiscountPaisa),
            priceOverrideReason: l.priceOverrideReason,
          })),
        });
        return { ok: true };
      }

      case "checkout:holdBill": {
        const req = SaveDraftRequestSchema.parse(rawPayload);
        const heldBills = this.holdBill({
          draftId: req.draftId,
          shiftId: req.shiftId,
          cashierId: req.cashierId,
          customerId: req.customerId,
          billDiscountPaisa: bigintFromWire(req.billDiscountPaisa),
          paymentStarted: req.paymentStarted,
          note: req.note,
          lines: req.lines.map((l) => ({
            lineId: l.lineId,
            itemId: l.itemId,
            unitId: l.unitId,
            batchId: l.batchId,
            qtyMilli: bigintFromWire(l.qtyMilli),
            unitPricePaisa: bigintFromWire(l.unitPricePaisa),
            lineDiscountPaisa: bigintFromWire(l.lineDiscountPaisa),
            priceOverrideReason: l.priceOverrideReason,
          })),
        });
        return {
          heldBills: heldBills.map(toHeldSummaryWire),
          nextDraftId: generateUuidV7(this.clock),
        };
      }

      case "checkout:listHeldBills":
        return this.listHeldBills().map(toHeldSummaryWire);

      case "checkout:recallHeldBill": {
        const req = DraftIdRequestSchema.parse(rawPayload);
        return toHydratedDraftWire(this.recallHeldBill(req.draftId));
      }

      case "checkout:discardDraft": {
        const req = DraftIdRequestSchema.parse(rawPayload);
        this.discardDraft(req.draftId);
        return { ok: true };
      }

      case "checkout:quickAddItem": {
        const req = QuickAddItemRequestSchema.parse(rawPayload);
        const added = this.quickAddItem({
          requesterUserId: req.requesterUserId,
          barcode: req.barcode,
          nameEn: req.nameEn,
          nameUr: req.nameUr,
          baseUnit: req.baseUnit,
          taxCode: req.taxCode,
          pricePaisa: bigintFromWire(req.pricePaisa),
          priceIncludesTax: req.priceIncludesTax,
          managerApproval: req.managerApproval,
        });
        return { item: toCatalogItemWire(added), needsReview: added.needsReview };
      }

      case "checkout:verifyManagerApproval": {
        const req = VerifyManagerApprovalRequestSchema.parse(rawPayload);
        return this.auth.verifyManagerApproval(req);
      }

      case "checkout:finalizeBill": {
        const req = FinalizeBillRequestSchema.parse(rawPayload);
        const result = this.finalizeBill({
          draftId: req.draftId,
          shiftId: req.shiftId,
          cashierId: req.cashierId,
          customerId: req.customerId,
          billDiscountPaisa: bigintFromWire(req.billDiscountPaisa),
          ...(req.applyCashRounding !== undefined
            ? { applyCashRounding: req.applyCashRounding }
            : {}),
          ...(req.creditOverrideAuditId !== undefined
            ? { creditOverrideAuditId: req.creditOverrideAuditId }
            : {}),
          lines: req.lines.map((l) => ({
            itemId: l.itemId,
            unitId: l.unitId,
            batchId: l.batchId,
            qtyMilli: bigintFromWire(l.qtyMilli),
            unitPricePaisa: bigintFromWire(l.unitPricePaisa),
            lineDiscountPaisa: bigintFromWire(l.lineDiscountPaisa),
          })),
          payments: req.payments.map((p) => ({
            method: p.method,
            amountPaisa: bigintFromWire(p.amountPaisa),
            tenderedPaisa: bigintFromWire(p.tenderedPaisa),
            changePaisa: bigintFromWire(p.changePaisa),
            reference: p.reference,
          })),
        });
        // Printing executes STRICTLY AFTER SalesService.finalizeBill has committed (Rule 9 & Scenario 6).
        // Printer faults NEVER roll back or block the saved bill.
        let printJobId: string | null = null;
        let printStatus: "PRINTED" | "FAILED" | "QUEUED" | "SKIPPED" = "SKIPPED";
        let printError: string | null = null;
        const printerConfig = this.hardware.getPrinterConfig();
        if (!result.idempotentReplay && printerConfig.autoPrintOnFinalize) {
          const hasCashPayment = req.payments.some((p) => p.method === "cash");
          try {
            const outcome = await this.printQueue.enqueueAndPrintSale(result.id, {
              openDrawer: hasCashPayment && printerConfig.openDrawerOnCashSale,
            });
            printJobId = outcome.job.id;
            printStatus = outcome.printed ? "PRINTED" : "FAILED";
            printError = outcome.errorMessage;
          } catch (printErr) {
            printStatus = "FAILED";
            printError =
              printErr instanceof Error
                ? printErr.message
                : "Bill saved, but receipt could not be printed. Check printer and retry.";
          }
        }

        return {
          id: result.id,
          draftId: result.draftId,
          number: result.number,
          subtotalPaisa: bigintToWire(result.subtotalPaisa),
          discountPaisa: bigintToWire(result.discountPaisa),
          taxPaisa: bigintToWire(result.taxPaisa),
          roundingPaisa: bigintToWire(result.roundingPaisa),
          totalPaisa: bigintToWire(result.totalPaisa),
          idempotentReplay: result.idempotentReplay,
          printJobId,
          printStatus,
          printError,
          nextDraftId: generateUuidV7(this.clock),
        };
      }

      case "checkout:logPostPaymentLineVoid": {
        const req = VoidLineAuditRequestSchema.parse(rawPayload);
        return { auditId: this.logPostPaymentLineVoid(req) };
      }

      case "checkout:openNoSaleDrawer": {
        const req = DrawerAuditRequestSchema.parse(rawPayload);
        const auditId = this.openNoSaleDrawer(req);
        await this.printQueue.kickDrawer(req.requesterUserId, req.reason);
        return { auditId };
      }

      // Phase 1C Hardware & Print Queue channels
      case "hardware:getState":
        return this.hardware.getDiagnosticsState();

      case "hardware:updateConfig": {
        const req = UpdatePrinterConfigRequestSchema.parse(rawPayload);
        const patch: Partial<PrinterConfig> = {};
        for (const [k, v] of Object.entries(req)) {
          if (v !== undefined) {
            (patch as Record<string, unknown>)[k] = v;
          }
        }
        return this.hardware.updatePrinterConfig(patch);
      }

      case "hardware:testPrint": {
        const req = TestPrintRequestSchema.parse(rawPayload ?? {});
        return this.printQueue.printDiagnosticTest(req.language);
      }

      case "hardware:testDrawer": {
        const req = TestDrawerRequestSchema.parse(rawPayload);
        return this.printQueue.kickDrawer(req.actorId, req.reason);
      }

      case "hardware:listPrintJobs":
        return this.printQueue.listJobs(40);

      case "hardware:retryPrintJob": {
        const req = RetryPrintJobRequestSchema.parse(rawPayload);
        return this.printQueue.retryJob(req.jobId);
      }

      case "hardware:reprintSale": {
        const req = ReprintSaleRequestSchema.parse(rawPayload);
        return this.printQueue.enqueueAndPrintSale(req.saleId, {
          isReprint: true,
          actorId: req.actorId,
          ...(req.language ? { language: req.language } : {}),
        });
      }

      case "hardware:previewReceipt": {
        const req = PreviewReceiptRequestSchema.parse(rawPayload ?? {});
        return this.printQueue.renderPreviewHtml({
          saleId: req.saleId ?? null,
          ...(req.language ? { language: req.language } : {}),
          ...(req.paperWidthMm ? { paperWidthMm: req.paperWidthMm } : {}),
        });
      }

      case "hardware:supportBundle":
        return this.hardware.generateSupportBundle();

      case "hardware:setSimulatedFault": {
        const req = SetSimulatedPrinterFaultRequestSchema.parse(rawPayload);
        return { mode: this.hardware.setSimulatedFault(req.mode) };
      }

      case "hardware:testScaleBarcode": {
        const req = TestScaleBarcodeRequestSchema.parse(rawPayload);
        const scaleConfig = this.getSetting<ScaleBarcodeConfig>(
          "checkout.scale_barcode_config",
          DEFAULT_SCALE_BARCODE_CONFIG,
        );
        const parsed = this.hardware.testScaleBarcode(req.barcode, scaleConfig);
        if (!parsed) {
          return { matched: false };
        }
        return {
          matched: true,
          mode: parsed.mode,
          itemCode: parsed.itemCode,
          valueString:
            parsed.mode === "weight"
              ? `${formatQtyPlain(parsed.weightMilli)} kg`
              : formatPkr(Money.fromPaisa(parsed.totalPricePaisa)),
        };
      }

      default:
        throw new DomainError("UNKNOWN_IPC_CHANNEL", `Unknown IPC channel: ${channel}`);
    }
  }
}

function formatQtyPlain(milli: bigint): string {
  const whole = milli / 1000n;
  const frac = (milli % 1000n).toString().padStart(3, "0");
  return `${whole}.${frac}`;
}
