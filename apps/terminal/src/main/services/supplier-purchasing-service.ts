/**
 * Purchasing, Goods Receiving (GRN), Supplier Returns & Suppliers/Payables Service
 * (Blueprint M6, M7, 5.2 & 8.2 Scenario 12).
 *
 * Invariants:
 * - Suppliers are deactivated, NEVER deleted; balances derive strictly from immutable supplier_ledger.
 * - Supplier payable balance === SUM(credit_paisa - debit_paisa) (GRN = credit; return/payment = debit).
 * - Receiving goods in cartons/packs converts strictly via item_units.factor_to_base_milli,
 *   creates/reuses batch+expiry records, posts immutable stock_movements + stock_levels in ONE TX,
 *   and updates items.avg_cost_paisa using exact integer half-up weighted average WITHOUT ever
 *   altering past sale_lines.cost_paisa.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import {
  computeLineValue,
  divRoundHalfUp,
  DomainError,
  formatPkr,
  formatQuantity,
  Money,
  Quantity,
  type Clock,
} from "@mart-pos/domain";
import { exportTabularPdf } from "../exports/tabular-export.js";
import type { AuditService } from "./audit-service.js";
import type { StockService } from "./stock-service.js";

export interface SupplierSummary {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly termsDays: number;
  readonly taxId: string | null;
  readonly active: boolean;
  readonly balancePaisa: bigint;
}

export interface SupplierLedgerEntry {
  readonly id: string;
  readonly entryDate: string;
  readonly kind: string;
  readonly debitPaisa: bigint;
  readonly creditPaisa: bigint;
  readonly runningBalancePaisa: bigint;
  readonly sourceDocType: string;
  readonly sourceDocId: string;
  readonly createdAt: string;
}

export interface PurchaseOrderSummary {
  readonly id: string;
  readonly poNumber: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly status: "DRAFT" | "APPROVED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
  readonly expectedDate: string | null;
  readonly totalPaisa: bigint;
  readonly createdAt: string;
  readonly lines: readonly {
    readonly id: string;
    readonly itemId: string;
    readonly itemName: string;
    readonly unitId: string;
    readonly unitName: string;
    readonly orderedMilli: bigint;
    readonly receivedMilli: bigint;
    readonly unitCostPaisa: bigint;
  }[];
}

export interface GoodsReceiptLineInput {
  readonly itemId: string;
  readonly unitId: string;
  readonly receivedMilli: bigint;
  readonly freeQtyMilli?: bigint;
  readonly unitCostPaisa: bigint;
  readonly batchNo?: string | null;
  readonly expiryDate?: string | null;
}

export interface GoodsReceiptResult {
  readonly id: string;
  readonly grnNumber: string;
  readonly supplierId: string;
  readonly supplierInvoiceNo: string;
  readonly totalPaisa: bigint;
  readonly lineCount: number;
  readonly createdBatchIds: readonly string[];
  readonly updatedAvgCosts: readonly { readonly itemId: string; readonly avgCostPaisa: bigint }[];
}

export interface BarcodeLabelItem {
  readonly itemCode: string;
  readonly itemName: string;
  readonly barcode: string;
  readonly priceText: string;
  readonly batchNo: string | null;
  readonly expiryDate: string | null;
  readonly copies: number;
  readonly zpl: string;
}

export class SupplierPurchasingService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalCode: string,
  ) {}

  private nextSequence(series: string): string {
    const businessDate = this.clock.todayBusinessDate();
    const yearMonth = `${businessDate.slice(2, 4)}${businessDate.slice(5, 7)}`;
    this.conn.raw
      .prepare(
        `INSERT INTO document_sequences (tenant_id, terminal_code, series, year_month, last_number)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT (tenant_id, terminal_code, series, year_month)
         DO UPDATE SET last_number = last_number + 1`,
      )
      .run(this.tenantId, this.terminalCode, series, yearMonth);

    const row = this.conn.raw
      .prepare(
        `SELECT last_number FROM document_sequences
         WHERE tenant_id = ? AND terminal_code = ? AND series = ? AND year_month = ?`,
      )
      .get(this.tenantId, this.terminalCode, series, yearMonth) as { last_number: number };
    return `${series}-${this.terminalCode}-${yearMonth}-${String(row.last_number).padStart(5, "0")}`;
  }

  // ============================================================================
  // Suppliers & Payables (Blueprint M7)
  // ============================================================================

  public createSupplier(input: {
    readonly name: string;
    readonly phone?: string | null;
    readonly termsDays?: number;
    readonly taxId?: string | null;
    readonly actorId: string;
  }): SupplierSummary {
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const name = input.name.trim();
    if (!name) {
      throw new DomainError("INVALID_SUPPLIER", "Supplier name is required.");
    }
    const termsDays = Math.max(0, input.termsDays ?? 0);

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO suppliers (id, tenant_id, name, phone, terms_days, tax_id, active, created_at, updated_at, version)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`,
        )
        .run(
          id,
          this.tenantId,
          name,
          input.phone?.trim() || null,
          termsDays,
          input.taxId?.trim() || null,
          now,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "SUPPLIER_CREATED",
        entity: "supplier",
        entityId: id,
        after: { name, termsDays },
      });
    });

    return {
      id,
      name,
      phone: input.phone?.trim() || null,
      termsDays,
      taxId: input.taxId?.trim() || null,
      active: true,
      balancePaisa: 0n,
    };
  }

  public deactivateSupplier(supplierId: string, actorId: string): void {
    const now = this.clock.nowUtcIso();
    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          "UPDATE suppliers SET active = 0, updated_at = ?, version = version + 1 WHERE tenant_id = ? AND id = ?",
        )
        .run(now, this.tenantId, supplierId);
      this.audit.record({
        actorId,
        action: "SUPPLIER_DEACTIVATED",
        entity: "supplier",
        entityId: supplierId,
      });
    });
  }

  public listSuppliers(includeInactive = false): SupplierSummary[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT s.id, s.name, s.phone, s.terms_days, s.tax_id, s.active,
                COALESCE((
                  SELECT SUM(sl.credit_paisa - sl.debit_paisa)
                  FROM supplier_ledger sl
                  WHERE sl.tenant_id = s.tenant_id AND sl.supplier_id = s.id
                ), 0) AS balance_p
         FROM suppliers s
         WHERE s.tenant_id = ? AND (? = 1 OR s.active = 1)
         ORDER BY s.active DESC, s.name ASC`,
      )
      .all(this.tenantId, includeInactive ? 1 : 0) as {
      id: string;
      name: string;
      phone: string | null;
      terms_days: number;
      tax_id: string | null;
      active: number;
      balance_p: number | bigint;
    }[];

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      termsDays: r.terms_days,
      taxId: r.tax_id,
      active: r.active === 1,
      balancePaisa: toBigIntValue(r.balance_p),
    }));
  }

  public getSupplierBalancePaisa(supplierId: string): bigint {
    const row = this.conn.raw
      .prepare(
        `SELECT COALESCE(SUM(credit_paisa - debit_paisa), 0) AS bal
         FROM supplier_ledger
         WHERE tenant_id = ? AND supplier_id = ?`,
      )
      .get(this.tenantId, supplierId) as { bal: number | bigint };
    return toBigIntValue(row.bal);
  }

  public getSupplierStatement(supplierId: string): {
    readonly supplier: SupplierSummary;
    readonly entries: readonly SupplierLedgerEntry[];
    readonly statementText: string;
    readonly pdfBase64: string;
  } {
    const supplier = this.listSuppliers(true).find((s) => s.id === supplierId);
    if (!supplier) {
      throw new DomainError("SUPPLIER_NOT_FOUND", "Supplier was not found.");
    }

    const rows = this.conn.raw
      .prepare(
        `SELECT id, entry_date, kind, debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
         FROM supplier_ledger
         WHERE tenant_id = ? AND supplier_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(this.tenantId, supplierId) as {
      id: string;
      entry_date: string;
      kind: string;
      debit_paisa: number | bigint;
      credit_paisa: number | bigint;
      source_doc_type: string;
      source_doc_id: string;
      created_at: string;
    }[];

    let running = 0n;
    const entries: SupplierLedgerEntry[] = rows.map((r) => {
      const debit = toBigIntValue(r.debit_paisa);
      const credit = toBigIntValue(r.credit_paisa);
      running += credit - debit;
      return {
        id: r.id,
        entryDate: r.entry_date,
        kind: r.kind,
        debitPaisa: debit,
        creditPaisa: credit,
        runningBalancePaisa: running,
        sourceDocType: r.source_doc_type,
        sourceDocId: r.source_doc_id,
        createdAt: r.created_at,
      };
    });

    const lines = [
      `Supplier Statement: ${supplier.name}`,
      `Payable Balance: ${formatPkr(Money.fromPaisa(running))}`,
      ...entries.map(
        (e) =>
          `${e.entryDate} | ${e.kind} | Cr ${formatPkr(Money.fromPaisa(e.creditPaisa))} | Dr ${formatPkr(Money.fromPaisa(e.debitPaisa))} | Bal ${formatPkr(Money.fromPaisa(e.runningBalancePaisa))}`,
      ),
    ];

    const pdf = exportTabularPdf(
      `Supplier Statement - ${supplier.name}`,
      `Phone: ${supplier.phone ?? "-"} | Terms: ${supplier.termsDays} days | Balance: ${formatPkr(Money.fromPaisa(running))}`,
      [
        { key: "date", label: "Date" },
        { key: "kind", label: "Type" },
        { key: "credit", label: "Credit (Purchase)", numeric: true },
        { key: "debit", label: "Debit (Paid/Ret)", numeric: true },
        { key: "balance", label: "Balance", numeric: true },
      ],
      entries.map((e) => ({
        date: e.entryDate,
        kind: e.kind,
        credit: formatPkr(Money.fromPaisa(e.creditPaisa)),
        debit: formatPkr(Money.fromPaisa(e.debitPaisa)),
        balance: formatPkr(Money.fromPaisa(e.runningBalancePaisa)),
      })),
      {
        date: "CLOSING",
        kind: "",
        credit: "",
        debit: "",
        balance: formatPkr(Money.fromPaisa(running)),
      },
    );

    return {
      supplier,
      entries,
      statementText: lines.join("\n"),
      pdfBase64: pdf.toString("base64"),
    };
  }

  public recordSupplierPayment(input: {
    readonly supplierId: string;
    readonly amountPaisa: bigint;
    readonly method: string;
    readonly reference: string;
    readonly actorId: string;
  }): { readonly ledgerId: string; readonly newBalancePaisa: bigint } {
    if (input.amountPaisa <= 0n) {
      throw new DomainError("INVALID_PAYMENT", "Supplier payment amount must be positive.");
    }
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = this.clock.todayBusinessDate();

    this.conn.runInTransaction(() => {
      const sup = this.conn.raw
        .prepare("SELECT id FROM suppliers WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, input.supplierId) as { id: string } | undefined;
      if (!sup) {
        throw new DomainError("SUPPLIER_NOT_FOUND", "Supplier was not found.");
      }

      this.conn.raw
        .prepare(
          `INSERT INTO supplier_ledger (
            id, tenant_id, branch_id, supplier_id, entry_date, kind,
            debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'payment', ?, 0, 'supplier_payment', ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          input.supplierId,
          businessDate,
          input.amountPaisa,
          `${input.method}:${input.reference.trim() || id}`,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "SUPPLIER_PAYMENT_RECORDED",
        entity: "supplier",
        entityId: input.supplierId,
        after: { amountPaisa: input.amountPaisa, method: input.method, reference: input.reference },
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'supplier_payment', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          id,
          JSON.stringify({
            supplierId: input.supplierId,
            amountPaisa: input.amountPaisa.toString(10),
            method: input.method,
            reference: input.reference,
          }),
          now,
        );
    });

    return { ledgerId: id, newBalancePaisa: this.getSupplierBalancePaisa(input.supplierId) };
  }

  // ============================================================================
  // Purchase Orders & Goods Receiving (Blueprint M6 & Scenario 12)
  // ============================================================================

  public createPurchaseOrder(input: {
    readonly supplierId: string;
    readonly expectedDate?: string | null;
    readonly actorId: string;
    readonly approveImmediately?: boolean;
    readonly lines: readonly {
      readonly itemId: string;
      readonly unitId: string;
      readonly orderedMilli: bigint;
      readonly unitCostPaisa: bigint;
    }[];
  }): PurchaseOrderSummary {
    if (input.lines.length === 0) {
      throw new DomainError("EMPTY_PO", "Add at least one item to create a purchase order.");
    }
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const initialStatus = input.approveImmediately ? "APPROVED" : "DRAFT";

    const poNumber = this.conn.runInTransaction(() => {
      const num = this.nextSequence("PO");
      this.conn.raw
        .prepare(
          `INSERT INTO purchase_orders (id, tenant_id, branch_id, supplier_id, status, expected_date, po_number, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          input.supplierId,
          initialStatus,
          input.expectedDate ?? null,
          num,
          now,
          now,
        );

      const lineStmt = this.conn.raw.prepare(
        `INSERT INTO po_lines (id, tenant_id, po_id, item_id, unit_id, ordered_milli, received_milli, unit_cost_paisa)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      );
      for (const l of input.lines) {
        lineStmt.run(
          generateUuidV7(this.clock),
          this.tenantId,
          id,
          l.itemId,
          l.unitId,
          l.orderedMilli,
          l.unitCostPaisa,
        );
      }

      this.audit.record({
        actorId: input.actorId,
        action: "PO_CREATED",
        entity: "purchase_order",
        entityId: id,
        after: { poNumber: num, status: initialStatus, lineCount: input.lines.length },
      });
      return num;
    });

    const loaded = this.listPurchaseOrders(50).find((p) => p.id === id);
    if (!loaded) {
      throw new DomainError("PO_NOT_FOUND", `Created PO ${poNumber} could not be loaded.`);
    }
    return loaded;
  }

  public approvePurchaseOrder(poId: string, actorId: string): void {
    const now = this.clock.nowUtcIso();
    this.conn.runInTransaction(() => {
      const row = this.conn.raw
        .prepare("SELECT status FROM purchase_orders WHERE tenant_id = ? AND id = ?")
        .get(this.tenantId, poId) as { status: string } | undefined;
      if (!row || row.status !== "DRAFT") {
        throw new DomainError("INVALID_PO_STATE", "Only DRAFT purchase orders can be approved.");
      }
      this.conn.raw
        .prepare(
          "UPDATE purchase_orders SET status = 'APPROVED', updated_at = ? WHERE tenant_id = ? AND id = ?",
        )
        .run(now, this.tenantId, poId);
      this.audit.record({
        actorId,
        action: "PO_APPROVED",
        entity: "purchase_order",
        entityId: poId,
      });
    });
  }

  public listPurchaseOrders(limit = 30): PurchaseOrderSummary[] {
    const poRows = this.conn.raw
      .prepare(
        `SELECT po.id, COALESCE(po.po_number, po.id) AS po_number, po.supplier_id, s.name AS supplier_name,
                po.status, po.expected_date, po.created_at
         FROM purchase_orders po
         JOIN suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
         WHERE po.tenant_id = ? AND po.branch_id = ?
         ORDER BY po.created_at DESC
         LIMIT ?`,
      )
      .all(this.tenantId, this.branchId, limit) as {
      id: string;
      po_number: string;
      supplier_id: string;
      supplier_name: string;
      status: PurchaseOrderSummary["status"];
      expected_date: string | null;
      created_at: string;
    }[];

    const lineStmt = this.conn.raw.prepare(
      `SELECT pl.id, pl.item_id, i.name_en AS item_name, pl.unit_id, iu.unit_name,
              pl.ordered_milli, pl.received_milli, pl.unit_cost_paisa
       FROM po_lines pl
       JOIN items i ON i.tenant_id = pl.tenant_id AND i.id = pl.item_id
       JOIN item_units iu ON iu.tenant_id = pl.tenant_id AND iu.id = pl.unit_id
       WHERE pl.tenant_id = ? AND pl.po_id = ?`,
    );

    return poRows.map((po) => {
      const lRows = lineStmt.all(this.tenantId, po.id) as {
        id: string;
        item_id: string;
        item_name: string;
        unit_id: string;
        unit_name: string;
        ordered_milli: number | bigint;
        received_milli: number | bigint;
        unit_cost_paisa: number | bigint;
      }[];

      let totalPaisa = 0n;
      const lines = lRows.map((l) => {
        const orderedMilli = toBigIntValue(l.ordered_milli);
        const unitCostPaisa = toBigIntValue(l.unit_cost_paisa);
        totalPaisa += computeLineValue(
          Money.fromPaisa(unitCostPaisa),
          Quantity.fromMilli(orderedMilli),
        ).paisa;
        return {
          id: l.id,
          itemId: l.item_id,
          itemName: l.item_name,
          unitId: l.unit_id,
          unitName: l.unit_name,
          orderedMilli,
          receivedMilli: toBigIntValue(l.received_milli),
          unitCostPaisa,
        };
      });

      return {
        id: po.id,
        poNumber: po.po_number,
        supplierId: po.supplier_id,
        supplierName: po.supplier_name,
        status: po.status,
        expectedDate: po.expected_date,
        totalPaisa,
        createdAt: po.created_at,
        lines,
      };
    });
  }

  public formatPurchaseOrderWhatsApp(poId: string): string {
    const po = this.listPurchaseOrders(50).find((p) => p.id === poId);
    if (!po) throw new DomainError("PO_NOT_FOUND", "Purchase order was not found.");
    const lines = [
      `Purchase Order: ${po.poNumber}`,
      `Supplier: ${po.supplierName}`,
      ...(po.expectedDate ? [`Expected: ${po.expectedDate}`] : []),
      ...po.lines.map(
        (l) =>
          `- ${l.itemName}: ${formatQuantity(Quantity.fromMilli(l.orderedMilli))} ${l.unitName} @ ${formatPkr(Money.fromPaisa(l.unitCostPaisa))}`,
      ),
      `Total: ${formatPkr(Money.fromPaisa(po.totalPaisa))}`,
    ];
    return lines.join("\n");
  }

  /**
   * Blueprint M6 & Scenario 12:
   * Receives supplier invoice directly or against an approved PO, converting carton/pack units
   * via factor_to_base_milli, creating/reusing batch+expiry rows, updating weighted-average
   * item cost (never altering past sale costs), posting immutable stock_movements + stock_levels
   * and crediting immutable supplier_ledger in ONE SQLite transaction.
   */
  public receiveGoods(input: {
    readonly supplierId: string;
    readonly supplierInvoiceNo: string;
    readonly poId?: string | null;
    readonly actorId: string;
    readonly lines: readonly GoodsReceiptLineInput[];
  }): GoodsReceiptResult {
    if (input.lines.length === 0) {
      throw new DomainError("EMPTY_GRN", "Add at least one received line.");
    }
    const invoiceNo = input.supplierInvoiceNo.trim();
    if (!invoiceNo) {
      throw new DomainError("MISSING_INVOICE_NO", "Supplier invoice number is required.");
    }

    const grnId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = this.clock.todayBusinessDate();

    return this.conn.runInTransaction(() => {
      if (input.poId) {
        const poRow = this.conn.raw
          .prepare("SELECT status FROM purchase_orders WHERE tenant_id = ? AND id = ?")
          .get(this.tenantId, input.poId) as { status: string } | undefined;
        if (!poRow || (poRow.status !== "APPROVED" && poRow.status !== "PARTIALLY_RECEIVED")) {
          throw new DomainError(
            "INVALID_PO_STATE",
            "Goods can only be received against an APPROVED or PARTIALLY_RECEIVED purchase order.",
          );
        }
      }

      const grnNumber = this.nextSequence("GRN");
      let grandTotalPaisa = 0n;
      const createdBatchIds: string[] = [];
      const updatedAvgCosts: { readonly itemId: string; readonly avgCostPaisa: bigint }[] = [];

      // Pre-compute grand total & validate units
      const prepared = input.lines.map((line) => {
        if (line.receivedMilli <= 0n) {
          throw new DomainError("INVALID_QTY", "Received quantity must be positive.");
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
          throw new DomainError("UNIT_NOT_FOUND", `Unit ${line.unitId} not found for item.`);
        }
        const factorMilli = toBigIntValue(unitRow.factor_to_base_milli);
        const paidBaseQtyMilli = Quantity.fromMilli(line.receivedMilli).convertToBase(
          Quantity.fromMilli(factorMilli),
        ).milli;
        const freeMilli = line.freeQtyMilli ?? 0n;
        const freeBaseQtyMilli =
          freeMilli > 0n
            ? Quantity.fromMilli(freeMilli).convertToBase(Quantity.fromMilli(factorMilli)).milli
            : 0n;
        const totalBaseQtyMilli = paidBaseQtyMilli + freeBaseQtyMilli;

        // Line cost = received (in purchase unit) * unitCostPaisa (per purchase unit)
        const lineTotalPaisa = computeLineValue(
          Money.fromPaisa(line.unitCostPaisa),
          Quantity.fromMilli(line.receivedMilli),
        ).paisa;
        grandTotalPaisa += lineTotalPaisa;

        // Base unit cost (effective across paid + free goods)
        const effectiveBaseCostPaisa =
          totalBaseQtyMilli > 0n ? divRoundHalfUp(lineTotalPaisa * 1000n, totalBaseQtyMilli) : 0n;

        return {
          line,
          paidBaseQtyMilli,
          freeMilli,
          totalBaseQtyMilli,
          lineTotalPaisa,
          effectiveBaseCostPaisa,
        };
      });

      this.conn.raw
        .prepare(
          `INSERT INTO goods_receipts (id, tenant_id, branch_id, supplier_id, supplier_invoice_no, po_id, total_paisa, grn_number, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          grnId,
          this.tenantId,
          this.branchId,
          input.supplierId,
          invoiceNo,
          input.poId ?? null,
          grandTotalPaisa,
          grnNumber,
          now,
        );

      for (const p of prepared) {
        // Compute current item on-hand BEFORE adding new receipt for weighted-average cost
        const currentStockRow = this.conn.raw
          .prepare(
            `SELECT COALESCE(SUM(on_hand_milli), 0) AS on_hand_m
             FROM stock_levels
             WHERE tenant_id = ? AND branch_id = ? AND item_id = ?`,
          )
          .get(this.tenantId, this.branchId, p.line.itemId) as { on_hand_m: number | bigint };
        const itemCostRow = this.conn.raw
          .prepare("SELECT avg_cost_paisa FROM items WHERE tenant_id = ? AND id = ?")
          .get(this.tenantId, p.line.itemId) as { avg_cost_paisa: number | bigint };

        const existingQtyMilli = toBigIntValue(currentStockRow.on_hand_m);
        const existingAvgCostPaisa = toBigIntValue(itemCostRow.avg_cost_paisa);

        // Weighted average cost in exact bigint paisa (only positive existing stock contributes)
        let nextAvgCostPaisa: bigint;
        if (existingQtyMilli > 0n && existingAvgCostPaisa > 0n) {
          const existingValue = computeLineValue(
            Money.fromPaisa(existingAvgCostPaisa),
            Quantity.fromMilli(existingQtyMilli),
          ).paisa;
          const combinedValue = existingValue + p.lineTotalPaisa;
          const combinedQtyMilli = existingQtyMilli + p.totalBaseQtyMilli;
          nextAvgCostPaisa = divRoundHalfUp(combinedValue * 1000n, combinedQtyMilli);
        } else {
          nextAvgCostPaisa = p.effectiveBaseCostPaisa;
        }

        // Create or reuse batch record if batchNo provided
        let batchId: string | null = null;
        const cleanBatchNo = p.line.batchNo?.trim();
        if (cleanBatchNo) {
          const existingBatch = this.conn.raw
            .prepare(
              `SELECT id FROM batches
               WHERE tenant_id = ? AND branch_id = ? AND item_id = ? AND batch_no = ?`,
            )
            .get(this.tenantId, this.branchId, p.line.itemId, cleanBatchNo) as
            { id: string } | undefined;

          if (existingBatch) {
            batchId = existingBatch.id;
          } else {
            batchId = generateUuidV7(this.clock);
            this.conn.raw
              .prepare(
                `INSERT INTO batches (id, tenant_id, branch_id, item_id, batch_no, expiry_date, cost_paisa, received_on, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                batchId,
                this.tenantId,
                this.branchId,
                p.line.itemId,
                cleanBatchNo,
                p.line.expiryDate?.trim() || null,
                p.effectiveBaseCostPaisa,
                businessDate,
                now,
              );
            createdBatchIds.push(batchId);
          }
        }

        this.conn.raw
          .prepare(
            `INSERT INTO grn_lines (id, tenant_id, grn_id, item_id, unit_id, batch_id, received_milli, free_qty_milli, unit_cost_paisa)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            generateUuidV7(this.clock),
            this.tenantId,
            grnId,
            p.line.itemId,
            p.line.unitId,
            batchId,
            p.line.receivedMilli,
            p.freeMilli,
            p.line.unitCostPaisa,
          );

        // Update weighted average cost on items (NEVER touches historical sale_lines.cost_paisa)
        this.conn.raw
          .prepare(
            "UPDATE items SET avg_cost_paisa = ?, updated_at = ?, version = version + 1 WHERE tenant_id = ? AND id = ?",
          )
          .run(nextAvgCostPaisa, now, this.tenantId, p.line.itemId);
        updatedAvgCosts.push({ itemId: p.line.itemId, avgCostPaisa: nextAvgCostPaisa });

        // Immutable stock movement + projection update in SAME transaction
        this.stock.insertMovementOnly({
          itemId: p.line.itemId,
          batchId,
          qtyDeltaMilli: p.totalBaseQtyMilli,
          reason: "purchase_receipt",
          sourceDocType: "goods_receipt",
          sourceDocId: grnId,
          costPaisa: p.effectiveBaseCostPaisa,
        });
        this.stock.applyProjectionDelta(p.line.itemId, batchId, p.totalBaseQtyMilli);

        // Update PO received progress if receiving against a PO
        if (input.poId) {
          this.conn.raw
            .prepare(
              `UPDATE po_lines
               SET received_milli = received_milli + ?
               WHERE tenant_id = ? AND po_id = ? AND item_id = ? AND unit_id = ?`,
            )
            .run(p.line.receivedMilli, this.tenantId, input.poId, p.line.itemId, p.line.unitId);
        }
      }

      if (input.poId) {
        const remainingRow = this.conn.raw
          .prepare(
            `SELECT COUNT(*) AS open_lines
             FROM po_lines
             WHERE tenant_id = ? AND po_id = ? AND received_milli < ordered_milli`,
          )
          .get(this.tenantId, input.poId) as { open_lines: number };
        const nextStatus = remainingRow.open_lines === 0 ? "RECEIVED" : "PARTIALLY_RECEIVED";
        this.conn.raw
          .prepare(
            "UPDATE purchase_orders SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
          )
          .run(nextStatus, now, this.tenantId, input.poId);
      }

      // Immutable supplier ledger credit (we owe supplier grandTotalPaisa)
      this.conn.raw
        .prepare(
          `INSERT INTO supplier_ledger (
            id, tenant_id, branch_id, supplier_id, entry_date, kind,
            debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'goods_receipt', 0, ?, 'goods_receipt', ?, ?)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          this.branchId,
          input.supplierId,
          businessDate,
          grandTotalPaisa,
          grnId,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "GOODS_RECEIVED",
        entity: "goods_receipt",
        entityId: grnId,
        after: { grnNumber, supplierInvoiceNo: invoiceNo, totalPaisa: grandTotalPaisa },
      });

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'goods_receipt', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          grnId,
          JSON.stringify({
            grnId,
            grnNumber,
            supplierId: input.supplierId,
            totalPaisa: grandTotalPaisa.toString(10),
          }),
          now,
        );

      return {
        id: grnId,
        grnNumber,
        supplierId: input.supplierId,
        supplierInvoiceNo: invoiceNo,
        totalPaisa: grandTotalPaisa,
        lineCount: prepared.length,
        createdBatchIds,
        updatedAvgCosts,
      };
    });
  }

  public createSupplierReturn(input: {
    readonly supplierId: string;
    readonly grnId?: string | null;
    readonly reason: string;
    readonly actorId: string;
    readonly lines: readonly {
      readonly itemId: string;
      readonly unitId: string;
      readonly batchId?: string | null;
      readonly qtyMilli: bigint;
      readonly unitCostPaisa: bigint;
    }[];
  }): { readonly id: string; readonly returnNumber: string; readonly totalPaisa: bigint } {
    if (input.lines.length === 0) {
      throw new DomainError("EMPTY_RETURN", "Add at least one item to return to supplier.");
    }
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = this.clock.todayBusinessDate();

    return this.conn.runInTransaction(() => {
      const returnNumber = this.nextSequence("SRET");
      let totalPaisa = 0n;

      const resolved = input.lines.map((l) => {
        const unitRow = this.conn.raw
          .prepare(
            "SELECT factor_to_base_milli FROM item_units WHERE tenant_id = ? AND id = ? AND item_id = ?",
          )
          .get(this.tenantId, l.unitId, l.itemId) as
          { factor_to_base_milli: number | bigint } | undefined;
        if (!unitRow) {
          throw new DomainError("UNIT_NOT_FOUND", "Unit not found for supplier return.");
        }
        const baseQtyMilli = Quantity.fromMilli(l.qtyMilli).convertToBase(
          Quantity.fromMilli(toBigIntValue(unitRow.factor_to_base_milli)),
        ).milli;
        const lineTotalPaisa = computeLineValue(
          Money.fromPaisa(l.unitCostPaisa),
          Quantity.fromMilli(l.qtyMilli),
        ).paisa;
        totalPaisa += lineTotalPaisa;
        return { l, baseQtyMilli, lineTotalPaisa };
      });

      this.conn.raw
        .prepare(
          `INSERT INTO supplier_returns (id, tenant_id, branch_id, return_number, supplier_id, grn_id, reason, total_paisa, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          this.tenantId,
          this.branchId,
          returnNumber,
          input.supplierId,
          input.grnId ?? null,
          input.reason.trim(),
          totalPaisa,
          input.actorId,
          now,
        );

      for (const r of resolved) {
        this.conn.raw
          .prepare(
            `INSERT INTO supplier_return_lines (id, tenant_id, return_id, item_id, unit_id, batch_id, qty_milli, base_qty_milli, unit_cost_paisa, line_total_paisa)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            generateUuidV7(this.clock),
            this.tenantId,
            id,
            r.l.itemId,
            r.l.unitId,
            r.l.batchId ?? null,
            r.l.qtyMilli,
            r.baseQtyMilli,
            r.l.unitCostPaisa,
            r.lineTotalPaisa,
          );

        this.stock.insertMovementOnly({
          itemId: r.l.itemId,
          batchId: r.l.batchId ?? null,
          qtyDeltaMilli: -r.baseQtyMilli,
          reason: "return",
          sourceDocType: "supplier_return",
          sourceDocId: id,
          costPaisa: r.l.unitCostPaisa,
        });
        this.stock.applyProjectionDelta(r.l.itemId, r.l.batchId ?? null, -r.baseQtyMilli);
      }

      // Debit supplier ledger (reduces payable balance)
      this.conn.raw
        .prepare(
          `INSERT INTO supplier_ledger (
            id, tenant_id, branch_id, supplier_id, entry_date, kind,
            debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'supplier_return', ?, 0, 'supplier_return', ?, ?)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          this.branchId,
          input.supplierId,
          businessDate,
          totalPaisa,
          id,
          now,
        );

      this.audit.record({
        actorId: input.actorId,
        action: "SUPPLIER_RETURN_POSTED",
        entity: "supplier_return",
        entityId: id,
        after: { returnNumber, totalPaisa },
        reason: input.reason.trim(),
      });

      return { id, returnNumber, totalPaisa };
    });
  }

  public generateGrnBarcodeLabels(grnId: string): BarcodeLabelItem[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT i.code, i.name_en, gl.received_milli, b.batch_no, b.expiry_date,
                COALESCE((
                  SELECT ib.barcode FROM item_barcodes ib
                  WHERE ib.tenant_id = i.tenant_id AND ib.item_id = i.id AND ib.is_primary = 1
                  LIMIT 1
                ), i.code) AS barcode,
                COALESCE((
                  SELECT ip.price_paisa FROM item_prices ip
                  WHERE ip.tenant_id = i.tenant_id AND ip.item_id = i.id AND ip.price_list = 'default'
                  ORDER BY ip.effective_from DESC LIMIT 1
                ), 0) AS sell_price_p
         FROM grn_lines gl
         JOIN items i ON i.tenant_id = gl.tenant_id AND i.id = gl.item_id
         LEFT JOIN batches b ON b.tenant_id = gl.tenant_id AND b.id = gl.batch_id
         WHERE gl.tenant_id = ? AND gl.grn_id = ?`,
      )
      .all(this.tenantId, grnId) as {
      code: string;
      name_en: string;
      received_milli: number | bigint;
      batch_no: string | null;
      expiry_date: string | null;
      barcode: string;
      sell_price_p: number | bigint;
    }[];

    return rows.map((r) => {
      const priceText = formatPkr(Money.fromPaisa(toBigIntValue(r.sell_price_p)));
      const copies = Math.max(1, Number(toBigIntValue(r.received_milli) / 1000n));
      const zpl = [
        "^XA",
        `^FO24,20^A0N,26,26^FD${r.name_en.slice(0, 28)}^FS`,
        `^FO24,52^BY2,2,50^BCN,50,Y,N,N^FD${r.barcode}^FS`,
        `^FO24,132^A0N,28,28^FD${priceText}^FS`,
        ...(r.expiry_date ? [`^FO200,136^A0N,20,20^FDEXP ${r.expiry_date}^FS`] : []),
        `^PQ${copies}`,
        "^XZ",
      ].join("\n");
      return {
        itemCode: r.code,
        itemName: r.name_en,
        barcode: r.barcode,
        priceText,
        batchNo: r.batch_no,
        expiryDate: r.expiry_date,
        copies,
        zpl,
      };
    });
  }

  public listGoodsReceipts(limit = 30): readonly {
    readonly id: string;
    readonly grnNumber: string;
    readonly supplierId: string;
    readonly supplierName: string;
    readonly supplierInvoiceNo: string;
    readonly poId: string | null;
    readonly totalPaisa: bigint;
    readonly lineCount: number;
    readonly createdAt: string;
  }[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT gr.id, COALESCE(gr.grn_number, gr.id) AS grn_number,
                gr.supplier_id, s.name AS supplier_name, gr.supplier_invoice_no,
                gr.po_id, gr.total_paisa, gr.created_at,
                (SELECT COUNT(*) FROM grn_lines gl WHERE gl.tenant_id = gr.tenant_id AND gl.grn_id = gr.id) AS line_count
         FROM goods_receipts gr
         JOIN suppliers s ON s.tenant_id = gr.tenant_id AND s.id = gr.supplier_id
         WHERE gr.tenant_id = ? AND gr.branch_id = ?
         ORDER BY gr.created_at DESC
         LIMIT ?`,
      )
      .all(this.tenantId, this.branchId, limit) as {
      id: string;
      grn_number: string;
      supplier_id: string;
      supplier_name: string;
      supplier_invoice_no: string;
      po_id: string | null;
      total_paisa: number | bigint;
      created_at: string;
      line_count: number;
    }[];

    return rows.map((r) => ({
      id: r.id,
      grnNumber: r.grn_number,
      supplierId: r.supplier_id,
      supplierName: r.supplier_name,
      supplierInvoiceNo: r.supplier_invoice_no,
      poId: r.po_id,
      totalPaisa: toBigIntValue(r.total_paisa),
      lineCount: r.line_count,
      createdAt: r.created_at,
    }));
  }
}
