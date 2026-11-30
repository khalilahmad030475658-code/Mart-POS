/**
 * Typed IPC contract between Renderer and Main Process (AGENTS.md Rule 13 & Blueprint 4.2).
 *
 * Invariants:
 * - All monetary paisa and milli-unit quantities cross the IPC boundary strictly as
 *   base-10 integer strings (e.g., "75000", "2500"), NEVER as JS Number floats.
 * - Every request payload is validated via Zod before reaching main-process services.
 */
import { z } from "@mart-pos/schemas";
import type { QuickTabKind } from "../main/services/catalog-service.js";
import type { ScaleBarcodeConfig } from "../renderer/lib/scanner.js";

const IntegerStringSchema = z.string().regex(/^-?\d+$/, "Expected base-10 integer string.");
const NonNegativeIntegerStringSchema = z
  .string()
  .regex(/^\d+$/, "Expected non-negative base-10 integer string.");
const PositiveIntegerStringSchema = z
  .string()
  .regex(/^[1-9]\d*$/, "Expected positive base-10 integer string.");

export function bigintFromWire(raw: string): bigint {
  return BigInt(raw);
}

export function bigintToWire(val: bigint): string {
  return val.toString(10);
}

export const DraftLineWireSchema = z.object({
  lineId: z.string().min(1),
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  batchId: z.string().nullable(),
  qtyMilli: PositiveIntegerStringSchema,
  unitPricePaisa: NonNegativeIntegerStringSchema,
  lineDiscountPaisa: NonNegativeIntegerStringSchema,
  priceOverrideReason: z.string().nullable(),
});

export const SaveDraftRequestSchema = z.object({
  draftId: z.string().min(1).max(128),
  shiftId: z.string().min(1),
  cashierId: z.string().min(1),
  customerId: z.string().nullable(),
  billDiscountPaisa: NonNegativeIntegerStringSchema,
  paymentStarted: z.boolean(),
  note: z.string().max(120).optional(),
  lines: z.array(DraftLineWireSchema),
});

export const ManagerApprovalWireSchema = z.object({
  approverLogin: z.string().trim().min(1).max(64),
  approverPin: z.string().regex(/^\d{4,8}$/),
  reason: z.string().trim().min(1).max(200),
});

export const QuickAddItemRequestSchema = z.object({
  requesterUserId: z.string().min(1),
  barcode: z.string().trim().min(1).max(64),
  nameEn: z.string().trim().min(1).max(160),
  nameUr: z.string().trim().max(160).default(""),
  baseUnit: z.string().trim().min(1).max(32),
  taxCode: z.string().trim().min(1).max(32),
  pricePaisa: NonNegativeIntegerStringSchema,
  priceIncludesTax: z.boolean().default(true),
  managerApproval: ManagerApprovalWireSchema.optional(),
});

export const VerifyManagerApprovalRequestSchema = z.object({
  requesterUserId: z.string().min(1),
  approverLogin: z.string().trim().min(1).max(64),
  approverPin: z.string().regex(/^\d{4,8}$/),
  requiredPermission: z.string().trim().min(1).max(64),
  action: z.string().trim().min(1).max(64),
  entity: z.string().trim().min(1).max(64),
  entityId: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(1).max(200),
});

export const FinalizeBillRequestSchema = z.object({
  draftId: z.string().min(1).max(128),
  shiftId: z.string().min(1),
  cashierId: z.string().min(1),
  customerId: z.string().nullable(),
  billDiscountPaisa: NonNegativeIntegerStringSchema,
  applyCashRounding: z.boolean().optional(),
  creditOverrideAuditId: z.string().min(1).nullable().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        unitId: z.string().min(1),
        batchId: z.string().nullable(),
        qtyMilli: PositiveIntegerStringSchema,
        unitPricePaisa: NonNegativeIntegerStringSchema,
        lineDiscountPaisa: NonNegativeIntegerStringSchema,
      }),
    )
    .min(1),
  payments: z
    .array(
      z.object({
        method: z.enum(["cash", "card", "wallet", "credit", "other"]),
        amountPaisa: NonNegativeIntegerStringSchema,
        tenderedPaisa: NonNegativeIntegerStringSchema,
        changePaisa: NonNegativeIntegerStringSchema,
        reference: z.string().max(120).nullable(),
      }),
    )
    .min(1),
});

