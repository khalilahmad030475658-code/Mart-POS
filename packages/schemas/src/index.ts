/**
 * @mart-pos/schemas — Shared Zod runtime validation schemas (Blueprint 4.2 & 4.3).
 *
 * Invariants:
 * - Monetary fields are validated strictly as integer bigint paisa (never float Number).
 * - Quantities are validated strictly as integer bigint milli-units.
 * - Every main-process service boundary validates external input through these schemas.
 */
import { z } from "zod";
export { z };

export const BigIntPaisaSchema = z.bigint();
export const NonNegativePaisaSchema = z.bigint().min(0n);
export const PositiveMilliSchema = z.bigint().min(1n);
export const NonNegativeMilliSchema = z.bigint().min(0n);

export const ExtraUnitInputSchema = z.object({
  unitName: z.string().trim().min(1).max(40),
  factorToBaseMilli: PositiveMilliSchema,
  barcode: z.string().trim().min(1).max(64).optional(),
  priceOverridePaisa: NonNegativePaisaSchema.optional(),
});

export const CreateItemInputSchema = z.object({
  code: z.string().trim().min(1).max(64),
  nameEn: z.string().trim().min(1).max(160),
  nameUr: z.string().trim().max(160).default(""),
  receiptName: z.string().trim().min(1).max(80),
  categoryId: z.string().trim().min(1).nullable().optional(),
  brandId: z.string().trim().min(1).nullable().optional(),
  baseUnit: z.string().trim().min(1).max(32),
  taxCode: z.string().trim().min(1).max(32),
  priceIncludesTax: z.boolean(),
  trackBatch: z.boolean(),
  isWeighed: z.boolean(),
  reorderLevelMilli: NonNegativeMilliSchema,
  classificationCode: z.string().trim().max(64).nullable().optional(),
  needsReview: z.boolean().optional(),
  pricePaisa: NonNegativePaisaSchema,
  primaryBarcode: z.string().trim().min(1).max(64),
  extraUnits: z.array(ExtraUnitInputSchema).optional(),
});

export const StockMovementReasonSchema = z.enum([
  "sale",
  "return",
  "purchase_receipt",
  "adjustment",
  "damage",
  "transfer_out",
  "transfer_in",
  "stock_take",
]);

export const StockMovementInputSchema = z.object({
  itemId: z.string().trim().min(1),
  batchId: z.string().trim().min(1).nullable(),
  qtyDeltaMilli: z.bigint().refine((v) => v !== 0n, "Quantity delta must not be zero."),
  reason: StockMovementReasonSchema,
  sourceDocType: z.string().trim().min(1).max(40),
  sourceDocId: z.string().trim().min(1).max(64),
  costPaisa: NonNegativePaisaSchema,
});

export const PaymentMethodSchema = z.enum(["cash", "card", "wallet", "credit", "other"]);

export const FinalizeLineInputSchema = z.object({
  itemId: z.string().trim().min(1),
  unitId: z.string().trim().min(1),
  batchId: z.string().trim().min(1).nullable(),
  qtyMilli: PositiveMilliSchema,
  unitPricePaisa: NonNegativePaisaSchema,
  lineDiscountPaisa: NonNegativePaisaSchema,
});

export const FinalizePaymentInputSchema = z.object({
  method: PaymentMethodSchema,
  amountPaisa: NonNegativePaisaSchema,
  tenderedPaisa: NonNegativePaisaSchema,
  changePaisa: NonNegativePaisaSchema,
  reference: z.string().trim().max(120).nullable(),
});

export const FinalizeBillInputSchema = z.object({
  draftId: z.string().trim().min(1).max(128),
  shiftId: z.string().trim().min(1),
  cashierId: z.string().trim().min(1),
  customerId: z.string().trim().min(1).nullable(),
  lines: z.array(FinalizeLineInputSchema).min(1),
  billDiscountPaisa: NonNegativePaisaSchema,
  applyCashRounding: z.boolean().optional(),
  creditOverrideAuditId: z.string().trim().min(1).nullable().optional(),
  payments: z.array(FinalizePaymentInputSchema).min(1),
});

export const OpenShiftInputSchema = z.object({
  cashierId: z.string().trim().min(1),
  openingFloatPaisa: NonNegativePaisaSchema,
});

export const CloseShiftInputSchema = z.object({
  shiftId: z.string().trim().min(1),
  countedCashPaisa: NonNegativePaisaSchema,
  approvedBy: z.string().trim().min(1),
  note: z.string().trim().max(240).optional(),
});

export const CashMovementInputSchema = z.object({
  shiftId: z.string().trim().min(1),
  kind: z.enum(["in", "out", "drop", "payout"]),
  amountPaisa: z.bigint().min(1n),
  reason: z.string().trim().min(1).max(200),
  approvedBy: z.string().trim().min(1),
});

export const PinLoginInputSchema = z.object({
  login: z.string().trim().min(1).max(64),
  pin: z.string().regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits."),
});

export type CreateItemInput = z.infer<typeof CreateItemInputSchema>;
export type StockMovementInput = z.infer<typeof StockMovementInputSchema>;
export type FinalizeBillInput = z.infer<typeof FinalizeBillInputSchema>;
export type OpenShiftInput = z.infer<typeof OpenShiftInputSchema>;
export type CloseShiftInput = z.infer<typeof CloseShiftInputSchema>;
export type CashMovementInput = z.infer<typeof CashMovementInputSchema>;
