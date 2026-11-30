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
} as const;

export { IntegerStringSchema };