export const VoidLineAuditRequestSchema = z.object({
  requesterUserId: z.string().min(1),
  draftId: z.string().min(1),
  itemId: z.string().min(1),
  reason: z.string().trim().min(1).max(200),
});

export const DrawerAuditRequestSchema = z.object({
  requesterUserId: z.string().min(1),
  reason: z.string().trim().min(1).max(200),
  managerApproval: ManagerApprovalWireSchema.optional(),
});

export const LookupBarcodeRequestSchema = z.object({
  code: z.string().trim().min(1).max(64),
});

export const SearchItemsRequestSchema = z.object({
  query: z.string().max(120),
  limit: z.number().int().min(1).max(100).optional(),
});

export const QuickTabRequestSchema = z.object({
  tab: z.enum(["frequent", "weighed", "categories", "quick_keys"]),
  categoryId: z.string().nullable().optional(),
  limit: z.number().int().min(1).max(48).optional(),
});

export const SearchCustomersRequestSchema = z.object({
  query: z.string().max(120),
});

export const DraftIdRequestSchema = z.object({
  draftId: z.string().min(1).max(128),
});

// Phase 1C: Hardware, Receipt Printing & Diagnostics Schemas
export const PrinterProfileIdSchema = z.enum([
  "generic_80mm",
  "generic_58mm",
  "epson_tm_t82",
  "xprinter_xp_80t",
  "black_copper_bc85ac",
]);

export const PrinterTransportKindSchema = z.enum(["fake", "usb", "serial", "lan"]);
export const ReceiptLanguageSchema = z.enum(["en", "ur", "bilingual"]);
export const ReceiptRenderModeSchema = z.enum(["raster", "text"]);
export const PaperWidthMmSchema = z.union([z.literal(58), z.literal(80)]);
export const PrinterFaultModeSchema = z.enum([
  "ok",
  "unplugged",
  "paper_out",
  "offline",
  "timeout",
]);

export const UpdatePrinterConfigRequestSchema = z.object({
  profileId: PrinterProfileIdSchema.optional(),
  transport: PrinterTransportKindSchema.optional(),
  paperWidthMm: PaperWidthMmSchema.optional(),
  renderMode: ReceiptRenderModeSchema.optional(),
  language: ReceiptLanguageSchema.optional(),
  copies: z.number().int().min(1).max(5).optional(),
  autoPrintOnFinalize: z.boolean().optional(),
  openDrawerOnCashSale: z.boolean().optional(),
  usbDevicePath: z.string().max(200).optional(),
  serialPortPath: z.string().max(120).optional(),
  serialBaudRate: z.number().int().min(1200).max(115200).optional(),
  lanHost: z.string().max(120).optional(),
  lanPort: z.number().int().min(1).max(65535).optional(),
  lanTimeoutMs: z.number().int().min(200).max(15000).optional(),
  shopNameEn: z.string().trim().min(1).max(120).optional(),
  shopNameUr: z.string().trim().max(120).optional(),
  addressLine: z.string().trim().max(240).optional(),
  phone: z.string().trim().max(40).optional(),
  ntn: z.string().trim().max(40).optional(),
  strn: z.string().trim().max(40).optional(),
  footerEn: z.string().trim().max(240).optional(),
  footerUr: z.string().trim().max(240).optional(),
  fbrRequired: z.boolean().optional(),
  fbrSandboxTest: z.boolean().optional(),
  scannerMaxInterKeyMs: z.number().int().min(10).max(200).optional(),
  scannerPrefix: z.string().max(16).optional(),
  scannerSuffix: z.string().max(16).optional(),
});

export const TestPrintRequestSchema = z.object({
  language: ReceiptLanguageSchema.optional(),
});

export const TestDrawerRequestSchema = z.object({
  actorId: z.string().min(1),
  reason: z.string().trim().min(1).max(200).default("Hardware diagnostic test"),
});

export const RetryPrintJobRequestSchema = z.object({
  jobId: z.string().min(1),
});

