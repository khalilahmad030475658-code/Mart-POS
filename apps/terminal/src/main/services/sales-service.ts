/**
 * Module invariants (AGENTS.md Rule 9 & Blueprint 3.3, 5.2-5.4, M1):
 * - finalizeBill executes inside ONE SQLite transaction with PRAGMA synchronous=FULL.
 * - Idempotent by draftId: repeated calls return the existing finalized bill untouched.
 * - Writes atomically: gap-free {terminal}-{yymm}-{seq} number, hash chain link, sales,
 *   sale_lines, sale_payments, stock_movements, stock_levels projection, customer_ledger
 *   (when credit), and outbox row.
 * - ZERO printing, cash drawer kick, or network I/O inside the transaction.
 */
import {
  computeDocumentHash,
  GENESIS_HASH,
  generateUuidV7,
  toBigIntValue,
  type HashChainEntry,
  type LocalDatabaseConnection,
} from "@mart-pos/db";
import {
  computeCashRounding,
  computeInvoiceTotals,
  DomainError,
  findActiveTaxCode,
  Money,
  Quantity,
  sumMoney,
  type Clock,
  type TaxCode,
} from "@mart-pos/domain";
import { FinalizeBillInputSchema, type FinalizeBillInput } from "@mart-pos/schemas";
import type { AuditService } from "./audit-service.js";
import type { StockService } from "./stock-service.js";

export const FINALIZE_FAULT_STEPS = [
  "after_sequence",
  "after_sale",
  "after_lines",
  "after_payments",
  "after_movements",
  "after_projection",
  "after_ledger",
  "after_outbox",
] as const;

export type FinalizeFaultStep = (typeof FINALIZE_FAULT_STEPS)[number];

export interface FinalizeBillOptions {
  readonly faultHook?: (step: FinalizeFaultStep) => void;
}

export interface FinalizedBillResult {
  readonly id: string;
  readonly draftId: string;
  readonly number: string;
  readonly subtotalPaisa: bigint;
  readonly discountPaisa: bigint;
  readonly taxPaisa: bigint;
  readonly roundingPaisa: bigint;
  readonly totalPaisa: bigint;
  readonly prevHash: string;
  readonly hash: string;
  readonly idempotentReplay: boolean;
}

interface HashableSalePayload {
  readonly id: string;
  readonly draftId: string;
  readonly number: string;
  readonly terminalCode: string;
  readonly businessDate: string;
  readonly deviceTime: string;
  readonly subtotalPaisa: string;
  readonly discountPaisa: string;
  readonly taxPaisa: string;
  readonly roundingPaisa: string;
  readonly totalPaisa: string;
  readonly lines: readonly {
    readonly itemId: string;
    readonly unitId: string;
    readonly qtyMilli: string;
    readonly lineTotalPaisa: string;
    readonly taxPaisa: string;
  }[];
}

