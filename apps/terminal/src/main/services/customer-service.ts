/**
 * Module invariants (Blueprint 5.2 & M8):
 * - Customer phone is unique per tenant when present.
 * - Customer balance is always derived from SUM(debit_paisa - credit_paisa) in customer_ledger.
 * - Lookup by phone or name completes in 2 keystrokes for checkout F3.
 */
import { generateUuidV7, toBigIntValue, type LocalDatabaseConnection } from "@mart-pos/db";
import type { Clock } from "@mart-pos/domain";

export interface CustomerSummary {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly customerGroup: string;
  readonly creditLimitPaisa: bigint;
  readonly balancePaisa: bigint;
  readonly availableCreditPaisa: bigint;
}

export interface CreateCustomerInput {
  readonly name: string;
  readonly phone?: string | null;
  readonly address?: string | null;
  readonly customerGroup?: string;
  readonly creditLimitPaisa: bigint;
}

export class CustomerService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
  ) {}

  public createCustomer(input: CreateCustomerInput): CustomerSummary {
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const phone = input.phone?.trim() ? input.phone.trim() : null;
    const group = input.customerGroup?.trim() || "default";

    this.conn.raw
      .prepare(
        `INSERT INTO customers (
          id, tenant_id, name, phone, address, customer_group,
          credit_limit_paisa, active, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`,
      )
      .run(
        id,
        this.tenantId,
        input.name.trim(),
        phone,
        input.address?.trim() ?? null,
        group,
        input.creditLimitPaisa,
        now,
        now,
      );

    return {
      id,
      name: input.name.trim(),
      phone,
      customerGroup: group,
      creditLimitPaisa: input.creditLimitPaisa,
      balancePaisa: 0n,
      availableCreditPaisa: input.creditLimitPaisa,
    };
  }

  public getCustomerById(customerId: string): CustomerSummary | undefined {
    const row = this.conn.raw
      .prepare(
        `SELECT
           c.id, c.name, c.phone, c.customer_group, c.credit_limit_paisa,
           COALESCE((
             SELECT SUM(cl.debit_paisa - cl.credit_paisa)
             FROM customer_ledger cl
             WHERE cl.tenant_id = c.tenant_id AND cl.customer_id = c.id
           ), 0) AS balance_paisa
         FROM customers c
         WHERE c.tenant_id = ? AND c.id = ? AND c.active = 1`,
      )
      .get(this.tenantId, customerId) as
      | {
          id: string;
          name: string;
          phone: string | null;
          customer_group: string;
          credit_limit_paisa: number | bigint;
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
      customerGroup: row.customer_group,
      creditLimitPaisa,
      balancePaisa,
      availableCreditPaisa: available > 0n ? available : 0n,
    };
  }

  public searchCustomers(query: string, limit = 20): CustomerSummary[] {
    const trimmed = query.trim();
    const pattern = `%${trimmed}%`;
    const rows = this.conn.raw
      .prepare(
        `SELECT
           c.id, c.name, c.phone, c.customer_group, c.credit_limit_paisa,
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
      customer_group: string;
      credit_limit_paisa: number | bigint;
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
        customerGroup: row.customer_group,
        creditLimitPaisa,
        balancePaisa,
        availableCreditPaisa: available > 0n ? available : 0n,
      };
    });
  }
}