export const ReprintSaleRequestSchema = z.object({
  saleId: z.string().min(1),
  actorId: z.string().min(1),
  language: ReceiptLanguageSchema.optional(),
});

export const PreviewReceiptRequestSchema = z.object({
  saleId: z.string().min(1).nullable().optional(),
  language: ReceiptLanguageSchema.optional(),
  paperWidthMm: PaperWidthMmSchema.optional(),
});

export const SetSimulatedPrinterFaultRequestSchema = z.object({
  mode: PrinterFaultModeSchema,
});

export const TestScaleBarcodeRequestSchema = z.object({
  barcode: z.string().trim().min(1).max(64),
});

// Phase 1D: Users, RBAC, Shifts, Reports, Encrypted Backup & Restore Schemas
export const SwitchUserPinRequestSchema = z.object({
  login: z.string().trim().min(1).max(64),
  pin: z.string().regex(/^\d{4,8}$/),
});

export const LoginPasswordRequestSchema = z.object({
  login: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

export const CreateRoleRequestSchema = z.object({
  actorId: z.string().min(1),
  name: z.string().trim().min(1).max(64),
  permissions: z.array(z.string().min(1)),
});

export const UpdateRolePermissionsRequestSchema = z.object({
  actorId: z.string().min(1),
  roleId: z.string().min(1),
  permissions: z.array(z.string().min(1)),
});

export const CreateUserRequestSchema = z.object({
  actorId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  login: z.string().trim().min(1).max(64),
  pin: z.string().regex(/^\d{4,8}$/),
  password: z.string().min(6).max(128).optional(),
  roleId: z.string().min(1),
});

export const UpdateUserRequestSchema = z.object({
  actorId: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  roleId: z.string().min(1).optional(),
  active: z.boolean().optional(),
  pin: z
    .string()
    .regex(/^\d{4,8}$/)
    .optional(),
  password: z.string().min(6).max(128).optional(),
});

export const ActorOnlyRequestSchema = z.object({
  actorId: z.string().min(1),
});

export const OpenShiftRequestSchema = z.object({
  actorId: z.string().min(1),
  openingFloatPaisa: NonNegativeIntegerStringSchema,
});

export const RecordCashMovementRequestSchema = z.object({
  actorId: z.string().min(1),
  shiftId: z.string().min(1),
  kind: z.enum(["in", "out", "drop", "payout"]),
  amountPaisa: PositiveIntegerStringSchema,
  reason: z.string().trim().min(1).max(200),
});

export const BlindCloseShiftRequestSchema = z.object({
  actorId: z.string().min(1),
  shiftId: z.string().min(1),
  denominations: z.record(z.string(), z.number().int().min(0)).optional(),
  countedCashPaisa: NonNegativeIntegerStringSchema.optional(),
  note: z.string().max(240).optional(),
  managerApproval: ManagerApprovalWireSchema.optional(),
  printZReport: z.boolean().default(true),
  createBackup: z.boolean().default(true),
});

export const PrintShiftReportRequestSchema = z.object({
  actorId: z.string().min(1),
  shiftId: z.string().min(1),
  kind: z.enum(["X", "Z"]),
});

export const CloseBusinessDayRequestSchema = z.object({
  actorId: z.string().min(1),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(240).optional(),
});

export const ReportIdSchema = z.enum([
  "sales_daily",
  "sales_by_item",
  "sales_by_category",
  "sales_by_cashier",
  "sales_by_payment_method",
  "sales_tax_summary",
  "inventory_valuation",
  "inventory_low_stock",
  "inventory_expiry",
  "inventory_movements",
  "finance_day_book",
  "finance_simple_pnl",
  "finance_receivables_aging",
  "finance_payables_aging",
  "compliance_gaps_and_hash",
  "control_overrides_and_audit",
  "control_backup_status",
]);

export const RunReportRequestSchema = z.object({
  actorId: z.string().min(1),
  reportId: ReportIdSchema,
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  cashierId: z.string().nullable().optional(),
});

export const ExportReportRequestSchema = RunReportRequestSchema.extend({
  format: z.enum(["csv", "xlsx", "pdf"]),
});

export const CreateBackupRequestSchema = z.object({
  actorId: z.string().min(1),
  retentionTier: z.enum(["daily", "weekly"]).default("daily"),
});

export const VerifyBackupDrillRequestSchema = z.object({
  actorId: z.string().min(1),
  backupId: z.string().min(1),
});

export const ExportFullDataRequestSchema = z.object({
  actorId: z.string().min(1),
  licenseState: z.enum(["ACTIVE", "GRACE", "RESTRICTED", "LOCKED"]).default("ACTIVE"),
});

export interface CatalogItemWire {
  readonly item: {
    readonly id: string;
    readonly code: string;
    readonly nameEn: string;
    readonly nameUr: string;
    readonly taxCode: string;
    readonly priceIncludesTax: boolean;
    readonly isWeighed: boolean;
    readonly needsReview: boolean;
  };
  readonly unit: {
    readonly id: string;
    readonly unitName: string;
    readonly factorToBaseMilli: string;
    readonly priceOverridePaisa: string | null;
  };
  readonly effectivePricePaisa: string;
  readonly stockOnHandMilli: string;
  readonly primaryBarcode?: string;
  readonly categoryId?: string | null;
}

export interface TaxCodeWire {
  readonly code: string;
  readonly label: string;
  readonly rateBp: string;
  readonly kind: "standard" | "reduced" | "exempt" | "zero_rated" | "retail_price";
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly flags: Readonly<Record<string, boolean>>;
}

export interface CustomerWire {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly customerGroup: string;
  readonly creditLimitPaisa: string;
  readonly balancePaisa: string;
  readonly availableCreditPaisa: string;
}

export interface DraftLineHydratedWire {
  readonly lineId: string;
  readonly itemId: string;
  readonly unitId: string;
  readonly batchId: string | null;
  readonly code: string;
  readonly nameEn: string;
  readonly nameUr: string;
  readonly unitName: string;
  readonly factorToBaseMilli: string;
  readonly taxCode: string;
  readonly priceIncludesTax: boolean;
  readonly isWeighed: boolean;
  readonly stockOnHandMilli: string;
  readonly qtyMilli: string;
  readonly unitPricePaisa: string;
  readonly lineDiscountPaisa: string;
  readonly priceOverrideReason: string | null;
}

export interface HydratedDraftWire {
  readonly draftId: string;
  readonly shiftId: string;
  readonly cashierId: string;
  readonly customer: CustomerWire | null;
  readonly billDiscountPaisa: string;
  readonly paymentStarted: boolean;
  readonly note: string | null;
  readonly heldAt: string | null;
  readonly lines: readonly DraftLineHydratedWire[];
}

export interface HeldBillSummaryWire {
  readonly draftId: string;
  readonly customerName: string | null;
  readonly note: string | null;
  readonly lineCount: number;
  readonly totalPaisa: string;
  readonly heldAt: string;
  readonly ageSeconds: number;
}

export type LookupBarcodeResponseWire =
  | {
      readonly kind: "found";
      readonly item: CatalogItemWire;
      readonly qtyMilli: string;
      readonly overrideUnitPricePaisa?: string;
    }
  | { readonly kind: "not_found"; readonly barcode: string };

export interface FinalizeBillResponseWire {
  readonly id: string;
  readonly draftId: string;
  readonly number: string;
  readonly subtotalPaisa: string;
  readonly discountPaisa: string;
  readonly taxPaisa: string;
  readonly roundingPaisa: string;
  readonly totalPaisa: string;
  readonly idempotentReplay: boolean;
  readonly printJobId?: string | null;
  readonly printStatus?: "PRINTED" | "FAILED" | "QUEUED" | "SKIPPED";
  readonly printError?: string | null;
}

export interface PrintJobWire {
  readonly id: string;
  readonly docType: "sale" | "z_report" | "x_report" | "test" | "label" | "customer_payment";
  readonly docId: string;
  readonly docNumber: string;
  readonly renderMode: "raster" | "text";
  readonly paperWidthMm: 58 | 80;
  readonly copies: number;
  readonly language: "en" | "ur" | "bilingual";
  readonly openDrawer: boolean;
  readonly status: "QUEUED" | "PRINTING" | "PRINTED" | "FAILED";
  readonly attempts: number;
  readonly lastErrorCode: string | null;
  readonly lastError: string | null;
  readonly printedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PrintOutcomeWire {
  readonly job: PrintJobWire;
  readonly printed: boolean;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface PrinterConfigWire {
  readonly profileId:
    "generic_80mm" | "generic_58mm" | "epson_tm_t82" | "xprinter_xp_80t" | "black_copper_bc85ac";
  readonly transport: "fake" | "usb" | "serial" | "lan";
  readonly paperWidthMm: 58 | 80;
  readonly renderMode: "raster" | "text";
  readonly language: "en" | "ur" | "bilingual";
  readonly copies: number;
  readonly autoPrintOnFinalize: boolean;
  readonly openDrawerOnCashSale: boolean;
  readonly usbDevicePath: string;
  readonly serialPortPath: string;
  readonly serialBaudRate: number;
  readonly lanHost: string;
  readonly lanPort: number;
  readonly lanTimeoutMs: number;
  readonly shopNameEn: string;
  readonly shopNameUr: string;
  readonly addressLine: string;
  readonly phone: string;
  readonly ntn: string;
  readonly strn: string;
  readonly footerEn: string;
  readonly footerUr: string;
  readonly fbrRequired: boolean;
  readonly fbrSandboxTest: boolean;
  readonly scannerMaxInterKeyMs: number;
  readonly scannerPrefix: string;
  readonly scannerSuffix: string;
}

export interface HardwareDiagnosticsStateWire {
  readonly config: PrinterConfigWire;
  readonly activeProfile: {
    readonly id: string;
    readonly displayName: string;
    readonly paperWidthMm: 58 | 80;
    readonly widthDots: number;
    readonly textColumns: number;
    readonly dpi: number;
  };
  readonly availableProfiles: readonly {
    readonly id: PrinterConfigWire["profileId"];
    readonly displayName: string;
    readonly paperWidthMm: 58 | 80;
    readonly widthDots: number;
    readonly textColumns: number;
  }[];
  readonly probe: {
    readonly transport: "fake" | "usb" | "serial" | "lan";
    readonly target: string;
    readonly online: boolean;
    readonly faultMode: "ok" | "unplugged" | "paper_out" | "offline" | "timeout";
    readonly message: string;
  };
  readonly printJobs: readonly PrintJobWire[];
  readonly failedJobCount: number;
  readonly fakeFaultMode: "ok" | "unplugged" | "paper_out" | "offline" | "timeout";
}

export interface ShiftReportWire {
  readonly reportId: string | null;
  readonly reportKind: "X" | "Z";
  readonly zNumber: string | null;
  readonly shiftId: string;
  readonly terminalCode: string;
  readonly businessDate: string;
  readonly cashierId: string;
  readonly cashierName: string;
  readonly approvedBy: string | null;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly openingFloatPaisa: string;
  readonly cashSalesPaisa: string;
  readonly cardSalesPaisa: string;
  readonly walletSalesPaisa: string;
  readonly creditSalesPaisa: string;
  readonly otherSalesPaisa: string;
  readonly grossSalesPaisa: string;
  readonly discountTotalPaisa: string;
  readonly taxTotalPaisa: string;
  readonly returnsTotalPaisa: string;
  readonly netSalesPaisa: string;
  readonly cashInPaisa: string;
  readonly cashOutPaisa: string;
  readonly expectedCashPaisa: string;
  readonly countedCashPaisa: string | null;
  readonly variancePaisa: string | null;
  readonly denominations: Readonly<Record<string, number>>;
  readonly saleCount: number;
  readonly note: string | null;
  readonly reportHash: string | null;
}

export interface ShiftsDashboardWire {
  readonly activeShift: {
    readonly id: string;
    readonly cashierId: string;
    readonly cashierName: string;
    readonly businessDate: string;
    readonly openedAt: string;
    readonly openingFloatPaisa: string;
  } | null;
  readonly cashMovements: readonly {
    readonly id: string;
    readonly kind: "in" | "out" | "drop" | "payout";
    readonly amountPaisa: string;
    readonly reason: string;
    readonly approvedBy: string;
    readonly createdAt: string;
  }[];
  readonly zReports: readonly ShiftReportWire[];
  readonly closedDays: readonly {
    readonly id: string;
    readonly businessDate: string;
    readonly closedBy: string;
    readonly zReportCount: number;
    readonly totalSalesPaisa: string;
    readonly note: string | null;
    readonly createdAt: string;
  }[];
  readonly varianceThresholdPaisa: string;
}

export interface ReportResultWire {
  readonly reportId: z.infer<typeof ReportIdSchema>;
  readonly title: string;
  readonly fromDate: string;
  readonly toDate: string;
  readonly columns: readonly {
    readonly key: string;
    readonly label: string;
    readonly numeric?: boolean;
  }[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  readonly totalsRow: Readonly<Record<string, string>> | null;
  readonly primaryTotalPaisa: string;
  readonly secondaryTotalPaisa: string;
}

export interface UsersAndRolesStateWire {
  readonly permissionsCatalog: readonly {
    readonly key: string;
    readonly group: string;
    readonly label: string;
  }[];
  readonly roles: readonly {
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
  }[];
  readonly users: readonly {
    readonly id: string;
    readonly name: string;
    readonly login: string;
    readonly roleId: string;
    readonly roleName: string;
    readonly active: boolean;
    readonly hasPassword: boolean;
  }[];
  readonly recentAudit: readonly {
    readonly id: string;
    readonly action: string;
    readonly entity: string;
    readonly actorId: string;
    readonly approverId: string | null;
    readonly reason: string | null;
    readonly createdAt: string;
  }[];
}

export interface BackupRunWire {
  readonly id: string;
  readonly triggerKind: "manual" | "shift_close" | "scheduled";
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly encrypted: boolean;
  readonly integrityStatus: string;
  readonly restoreDrillOk: boolean;
  readonly retentionTier: "daily" | "weekly";
  readonly createdAt: string;
}

export interface TerminalBootstrapWire {
  readonly tenantId: string;
  readonly branchId: string;
  readonly shopName: string;
  readonly terminalCode: string;
  readonly businessDate: string;
  readonly cashier: {
    readonly userId: string;
    readonly name: string;
    readonly login: string;
    readonly permissions: readonly string[];
  };
  readonly shift: {
    readonly id: string;
    readonly openedAt: string;
    readonly openingFloatPaisa: string;
  };
  readonly taxCodes: readonly TaxCodeWire[];
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly scaleConfig: ScaleBarcodeConfig;
  readonly cashierDiscountCapBp: string;
  readonly cashierDiscountCapPaisa: string;
  readonly qtyGuardThresholdMilli: string;
  readonly status: {
    readonly connectivity: "Online" | "Offline" | "Syncing";
    readonly outboxCount: number;
    readonly lastSyncText: string;
    readonly fbrMode: string;
    readonly fbrStatus: "Confirmed" | "Pending" | "Failed";
    readonly fbrPendingCount: number;
  };
  readonly nextDraftId: string;
  readonly recoveredDraft: HydratedDraftWire | null;
  readonly heldBills: readonly HeldBillSummaryWire[];
}

export interface TerminalApi {
  bootstrap(): Promise<TerminalBootstrapWire>;
  lookupBarcode(code: string): Promise<LookupBarcodeResponseWire>;
  searchItems(query: string, limit?: number): Promise<readonly CatalogItemWire[]>;
  listQuickTab(
    tab: QuickTabKind,
    categoryId?: string | null,
    limit?: number,
  ): Promise<readonly CatalogItemWire[]>;
  searchCustomers(query: string): Promise<readonly CustomerWire[]>;
  saveDraft(input: z.infer<typeof SaveDraftRequestSchema>): Promise<{ readonly ok: true }>;
  holdBill(
    input: z.infer<typeof SaveDraftRequestSchema>,
  ): Promise<{ readonly heldBills: readonly HeldBillSummaryWire[]; readonly nextDraftId: string }>;
  listHeldBills(): Promise<readonly HeldBillSummaryWire[]>;
  recallHeldBill(draftId: string): Promise<HydratedDraftWire>;
  discardDraft(draftId: string): Promise<{ readonly ok: true }>;
  quickAddItem(
    input: z.infer<typeof QuickAddItemRequestSchema>,
  ): Promise<{ readonly item: CatalogItemWire; readonly needsReview: boolean }>;
  verifyManagerApproval(
    input: z.infer<typeof VerifyManagerApprovalRequestSchema>,
  ): Promise<{ readonly approverId: string; readonly auditId: string }>;
  finalizeBill(
    input: z.infer<typeof FinalizeBillRequestSchema>,
  ): Promise<FinalizeBillResponseWire & { readonly nextDraftId: string }>;
  logPostPaymentLineVoid(
    input: z.infer<typeof VoidLineAuditRequestSchema>,
  ): Promise<{ readonly auditId: string }>;
  openNoSaleDrawer(
    input: z.infer<typeof DrawerAuditRequestSchema>,
  ): Promise<{ readonly auditId: string }>;
  // Phase 1C Hardware & Print Queue channels
  getHardwareState(): Promise<HardwareDiagnosticsStateWire>;
  updatePrinterConfig(
    patch: z.infer<typeof UpdatePrinterConfigRequestSchema>,
  ): Promise<PrinterConfigWire>;
  runTestPrint(input?: z.infer<typeof TestPrintRequestSchema>): Promise<PrintOutcomeWire>;
  runDrawerTest(
    input: z.infer<typeof TestDrawerRequestSchema>,
  ): Promise<{ readonly kicked: boolean; readonly errorMessage: string | null }>;
  listPrintJobs(): Promise<readonly PrintJobWire[]>;
  retryPrintJob(jobId: string): Promise<PrintOutcomeWire>;
  reprintSale(input: z.infer<typeof ReprintSaleRequestSchema>): Promise<PrintOutcomeWire>;
  previewReceipt(
    input?: z.infer<typeof PreviewReceiptRequestSchema>,
  ): Promise<{ readonly html: string; readonly docNumber: string; readonly widthDots: number }>;
  generateSupportBundle(): Promise<Record<string, unknown>>;
  setSimulatedPrinterFault(
    mode: z.infer<typeof PrinterFaultModeSchema>,
  ): Promise<{ readonly mode: z.infer<typeof PrinterFaultModeSchema> }>;
  testScaleBarcode(barcode: string): Promise<{
    readonly matched: boolean;
    readonly mode?: "weight" | "price";
    readonly itemCode?: string;
    readonly valueString?: string;
  }>;
  // Phase 1D RBAC, Shifts, Reports & Backup channels
  switchUserPin(input: z.infer<typeof SwitchUserPinRequestSchema>): Promise<{
    readonly userId: string;
    readonly name: string;
    readonly login: string;
    readonly roleId: string;
    readonly permissions: readonly string[];
  }>;
  loginPassword(input: z.infer<typeof LoginPasswordRequestSchema>): Promise<{
    readonly userId: string;
    readonly name: string;
    readonly login: string;
    readonly roleId: string;
    readonly permissions: readonly string[];
  }>;
  getUsersAndRoles(actorId: string): Promise<UsersAndRolesStateWire>;
  createRole(input: z.infer<typeof CreateRoleRequestSchema>): Promise<{
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
  }>;
  updateRolePermissions(input: z.infer<typeof UpdateRolePermissionsRequestSchema>): Promise<{
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
  }>;
  createUser(input: z.infer<typeof CreateUserRequestSchema>): Promise<{
    readonly id: string;
    readonly name: string;
    readonly login: string;
    readonly roleId: string;
  }>;
  updateUser(input: z.infer<typeof UpdateUserRequestSchema>): Promise<{ readonly ok: true }>;
  getShiftsDashboard(actorId: string): Promise<ShiftsDashboardWire>;
  openShift(input: z.infer<typeof OpenShiftRequestSchema>): Promise<{ readonly shiftId: string }>;
  recordCashMovement(
    input: z.infer<typeof RecordCashMovementRequestSchema>,
  ): Promise<{ readonly id: string }>;
  generateXReport(input: {
    readonly actorId: string;
    readonly shiftId: string;
  }): Promise<ShiftReportWire>;
  blindCloseShift(input: z.infer<typeof BlindCloseShiftRequestSchema>): Promise<{
    readonly zReport: ShiftReportWire;
    readonly backupCreated: boolean;
  }>;
  printShiftReport(input: z.infer<typeof PrintShiftReportRequestSchema>): Promise<PrintOutcomeWire>;
  closeBusinessDay(input: z.infer<typeof CloseBusinessDayRequestSchema>): Promise<{
    readonly id: string;
    readonly businessDate: string;
    readonly zReportCount: number;
    readonly totalSalesPaisa: string;
  }>;
  runReport(input: z.infer<typeof RunReportRequestSchema>): Promise<ReportResultWire>;
  exportReport(input: z.infer<typeof ExportReportRequestSchema>): Promise<{
    readonly filename: string;
    readonly mimeType: string;
    readonly contentBase64: string;
  }>;
  listBackups(actorId: string): Promise<{
    readonly backupDir: string;
    readonly backups: readonly BackupRunWire[];
  }>;
  createBackup(input: z.infer<typeof CreateBackupRequestSchema>): Promise<BackupRunWire>;
  verifyBackupDrill(input: z.infer<typeof VerifyBackupDrillRequestSchema>): Promise<{
    readonly backupId: string;
    readonly integrityStatus: string;
    readonly salesCount: number;
    readonly itemsCount: number;
    readonly usersCount: number;
    readonly ok: boolean;
  }>;
  exportFullShopData(input: z.infer<typeof ExportFullDataRequestSchema>): Promise<{
    readonly filename: string;
    readonly fileCount: number;
    readonly sizeBytes: number;
    readonly zipBase64: string;
    readonly licenseState: string;
  }>;
}

export const IPC_CHANNELS = {
  bootstrap: "checkout:bootstrap",
  lookupBarcode: "checkout:lookupBarcode",
  searchItems: "checkout:searchItems",
  listQuickTab: "checkout:listQuickTab",
  searchCustomers: "checkout:searchCustomers",
  saveDraft: "checkout:saveDraft",
  holdBill: "checkout:holdBill",
  listHeldBills: "checkout:listHeldBills",
  recallHeldBill: "checkout:recallHeldBill",
  discardDraft: "checkout:discardDraft",
  quickAddItem: "checkout:quickAddItem",
  verifyManagerApproval: "checkout:verifyManagerApproval",
  finalizeBill: "checkout:finalizeBill",
  logPostPaymentLineVoid: "checkout:logPostPaymentLineVoid",
  openNoSaleDrawer: "checkout:openNoSaleDrawer",
  // Phase 1C Hardware & Print Queue
  getHardwareState: "hardware:getState",
  updatePrinterConfig: "hardware:updateConfig",
  runTestPrint: "hardware:testPrint",
  runDrawerTest: "hardware:testDrawer",
  listPrintJobs: "hardware:listPrintJobs",
  retryPrintJob: "hardware:retryPrintJob",
  reprintSale: "hardware:reprintSale",
  previewReceipt: "hardware:previewReceipt",
  generateSupportBundle: "hardware:supportBundle",
  setSimulatedPrinterFault: "hardware:setSimulatedFault",
  testScaleBarcode: "hardware:testScaleBarcode",
  // Phase 1D RBAC, Shifts, Reports & Backup
  switchUserPin: "auth:switchUserPin",
  loginPassword: "auth:loginPassword",
  getUsersAndRoles: "admin:getUsersAndRoles",
  createRole: "admin:createRole",
  updateRolePermissions: "admin:updateRolePermissions",
  createUser: "admin:createUser",
  updateUser: "admin:updateUser",
  getShiftsDashboard: "shifts:getDashboard",
  openShift: "shifts:openShift",
  recordCashMovement: "shifts:recordCashMovement",
  generateXReport: "shifts:generateXReport",
  blindCloseShift: "shifts:blindCloseShift",
  printShiftReport: "shifts:printReport",
  closeBusinessDay: "shifts:closeBusinessDay",
  runReport: "reports:run",
  exportReport: "reports:export",
  listBackups: "backup:list",
  createBackup: "backup:create",
  verifyBackupDrill: "backup:verifyDrill",
  exportFullShopData: "backup:exportFullData",
} as const;

export { IntegerStringSchema };