export class SalesService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly stock: StockService,
    private readonly audit: AuditService | undefined,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalCode: string,
  ) {}

  private loadActiveTaxCodes(): TaxCode[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT code, label, rate_bp, kind, effective_from, effective_to, flags_json
         FROM tax_codes
         WHERE tenant_id = ? AND active = 1`,
      )
      .all(this.tenantId) as {
      code: string;
      label: string;
      rate_bp: number | bigint;
      kind: TaxCode["kind"];
      effective_from: string;
      effective_to: string | null;
      flags_json: string;
    }[];

    return rows.map((r) => ({
      code: r.code,
      label: r.label,
      rateBp: toBigIntValue(r.rate_bp),
      kind: r.kind,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to,
      flags: JSON.parse(r.flags_json) as Record<string, boolean>,
    }));
  }

  public finalizeBill(
    rawInput: FinalizeBillInput,
    options: FinalizeBillOptions = {},
  ): FinalizedBillResult {
    const input = FinalizeBillInputSchema.parse(rawInput);

    return this.conn.runInTransaction(() => {
      // 1. Idempotency check by draft_id (AGENTS.md Rule 8 & 9)
      const existing = this.conn.raw
        .prepare(
          `SELECT id, draft_id, number, subtotal_paisa, discount_paisa, tax_paisa,
                  rounding_paisa, total_paisa, prev_hash, hash
           FROM sales
           WHERE tenant_id = ? AND draft_id = ? AND status = 'FINALIZED'`,
        )
        .get(this.tenantId, input.draftId) as
        | {
            id: string;
            draft_id: string;
            number: string;
            subtotal_paisa: number | bigint;
            discount_paisa: number | bigint;
            tax_paisa: number | bigint;
            rounding_paisa: number | bigint;
            total_paisa: number | bigint;
            prev_hash: string;
            hash: string;
          }
        | undefined;

      if (existing) {
        return {
          id: existing.id,
          draftId: existing.draft_id,
          number: existing.number,
          subtotalPaisa: toBigIntValue(existing.subtotal_paisa),
          discountPaisa: toBigIntValue(existing.discount_paisa),
          taxPaisa: toBigIntValue(existing.tax_paisa),
          roundingPaisa: toBigIntValue(existing.rounding_paisa),
          totalPaisa: toBigIntValue(existing.total_paisa),
          prevHash: existing.prev_hash,
          hash: existing.hash,
          idempotentReplay: true,
        };
      }

      // 2. Verify shift is OPEN
      const shift = this.conn.raw
        .prepare("SELECT status FROM shifts WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.shiftId) as { status: string } | undefined;
      if (!shift || shift.status !== "OPEN") {
        throw new DomainError("SHIFT_NOT_OPEN", "An open shift is required to finalize a bill.");
      }

      const deviceTime = this.clock.nowUtcIso();
      const businessDate = this.clock.todayBusinessDate();
      const taxCodes = this.loadActiveTaxCodes();

      // 3. Load item/unit metadata and calculate totals strictly via @mart-pos/domain
      const resolvedLines = input.lines.map((line, index) => {
        const itemRow = this.conn.raw
          .prepare(
            `SELECT id, tax_code, price_includes_tax, active, avg_cost_paisa
             FROM items
             WHERE tenant_id = ? AND id = ?`,
          )
          .get(this.tenantId, line.itemId) as
          | {
              id: string;
              tax_code: string;
              price_includes_tax: number;
              active: number;
              avg_cost_paisa: number | bigint;
            }
          | undefined;
        if (!itemRow || itemRow.active !== 1) {
          throw new DomainError("ITEM_NOT_FOUND", `Item ${line.itemId} is missing or inactive.`);
        }

        const unitRow = this.conn.raw
          .prepare(
            `SELECT id, factor_to_base_milli
             FROM item_units
             WHERE tenant_id = ? AND id = ? AND item_id = ?`,
          )
          .get(this.tenantId, line.unitId, line.itemId) as
          { id: string; factor_to_base_milli: number | bigint } | undefined;
        if (!unitRow) {
          throw new DomainError("UNIT_NOT_FOUND", `Unit ${line.unitId} does not belong to item.`);
        }

        const activeTax = findActiveTaxCode(taxCodes, itemRow.tax_code, businessDate);
        if (!activeTax) {
          throw new DomainError(
            "TAX_CODE_MISSING",
            `Active tax code ${itemRow.tax_code} not found for ${businessDate}.`,
          );
        }

        const qty = Quantity.fromMilli(line.qtyMilli);
        const factor = Quantity.fromMilli(toBigIntValue(unitRow.factor_to_base_milli));
        const baseQty = qty.convertToBase(factor);

        return {
          inputLine: line,
          lineNo: index + 1,
          baseQtyMilli: baseQty.milli,
          avgCostPaisa: toBigIntValue(itemRow.avg_cost_paisa),
          taxCode: activeTax,
          priceIncludesTax: itemRow.price_includes_tax === 1,
        };
      });

      const computed = computeInvoiceTotals({
        lines: resolvedLines.map((r) => ({
          id: String(r.lineNo),
          unitPrice: Money.fromPaisa(r.inputLine.unitPricePaisa),
          quantity: Quantity.fromMilli(r.inputLine.qtyMilli),
          lineDiscount: Money.fromPaisa(r.inputLine.lineDiscountPaisa),
          taxCode: r.taxCode,
          priceIncludesTax: r.priceIncludesTax,
        })),
        billDiscount: Money.fromPaisa(input.billDiscountPaisa),
      });

      const cashPaymentSum = sumMoney(
        input.payments
          .filter((p) => p.method === "cash")
          .map((p) => Money.fromPaisa(p.amountPaisa)),
      );
      const roundingMoney = input.applyCashRounding
        ? computeCashRounding(cashPaymentSum)
        : Money.zero();
      const grandTotal = computed.total.add(roundingMoney);

      // Validate payment reconciliation
      let paymentsTotalPaisa = 0n;
      let creditTotalPaisa = 0n;
      for (const p of input.payments) {
        if (p.method !== "cash" && p.changePaisa !== 0n) {
          throw new DomainError(
            "NON_CASH_CHANGE",
            "Only cash payments may produce a change amount.",
          );
        }
        if (p.tenderedPaisa - p.changePaisa !== p.amountPaisa) {
          throw new DomainError(
            "PAYMENT_TENDER_MISMATCH",
            "Payment tendered minus change must equal payment amount.",
          );
        }
        paymentsTotalPaisa += p.amountPaisa;
        if (p.method === "credit") {
          creditTotalPaisa += p.amountPaisa;
        }
      }
      if (paymentsTotalPaisa !== grandTotal.paisa) {
        throw new DomainError(
          "PAYMENT_TOTAL_MISMATCH",
          "Sum of payments must equal the finalized bill total.",
        );
      }
      if (creditTotalPaisa > 0n && !input.customerId) {
        throw new DomainError(
          "CREDIT_REQUIRES_CUSTOMER",
          "A customer account is required for credit (khata) payments.",
        );
      }
      if (creditTotalPaisa > 0n && input.customerId) {
        const custRow = this.conn.raw
          .prepare(
            `SELECT credit_limit_paisa,
                    COALESCE((
                      SELECT SUM(debit_paisa - credit_paisa)
                      FROM customer_ledger
                      WHERE tenant_id = ? AND customer_id = ?
                    ), 0) AS current_balance_paisa
             FROM customers
             WHERE tenant_id = ? AND id = ? AND active = 1`,
          )
          .get(this.tenantId, input.customerId, this.tenantId, input.customerId) as
          | { credit_limit_paisa: number | bigint; current_balance_paisa: number | bigint }
          | undefined;
        if (!custRow) {
          throw new DomainError("CUSTOMER_NOT_FOUND", "Selected customer was not found.");
        }
        const limitPaisa = toBigIntValue(custRow.credit_limit_paisa);
        const currentBalance = toBigIntValue(custRow.current_balance_paisa);
        if (currentBalance + creditTotalPaisa > limitPaisa) {
          const overrideValid = input.creditOverrideAuditId
            ? (
                this.conn.raw
                  .prepare(
                    `SELECT 1 AS ok
                   FROM audit_log
                   WHERE tenant_id = ? AND id = ? AND approver_id IS NOT NULL
                   LIMIT 1`,
                  )
                  .get(this.tenantId, input.creditOverrideAuditId) as { ok: number } | undefined
              )?.ok === 1
            : false;
          if (!overrideValid) {
            throw new DomainError(
              "CREDIT_LIMIT_EXCEEDED",
              "Credit amount exceeds customer credit limit. Ask a manager to approve with PIN.",
            );
          }
        }
      }

      // 4. Gap-free document numbering {terminal}-{yymm}-{seq} inside transaction
      const yearMonth = `${businessDate.slice(2, 4)}${businessDate.slice(5, 7)}`;
      this.conn.raw
        .prepare(
          `INSERT INTO document_sequences (tenant_id, terminal_code, series, year_month, last_number)
           VALUES (?, ?, 'SALE', ?, 1)
           ON CONFLICT (tenant_id, terminal_code, series, year_month)
           DO UPDATE SET last_number = last_number + 1`,
        )
        .run(this.tenantId, this.terminalCode, yearMonth);

      const seqRow = this.conn.raw
        .prepare(
          `SELECT last_number
           FROM document_sequences
           WHERE tenant_id = ? AND terminal_code = ? AND series = 'SALE' AND year_month = ?`,
        )
        .get(this.tenantId, this.terminalCode, yearMonth) as { last_number: number };
      const billNumber = `${this.terminalCode}-${yearMonth}-${String(seqRow.last_number).padStart(6, "0")}`;
      options.faultHook?.("after_sequence");

      // 5. Compute hash-chain link over canonical payload (monotonic by gap-free bill number)
      const prevRow = this.conn.raw
        .prepare(
          `SELECT hash
           FROM sales
           WHERE tenant_id = ? AND terminal_code = ? AND status = 'FINALIZED'
           ORDER BY number DESC
           LIMIT 1`,
        )
        .get(this.tenantId, this.terminalCode) as { hash: string } | undefined;
      const prevHash = prevRow?.hash ?? GENESIS_HASH;
      const existingDraft = this.conn.raw
        .prepare(
          `SELECT id
           FROM sales
           WHERE tenant_id = ? AND draft_id = ? AND status IN ('DRAFT', 'HELD')`,
        )
        .get(this.tenantId, input.draftId) as { id: string } | undefined;

      const saleId = existingDraft?.id ?? generateUuidV7(this.clock);

      const hashPayload: HashableSalePayload = {
        id: saleId,
        draftId: input.draftId,
        number: billNumber,
        terminalCode: this.terminalCode,
        businessDate,
        deviceTime,
        subtotalPaisa: computed.subtotal.paisa.toString(10),
        discountPaisa: computed.discountTotal.paisa.toString(10),
        taxPaisa: computed.taxTotal.paisa.toString(10),
        roundingPaisa: roundingMoney.paisa.toString(10),
        totalPaisa: grandTotal.paisa.toString(10),
        lines: resolvedLines.map((r, idx) => {
          const calc = computed.lines[idx];
          return {
            itemId: r.inputLine.itemId,
            unitId: r.inputLine.unitId,
            qtyMilli: r.inputLine.qtyMilli.toString(10),
            lineTotalPaisa: (calc?.lineTotal.paisa ?? 0n).toString(10),
            taxPaisa: (calc?.tax.paisa ?? 0n).toString(10),
          };
        }),
      };
      const saleHash = computeDocumentHash(prevHash, hashPayload);

      // 6. Write or promote DRAFT/HELD -> FINALIZED sale atomically
      if (existingDraft) {
        this.conn.raw
          .prepare("DELETE FROM sale_lines WHERE tenant_id = ? AND sale_id = ?")
          .run(this.tenantId, saleId);
        this.conn.raw
          .prepare(
            `UPDATE sales
             SET number = ?, shift_id = ?, cashier_id = ?, customer_id = ?,
                 subtotal_paisa = ?, discount_paisa = ?, tax_paisa = ?, rounding_paisa = ?,
                 total_paisa = ?, status = 'FINALIZED', device_time = ?, business_date = ?,
                 prev_hash = ?, hash = ?, held_at = NULL, draft_meta_json = NULL
             WHERE tenant_id = ? AND id = ?`,
          )
          .run(
            billNumber,
            input.shiftId,
            input.cashierId,
            input.customerId,
            computed.subtotal.paisa,
            computed.discountTotal.paisa,
            computed.taxTotal.paisa,
            roundingMoney.paisa,
            grandTotal.paisa,
            deviceTime,
            businessDate,
            prevHash,
            saleHash,
            this.tenantId,
            saleId,
          );
      } else {
        this.conn.raw
          .prepare(
            `INSERT INTO sales (
              id, draft_id, number, tenant_id, branch_id, terminal_code, shift_id, cashier_id,
              customer_id, subtotal_paisa, discount_paisa, tax_paisa, rounding_paisa, total_paisa,
              status, fiscal_state, fiscal_number, device_time, business_date, prev_hash, hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FINALIZED', 'NONE', NULL, ?, ?, ?, ?, ?)`,
          )
          .run(
            saleId,
            input.draftId,
            billNumber,
            this.tenantId,
            this.branchId,
            this.terminalCode,
            input.shiftId,
            input.cashierId,
            input.customerId,
            computed.subtotal.paisa,
            computed.discountTotal.paisa,
            computed.taxTotal.paisa,
            roundingMoney.paisa,
            grandTotal.paisa,
            deviceTime,
            businessDate,
            prevHash,
            saleHash,
            deviceTime,
          );
      }
      options.faultHook?.("after_sale");

      // 7. Write sale_lines (capturing historical avg_cost_paisa at sale time; never mutated later)
      const lineStmt = this.conn.raw.prepare(
        `INSERT INTO sale_lines (
          id, tenant_id, sale_id, line_no, item_id, unit_id, batch_id,
          qty_milli, base_qty_milli, unit_price_paisa, discount_paisa,
          tax_code, rate_bp, tax_paisa, line_total_paisa, cost_paisa
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (let i = 0; i < resolvedLines.length; i += 1) {
        const r = resolvedLines[i];
        const calc = computed.lines[i];
        if (!r || !calc) continue;
        lineStmt.run(
          generateUuidV7(this.clock),
          this.tenantId,
          saleId,
          r.lineNo,
          r.inputLine.itemId,
          r.inputLine.unitId,
          r.inputLine.batchId,
          r.inputLine.qtyMilli,
          r.baseQtyMilli,
          r.inputLine.unitPricePaisa,
          calc.totalDiscount.paisa,
          r.taxCode.code,
          r.taxCode.rateBp,
          calc.tax.paisa,
          calc.lineTotal.paisa,
          r.avgCostPaisa,
        );
      }
      options.faultHook?.("after_lines");

      // 8. Write sale_payments
      const payStmt = this.conn.raw.prepare(
        `INSERT INTO sale_payments (
          id, tenant_id, sale_id, method, amount_paisa, reference,
          tendered_paisa, change_paisa, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of input.payments) {
        payStmt.run(
          generateUuidV7(this.clock),
          this.tenantId,
          saleId,
          p.method,
          p.amountPaisa,
          p.reference,
          p.tenderedPaisa,
          p.changePaisa,
          deviceTime,
        );
      }
      options.faultHook?.("after_payments");

      // 9. Write stock_movements, then update stock_levels projection in same transaction
      for (const r of resolvedLines) {
        this.stock.insertMovementOnly({
          itemId: r.inputLine.itemId,
          batchId: r.inputLine.batchId,
          qtyDeltaMilli: -r.baseQtyMilli,
          reason: "sale",
          sourceDocType: "sale",
          sourceDocId: saleId,
          costPaisa: r.avgCostPaisa,
        });
      }
      options.faultHook?.("after_movements");

      for (const r of resolvedLines) {
        this.stock.applyProjectionDelta(r.inputLine.itemId, r.inputLine.batchId, -r.baseQtyMilli);
      }
      options.faultHook?.("after_projection");

      // 10. Customer credit ledger entry if credit tender present
      if (creditTotalPaisa > 0n && input.customerId) {
        this.conn.raw
          .prepare(
            `INSERT INTO customer_ledger (
              id, tenant_id, branch_id, customer_id, entry_date, kind,
              debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
            ) VALUES (?, ?, ?, ?, ?, 'credit_sale', ?, 0, 'sale', ?, ?)`,
          )
          .run(
            generateUuidV7(this.clock),
            this.tenantId,
            this.branchId,
            input.customerId,
            businessDate,
            creditTotalPaisa,
            saleId,
            deviceTime,
          );
      }
      options.faultHook?.("after_ledger");

      // 11. Write outbox event inside the same transaction
      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'sale_finalized', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          saleId,
          JSON.stringify(hashPayload),
          deviceTime,
        );
      options.faultHook?.("after_outbox");

      void this.audit;
      return {
        id: saleId,
        draftId: input.draftId,
        number: billNumber,
        subtotalPaisa: computed.subtotal.paisa,
        discountPaisa: computed.discountTotal.paisa,
        taxPaisa: computed.taxTotal.paisa,
        roundingPaisa: roundingMoney.paisa,
        totalPaisa: grandTotal.paisa,
        prevHash,
        hash: saleHash,
        idempotentReplay: false,
      };
    });
  }

  public getHashChainEntries(): HashChainEntry[] {
    const salesRows = this.conn.raw
      .prepare(
        `SELECT id, draft_id, number, terminal_code, business_date, device_time,
                subtotal_paisa, discount_paisa, tax_paisa, rounding_paisa, total_paisa,
                prev_hash, hash
         FROM sales
         WHERE tenant_id = ? AND terminal_code = ? AND status = 'FINALIZED'
         ORDER BY number ASC`,
      )
      .all(this.tenantId, this.terminalCode) as {
      id: string;
      draft_id: string;
      number: string;
      terminal_code: string;
      business_date: string;
      device_time: string;
      subtotal_paisa: number | bigint;
      discount_paisa: number | bigint;
      tax_paisa: number | bigint;
      rounding_paisa: number | bigint;
      total_paisa: number | bigint;
      prev_hash: string;
      hash: string;
    }[];

    const lineStmt = this.conn.raw.prepare(
      `SELECT item_id, unit_id, qty_milli, line_total_paisa, tax_paisa
       FROM sale_lines
       WHERE tenant_id = ? AND sale_id = ?
       ORDER BY line_no ASC`,
    );

    return salesRows.map((s) => {
      const lines = lineStmt.all(this.tenantId, s.id) as {
        item_id: string;
        unit_id: string;
        qty_milli: number | bigint;
        line_total_paisa: number | bigint;
        tax_paisa: number | bigint;
      }[];

      const payload: HashableSalePayload = {
        id: s.id,
        draftId: s.draft_id,
        number: s.number,
        terminalCode: s.terminal_code,
        businessDate: s.business_date,
        deviceTime: s.device_time,
        subtotalPaisa: toBigIntValue(s.subtotal_paisa).toString(10),
        discountPaisa: toBigIntValue(s.discount_paisa).toString(10),
        taxPaisa: toBigIntValue(s.tax_paisa).toString(10),
        roundingPaisa: toBigIntValue(s.rounding_paisa).toString(10),
        totalPaisa: toBigIntValue(s.total_paisa).toString(10),
        lines: lines.map((l) => ({
          itemId: l.item_id,
          unitId: l.unit_id,
          qtyMilli: toBigIntValue(l.qty_milli).toString(10),
          lineTotalPaisa: toBigIntValue(l.line_total_paisa).toString(10),
          taxPaisa: toBigIntValue(l.tax_paisa).toString(10),
        })),
      };

      return {
        prevHash: s.prev_hash,
        hash: s.hash,
        payload,
      };
    });
  }
}
