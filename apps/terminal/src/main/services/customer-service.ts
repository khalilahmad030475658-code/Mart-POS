/**
 * Module invariants (Blueprint 5.2, M8 & 8.2 Scenario 14):
 * - Customer phone is unique per tenant when present.
 * - Customer balance is always derived from SUM(debit_paisa - credit_paisa) in immutable customer_ledger.
 * - Customers are deactivated (active = 0), NEVER deleted; existing balances remain intact.
 * - Customer payments write immutable credit rows in customer_ledger, audit log, and outbox in ONE TX
 *   and return formatted thermal receipt lines ready for PrintQueueService.
 * - Lookup by phone or name completes in 2 keystrokes for checkout F3.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, formatPkr, Money, type Clock } from "@mart-pos/domain";
import { exportTabularPdf } from "../exports/tabular-export.js";
import type { AuditService } from "./audit-service.js";

export interface CustomerSummary {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly address: string | null;
  readonly customerGroup: string;
  readonly creditLimitPaisa: bigint;
  readonly balancePaisa: bigint;
  readonly availableCreditPaisa: bigint;
  readonly active: boolean;
}

export interface CreateCustomerInput {
  readonly name: string;
  readonly phone?: string | null;
  readonly address?: string | null;
  readonly customerGroup?: string;
  readonly creditLimitPaisa: bigint;
}

export interface CustomerLedgerEntry {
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

export interface CustomerPaymentResult {
  readonly ledgerId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly amountPaisa: bigint;
  readonly previousBalancePaisa: bigint;
  readonly newBalancePaisa: bigint;
  readonly method: string;
  readonly reference: string;
  readonly paymentReceiptLines: readonly string[];
}

export class CustomerService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
    private readonly branchId = "branch-main",
    private readonly audit?: AuditService,
  ) {}

  public createCustomer(input: CreateCustomerInput, actorId?: string): CustomerSummary {
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const name = input.name.trim();
    if (!name) {
      throw new DomainError("INVALID_CUSTOMER", "Customer name is required.");
    }
    const phone = input.phone?.trim() ? input.phone.trim() : null;
    const address = input.address?.trim() ? input.address.trim() : null;
    const group = input.customerGroup?.trim() || "default";

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO customers (
            id, tenant_id, name, phone, address, customer_group,
            credit_limit_paisa, active, created_at, updated_at, version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`,
        )
        .run(id, this.tenantId, name, phone, address, group, input.creditLimitPaisa, now, now);

      if (this.audit && actorId) {
        this.audit.record({
          actorId,
          action: "CUSTOMER_CREATED",
          entity: "customer",
          entityId: id,
          after: { name, phone, creditLimitPaisa: input.creditLimitPaisa },
        });
      }
    });

    return {
      id,
      name,
      phone,
      address,
      customerGroup: group,
      creditLimitPaisa: input.creditLimitPaisa,
      balancePaisa: 0n,
      availableCreditPaisa: input.creditLimitPaisa > 0n ? input.creditLimitPaisa : 0n,
      active: true,
    };
  }

  public updateCustomer(input: {
    readonly customerId: string;
    readonly name?: string;
    readonly phone?: string | null;
    readonly address?: string | null;
    readonly customerGroup?: string;
    readonly creditLimitPaisa?: bigint;
    readonly actorId: string;
  }): CustomerSummary {
    const existing = this.getCustomerById(input.customerId, true);
    if (!existing) {
      throw new DomainError("CUSTOMER_NOT_FOUND", "Customer was not found.");
    }
    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    if (!nextName) {
      throw new DomainError("INVALID_CUSTOMER", "Customer name is required.");
    }
    const nextPhone = input.phone !== undefined ? input.phone?.trim() || null : existing.phone;
    const nextAddress =
      input.address !== undefined ? input.address?.trim() || null : existing.address;
    const nextGroup =
      input.customerGroup !== undefined
        ? input.customerGroup.trim() || "default"
        : existing.customerGroup;
    const nextLimit = input.creditLimitPaisa ?? existing.creditLimitPaisa;
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `UPDATE customers
           SET name = ?, phone = ?, address = ?, customer_group = ?,
               credit_limit_paisa = ?, updated_at = ?, version = version + 1
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(
          nextName,
          nextPhone,
          nextAddress,
          nextGroup,
          nextLimit,
          now,
          this.tenantId,
          input.customerId,
        );

      if (this.audit) {
        this.audit.record({
          actorId: input.actorId,
          action: "CUSTOMER_UPDATED",
          entity: "customer",
          entityId: input.customerId,
          before: { name: existing.name, creditLimitPaisa: existing.creditLimitPaisa },
          after: { name: nextName, creditLimitPaisa: nextLimit },
        });
      }
    });

    const reloaded = this.getCustomerById(input.customerId, true);
    if (!reloaded) {
      throw new DomainError("CUSTOMER_NOT_FOUND", "Customer could not be reloaded.");
    }
    return reloaded;
  }

  /**
   * Blueprint M8: Customers are deactivated, NEVER deleted. Existing balance stays intact.
   */
  public deactivateCustomer(customerId: string, actorId: string): void {
    const now = this.clock.nowUtcIso();
    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `UPDATE customers SET active = 0, updated_at = ?, version = version + 1
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(now, this.tenantId, customerId);

      if (this.audit) {
        this.audit.record({
          actorId,
          action: "CUSTOMER_DEACTIVATED",
          entity: "customer",
          entityId: customerId,
        });
      }
    });
  }

  public getCustomerById(customerId: string, includeInactive = false): CustomerSummary | undefined {
    const row = this.conn.raw
      .prepare(
        `SELECT
           c.id, c.name, c.phone, c.address, c.customer_group, c.credit_limit_paisa, c.active,
           COALESCE((
             SELECT SUM(cl.debit_paisa - cl.credit_paisa)
             FROM customer_ledger cl
             WHERE cl.tenant_id = c.tenant_id AND cl.customer_id = c.id
           ), 0) AS balance_paisa
         FROM customers c
         WHERE c.tenant_id = ? AND c.id = ? AND (? = 1 OR c.active = 1)`,
      )
      .get(this.tenantId, customerId, includeInactive ? 1 : 0) as
      | {
          id: string;
          name: string;
          phone: string | null;
          address: string | null;
          customer_group: string;
          credit_limit_paisa: number | bigint;
          active: number;
          balance_paisa: number | bigint;
        }
      | undefined;

    if (!row) return undefined;
    const creditLimitPaisa = toBigIntValue(row.credit_limit_paisa);
    const balancePaisa = toBigIntValue(row.balance_paisa);
    const available = creditLimitPaisa - balancePaisa;
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      address: row.address,
      customerGroup: row.customer_group,
      creditLimitPaisa,
      balancePaisa,
      availableCreditPaisa: available > 0n ? available : 0n,
      active: row.active === 1,
    };
  }

  public listCustomers(includeInactive = false, limit = 100): CustomerSummary[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT
           c.id, c.name, c.phone, c.address, c.customer_group, c.credit_limit_paisa, c.active,
           COALESCE((
             SELECT SUM(cl.debit_paisa - cl.credit_paisa)
             FROM customer_ledger cl
             WHERE cl.tenant_id = c.tenant_id AND cl.customer_id = c.id
           ), 0) AS balance_paisa
         FROM customers c
         WHERE c.tenant_id = ? AND (? = 1 OR c.active = 1)
         ORDER BY c.active DESC, balance_paisa DESC, c.name ASC
         LIMIT ?`,
      )
      .all(this.tenantId, includeInactive ? 1 : 0, limit) as {
      id: string;
      name: string;
      phone: string | null;
      address: string | null;
      customer_group: string;
      credit_limit_paisa: number | bigint;
      active: number;
      balance_paisa: number | bigint;
    }[];

    return rows.map((row) => {
      const creditLimitPaisa = toBigIntValue(row.credit_limit_paisa);
      const balancePaisa = toBigIntValue(row.balance_paisa);
      const available = creditLimitPaisa - balancePaisa;
      return {
        id: row.id,
        name: row.name,
        phone: row.phone,
        address: row.address,
        customerGroup: row.customer_group,
        creditLimitPaisa,
        balancePaisa,
        availableCreditPaisa: available > 0n ? available : 0n,
        active: row.active === 1,
      };
    });
  }

  public searchCustomers(query: string, limit = 20): CustomerSummary[] {
    const trimmed = query.trim();
    const pattern = `%${trimmed}%`;
    const rows = this.conn.raw
      .prepare(
        `SELECT
           c.id, c.name, c.phone, c.address, c.customer_group, c.credit_limit_paisa, c.active,
           COALESCE((
             SELECT SUM(cl.debit_paisa - cl.credit_paisa)
             FROM customer_ledger cl
             WHERE cl.tenant_id = c.tenant_id AND cl.customer_id = c.id
           ), 0) AS balance_paisa
         FROM customers c
         WHERE c.tenant_id = ? AND c.active = 1
           AND (? = '' OR c.name LIKE ? OR COALESCE(c.phone, '') LIKE ?)
         ORDER BY c.name ASC
         LIMIT ?`,
      )
      .all(this.tenantId, trimmed, pattern, pattern, limit) as {
      id: string;
      name: string;
      phone: string | null;
      address: string | null;
      customer_group: string;
      credit_limit_paisa: number | bigint;
      active: number;
      balance_paisa: number | bigint;
    }[];

    return rows.map((row) => {
      const creditLimitPaisa = toBigIntValue(row.credit_limit_paisa);
      const balancePaisa = toBigIntValue(row.balance_paisa);
      const available = creditLimitPaisa - balancePaisa;
      return {
        id: row.id,
        name: row.name,
        phone: row.phone,
        address: row.address,
        customerGroup: row.customer_group,
        creditLimitPaisa,
        balancePaisa,
        availableCreditPaisa: available > 0n ? available : 0n,
        active: row.active === 1,
      };
    });
  }

  /**
   * Blueprint M8 & Scenario 14: Receive customer khata payment (cash/bank/wallet),
   * post immutable credit entry in customer_ledger + audit + outbox, and return receipt lines.
   */
  public recordCustomerPayment(input: {
    readonly customerId: string;
    readonly amountPaisa: bigint;
    readonly method: string;
    readonly reference?: string | null;
    readonly actorId: string;
  }): CustomerPaymentResult {
    if (input.amountPaisa <= 0n) {
      throw new DomainError("INVALID_PAYMENT", "Payment amount must be greater than zero.");
    }
    const existing = this.getCustomerById(input.customerId, true);
    if (!existing) {
      throw new DomainError("CUSTOMER_NOT_FOUND", "Customer was not found.");
    }
    const ledgerId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const businessDate = this.clock.todayBusinessDate();
    const cleanMethod = input.method.trim().toLowerCase() || "cash";
    const cleanRef = input.reference?.trim() || ledgerId.slice(0, 8).toUpperCase();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO customer_ledger (
            id, tenant_id, branch_id, customer_id, entry_date, kind,
            debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'payment', 0, ?, 'customer_payment', ?, ?)`,
        )
        .run(
          ledgerId,
          this.tenantId,
          this.branchId,
          input.customerId,
          businessDate,
          input.amountPaisa,
          `${cleanMethod}:${cleanRef}`,
          now,
        );

      if (this.audit) {
        this.audit.record({
          actorId: input.actorId,
          action: "CUSTOMER_PAYMENT_RECORDED",
          entity: "customer",
          entityId: input.customerId,
          after: {
            ledgerId,
            amountPaisa: input.amountPaisa,
            method: cleanMethod,
            reference: cleanRef,
          },
        });
      }

      this.conn.raw
        .prepare(
          `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
           VALUES (?, ?, 'customer_payment', ?, ?, ?, NULL)`,
        )
        .run(
          generateUuidV7(this.clock),
          this.tenantId,
          ledgerId,
          JSON.stringify({
            ledgerId,
            customerId: input.customerId,
            amountPaisa: input.amountPaisa.toString(10),
            method: cleanMethod,
            reference: cleanRef,
          }),
          now,
        );
    });

    const after = this.getCustomerById(input.customerId, true);
    const newBalancePaisa = after ? after.balancePaisa : existing.balancePaisa - input.amountPaisa;

    const paymentReceiptLines: string[] = [
      "KHATA PAYMENT RECEIPT",
      `Date: ${businessDate}`,
      `Customer: ${existing.name}`,
      ...(existing.phone ? [`Phone: ${existing.phone}`] : []),
      `Method: ${cleanMethod.toUpperCase()} (${cleanRef})`,
      `Previous Balance: ${formatPkr(Money.fromPaisa(existing.balancePaisa))}`,
      `Amount Paid: ${formatPkr(Money.fromPaisa(input.amountPaisa))}`,
      `New Balance: ${formatPkr(Money.fromPaisa(newBalancePaisa))}`,
      "Thank you.",
    ];

    return {
      ledgerId,
      customerId: input.customerId,
      customerName: existing.name,
      amountPaisa: input.amountPaisa,
      previousBalancePaisa: existing.balancePaisa,
      newBalancePaisa,
      method: cleanMethod,
      reference: cleanRef,
      paymentReceiptLines,
    };
  }

  public getCustomerStatement(customerId: string): {
    readonly customer: CustomerSummary;
    readonly entries: readonly CustomerLedgerEntry[];
    readonly statementText: string;
    readonly pdfBase64: string;
  } {
    const customer = this.getCustomerById(customerId, true);
    if (!customer) {
      throw new DomainError("CUSTOMER_NOT_FOUND", "Customer was not found.");
    }

    const rows = this.conn.raw
      .prepare(
        `SELECT id, entry_date, kind, debit_paisa, credit_paisa, source_doc_type, source_doc_id, created_at
         FROM customer_ledger
         WHERE tenant_id = ? AND customer_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(this.tenantId, customerId) as {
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
    const entries: CustomerLedgerEntry[] = rows.map((r) => {
      const debit = toBigIntValue(r.debit_paisa);
      const credit = toBigIntValue(r.credit_paisa);
      running += debit - credit;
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
      `Customer Khata Statement: ${customer.name}`,
      ...(customer.phone ? [`Phone: ${customer.phone}`] : []),
      `Balance Due: ${formatPkr(Money.fromPaisa(running))}`,
      `Credit Limit: ${formatPkr(Money.fromPaisa(customer.creditLimitPaisa))}`,
      ...entries.map(
        (e) =>
          `${e.entryDate} | ${e.kind} | Dr ${formatPkr(Money.fromPaisa(e.debitPaisa))} | Cr ${formatPkr(Money.fromPaisa(e.creditPaisa))} | Bal ${formatPkr(Money.fromPaisa(e.runningBalancePaisa))}`,
      ),
    ];

    const pdf = exportTabularPdf(
      `Customer Khata Statement - ${customer.name}`,
      `Phone: ${customer.phone ?? "-"} | Limit: ${formatPkr(Money.fromPaisa(customer.creditLimitPaisa))} | Balance Due: ${formatPkr(Money.fromPaisa(running))}`,
      [
        { key: "date", label: "Date" },
        { key: "kind", label: "Type" },
        { key: "debit", label: "Debit (Credit Sale)", numeric: true },
        { key: "credit", label: "Credit (Payment)", numeric: true },
        { key: "balance", label: "Balance", numeric: true },
      ],
      entries.map((e) => ({
        date: e.entryDate,
        kind: e.kind,
        debit: formatPkr(Money.fromPaisa(e.debitPaisa)),
        credit: formatPkr(Money.fromPaisa(e.creditPaisa)),
        balance: formatPkr(Money.fromPaisa(e.runningBalancePaisa)),
      })),
      {
        date: "CLOSING",
        kind: "",
        debit: "",
        credit: "",
        balance: formatPkr(Money.fromPaisa(running)),
      },
    );

    return {
      customer,
      entries,
      statementText: lines.join("\n"),
      pdfBase64: pdf.toString("base64"),
    };
  }
}
