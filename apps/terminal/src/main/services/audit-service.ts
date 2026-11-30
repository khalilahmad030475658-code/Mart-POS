/**
 * Module invariants (Blueprint 0.3 Principle 5 & M11):
 * - Append-only audit log capturing actor, optional manager approver, terminal, entity,
 *   before/after state, reason, and UTC timestamp from the injected Clock.
 * - Never logs secrets, PINs, or credentials.
 */
import { generateUuidV7, type LocalDatabaseConnection } from "@mart-pos/db";
import type { Clock } from "@mart-pos/domain";

export interface AuditEntryInput {
  readonly actorId: string;
  readonly approverId?: string | null;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly reason?: string | null;
}

export interface AuditLogRecord {
  readonly id: string;
  readonly actorId: string;
  readonly approverId: string | null;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string;
  readonly reason: string | null;
  readonly createdAt: string;
}

function safeJson(value: unknown): string | null {
  if (value === undefined) return null;
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString(10) : v));
}

export class AuditService {
  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly tenantId: string,
    private readonly branchId: string,
    private readonly terminalId: string,
  ) {}

  public record(input: AuditEntryInput): string {
    const id = generateUuidV7(this.clock);
    const createdAt = this.clock.nowUtcIso();
    this.conn.raw
      .prepare(
        `INSERT INTO audit_log (
          id, tenant_id, branch_id, terminal_id, actor_id, approver_id,
          action, entity, entity_id, before_json, after_json, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        this.tenantId,
        this.branchId,
        this.terminalId,
        input.actorId,
        input.approverId ?? null,
        input.action,
        input.entity,
        input.entityId,
        safeJson(input.before),
        safeJson(input.after),
        input.reason ?? null,
        createdAt,
      );
    return id;
  }

  public listRecent(limit = 50): AuditLogRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, actor_id, approver_id, action, entity, entity_id, reason, created_at
         FROM audit_log
         WHERE tenant_id = ?
         ORDER BY rowid DESC
         LIMIT ?`,
      )
      .all(this.tenantId, limit) as {
      id: string;
      actor_id: string;
      approver_id: string | null;
      action: string;
      entity: string;
      entity_id: string;
      reason: string | null;
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      approverId: r.approver_id,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }
}
