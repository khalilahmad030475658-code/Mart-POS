/**
 * Module invariants (Blueprint 5.2 & M11):
 * - PINs and passwords are stored slow-hashed (scrypt, random salt, timingSafeEqual).
 * - Role permissions are explicit rows in role_permissions, never hardcoded role checks.
 * - Repeated wrong PIN attempts lock the account for LOCKOUT_MINUTES via injected Clock.
 * - Manager approvals record both requester and approver with reason in append-only audit_log.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { generateUuidV7, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import { PinLoginInputSchema } from "@mart-pos/schemas";
import type { AuditService } from "./audit-service.js";
import { ALL_PERMISSION_KEYS, BUILTIN_ROLE_PERMISSIONS } from "./permissions.js";

const MAX_FAILED_PIN_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const SCRYPT_KEYLEN = 32;

export interface SecretHasher {
  hash(plain: string): string;
  verify(plain: string, stored: string): boolean;
}

export class ScryptHasher implements SecretHasher {
  public hash(plain: string): string {
    const salt = randomBytes(16).toString("hex");
    const derived = scryptSync(plain, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 }).toString(
      "hex",
    );
    return `scrypt$${salt}$${derived}`;
  }

  public verify(plain: string, stored: string): boolean {
    const parts = stored.split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") return false;
    const salt = parts[1];
    const expectedHex = parts[2];
    if (!salt || !expectedHex) return false;
    const actual = scryptSync(plain, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  }
}

export interface RoleRecord {
  readonly id: string;
  readonly name: string;
  readonly permissions: readonly string[];
}

export interface UserRecord {
  readonly id: string;
  readonly name: string;
  readonly login: string;
  readonly roleId: string;
}

export interface PinSession {
  readonly userId: string;
  readonly name: string;
  readonly login: string;
  readonly roleId: string;
  readonly permissions: readonly string[];
}

export interface CreateUserInput {
  readonly name: string;
  readonly login: string;
  readonly pin: string;
  readonly roleId: string;
  readonly password?: string;
}

export interface ManagerApprovalRequest {
  readonly requesterUserId: string;
  readonly approverLogin: string;
  readonly approverPin: string;
  readonly requiredPermission: string;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string;
  readonly reason: string;
}

export class AuthService {
  private readonly hasher: SecretHasher;

  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly tenantId: string,
    private readonly branchId: string,
    hasher: SecretHasher = new ScryptHasher(),
  ) {
    this.hasher = hasher;
  }

  public createRole(name: string, permissions: readonly string[]): RoleRecord {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new DomainError("INVALID_ROLE_NAME", "Role name must not be empty.");
    }
    const roleId = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `INSERT INTO roles (id, tenant_id, name, active, created_at, updated_at, version)
           VALUES (?, ?, ?, 1, ?, ?, 1)`,
        )
        .run(roleId, this.tenantId, trimmed, now, now);

      const permStmt = this.conn.raw.prepare(
        `INSERT INTO role_permissions (id, tenant_id, role_id, permission, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const perm of new Set(permissions)) {
        permStmt.run(generateUuidV7(this.clock), this.tenantId, roleId, perm, now);
      }
    });

    return { id: roleId, name: trimmed, permissions: [...new Set(permissions)] };
  }

  public createUser(input: CreateUserInput): UserRecord {
    PinLoginInputSchema.parse({ login: input.login, pin: input.pin });
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const pinHash = this.hasher.hash(input.pin);
    const passwordHash = input.password ? this.hasher.hash(input.password) : null;

    this.conn.raw
      .prepare(
        `INSERT INTO users (
          id, tenant_id, branch_id, name, login, pin_hash, password_hash,
          role_id, failed_pin_attempts, locked_until, active, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, ?, 1)`,
      )
      .run(
        id,
        this.tenantId,
        this.branchId,
        input.name.trim(),
        input.login.trim().toLowerCase(),
        pinHash,
        passwordHash,
        input.roleId,
        now,
        now,
      );

    return {
      id,
      name: input.name.trim(),
      login: input.login.trim().toLowerCase(),
      roleId: input.roleId,
    };
  }

  public getUserPermissions(userId: string): string[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT rp.permission
         FROM users u
         JOIN role_permissions rp
           ON rp.tenant_id = u.tenant_id AND rp.role_id = u.role_id
         WHERE u.tenant_id = ? AND u.id = ? AND u.active = 1`,
      )
      .all(this.tenantId, userId) as { permission: string }[];
    return rows.map((r) => r.permission);
  }

  public hasPermission(userId: string, permission: string): boolean {
    const row = this.conn.raw
      .prepare(
        `SELECT 1 AS ok
         FROM users u
         JOIN role_permissions rp
           ON rp.tenant_id = u.tenant_id AND rp.role_id = u.role_id
         WHERE u.tenant_id = ? AND u.id = ? AND u.active = 1 AND rp.permission = ?
         LIMIT 1`,
      )
      .get(this.tenantId, userId, permission) as { ok: number } | undefined;
    return row?.ok === 1;
  }

  public loginWithPin(login: string, pin: string): PinSession {
    const parsed = PinLoginInputSchema.parse({ login, pin });
    const normalizedLogin = parsed.login.toLowerCase();

    const user = this.conn.raw
      .prepare(
        `SELECT id, name, login, pin_hash, role_id, failed_pin_attempts, locked_until, active
         FROM users
         WHERE tenant_id = ? AND login = ?`,
      )
      .get(this.tenantId, normalizedLogin) as
      | {
          id: string;
          name: string;
          login: string;
          pin_hash: string;
          role_id: string;
          failed_pin_attempts: number;
          locked_until: string | null;
          active: number;
        }
      | undefined;

    if (!user || user.active !== 1) {
      throw new DomainError("INVALID_CREDENTIALS", "Invalid login or PIN. Try again.");
    }

    const nowMs = this.clock.nowEpochMs();
    if (user.locked_until !== null) {
      const lockedUntilMs = parseInt(user.locked_until, 10);
      if (Number.isFinite(lockedUntilMs) && nowMs < lockedUntilMs) {
        throw new DomainError(
          "ACCOUNT_LOCKED",
          "Account is temporarily locked after repeated wrong PIN attempts. Wait or ask a manager.",
        );
      }
    }

    if (!this.hasher.verify(parsed.pin, user.pin_hash)) {
      const nextAttempts = user.failed_pin_attempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_PIN_ATTEMPTS ? String(nowMs + LOCKOUT_MS) : null;
      this.conn.raw
        .prepare(
          `UPDATE users
           SET failed_pin_attempts = ?, locked_until = ?, updated_at = ?
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(nextAttempts, lockedUntil, this.clock.nowUtcIso(), this.tenantId, user.id);

      throw new DomainError("INVALID_CREDENTIALS", "Invalid login or PIN. Try again.");
    }

    this.conn.raw
      .prepare(
        `UPDATE users
         SET failed_pin_attempts = 0, locked_until = NULL, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(this.clock.nowUtcIso(), this.tenantId, user.id);

    return {
      userId: user.id,
      name: user.name,
      login: user.login,
      roleId: user.role_id,
      permissions: this.getUserPermissions(user.id),
    };
  }

  public verifyManagerApproval(request: ManagerApprovalRequest): {
    readonly approverId: string;
    readonly auditId: string;
  } {
    if (!request.reason.trim()) {
      throw new DomainError(
        "MISSING_APPROVAL_REASON",
        "A reason code is required for manager approval.",
      );
    }
    const session = this.loginWithPin(request.approverLogin, request.approverPin);
    if (!session.permissions.includes(request.requiredPermission)) {
      throw new DomainError(
        "APPROVER_LACKS_PERMISSION",
        "The approver does not have permission for this action.",
      );
    }

    const auditId = this.audit.record({
      actorId: request.requesterUserId,
      approverId: session.userId,
      action: request.action,
      entity: request.entity,
      entityId: request.entityId,
      reason: request.reason.trim(),
    });

    return { approverId: session.userId, auditId };
  }

  public requirePermission(
    actorId: string,
    permission: string,
    entity: string,
    entityId: string,
  ): void {
    if (this.hasPermission(actorId, permission)) {
      return;
    }
    this.audit.record({
      actorId,
      action: "PERMISSION_DENIED",
      entity,
      entityId,
      after: { requiredPermission: permission },
      reason: `Blocked unauthorized attempt for ${permission}`,
    });
    throw new DomainError(
      "PERMISSION_DENIED",
      `You do not have permission (${permission}) for this action.`,
    );
  }

  public loginWithPassword(login: string, password: string): PinSession {
    const normalizedLogin = login.trim().toLowerCase();
    if (!normalizedLogin || !password) {
      throw new DomainError("INVALID_CREDENTIALS", "Invalid login or password. Try again.");
    }

    const user = this.conn.raw
      .prepare(
        `SELECT id, name, login, password_hash, role_id, failed_pin_attempts, locked_until, active
         FROM users
         WHERE tenant_id = ? AND login = ?`,
      )
      .get(this.tenantId, normalizedLogin) as
      | {
          id: string;
          name: string;
          login: string;
          password_hash: string | null;
          role_id: string;
          failed_pin_attempts: number;
          locked_until: string | null;
          active: number;
        }
      | undefined;

    if (!user || user.active !== 1 || !user.password_hash) {
      throw new DomainError("INVALID_CREDENTIALS", "Invalid login or password. Try again.");
    }

    const nowMs = this.clock.nowEpochMs();
    if (user.locked_until !== null) {
      const lockedUntilMs = parseInt(user.locked_until, 10);
      if (Number.isFinite(lockedUntilMs) && nowMs < lockedUntilMs) {
        throw new DomainError(
          "ACCOUNT_LOCKED",
          "Account is temporarily locked after repeated wrong login attempts.",
        );
      }
    }

    if (!this.hasher.verify(password, user.password_hash)) {
      const nextAttempts = user.failed_pin_attempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_PIN_ATTEMPTS ? String(nowMs + LOCKOUT_MS) : null;
      this.conn.raw
        .prepare(
          `UPDATE users
           SET failed_pin_attempts = ?, locked_until = ?, updated_at = ?
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(nextAttempts, lockedUntil, this.clock.nowUtcIso(), this.tenantId, user.id);
      throw new DomainError("INVALID_CREDENTIALS", "Invalid login or password. Try again.");
    }

    this.conn.raw
      .prepare(
        `UPDATE users
         SET failed_pin_attempts = 0, locked_until = NULL, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(this.clock.nowUtcIso(), this.tenantId, user.id);

    this.audit.record({
      actorId: user.id,
      action: "USER_PASSWORD_LOGIN",
      entity: "user",
      entityId: user.id,
    });

    return {
      userId: user.id,
      name: user.name,
      login: user.login,
      roleId: user.role_id,
      permissions: this.getUserPermissions(user.id),
    };
  }

  public ensureBuiltinRoles(): Readonly<Record<string, RoleRecord>> {
    const existing = new Map(this.listRoles().map((r) => [r.name, r]));
    const result: Record<string, RoleRecord> = {};
    for (const [roleName, perms] of Object.entries(BUILTIN_ROLE_PERMISSIONS)) {
      const found = existing.get(roleName);
      if (found) {
        result[roleName] = found;
      } else {
        result[roleName] = this.createRole(roleName, perms);
      }
    }
    return result;
  }

  public listRoles(): RoleRecord[] {
    const roleRows = this.conn.raw
      .prepare(
        `SELECT id, name
         FROM roles
         WHERE tenant_id = ? AND active = 1
         ORDER BY name ASC`,
      )
      .all(this.tenantId) as { id: string; name: string }[];

    const permStmt = this.conn.raw.prepare(
      `SELECT permission
       FROM role_permissions
       WHERE tenant_id = ? AND role_id = ?
       ORDER BY permission ASC`,
    );

    return roleRows.map((r) => ({
      id: r.id,
      name: r.name,
      permissions: (permStmt.all(this.tenantId, r.id) as { permission: string }[]).map(
        (p) => p.permission,
      ),
    }));
  }

  public updateRolePermissions(
    roleId: string,
    permissions: readonly string[],
    actorId: string,
  ): RoleRecord {
    const role = this.conn.raw
      .prepare("SELECT id, name FROM roles WHERE tenant_id = ? AND id = ?")
      .get(this.tenantId, roleId) as { id: string; name: string } | undefined;
    if (!role) {
      throw new DomainError("ROLE_NOT_FOUND", "Role was not found.");
    }

    const validSet = new Set(ALL_PERMISSION_KEYS);
    const cleaned = [...new Set(permissions.filter((p) => validSet.has(p)))].sort();
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      const before = (
        this.conn.raw
          .prepare("SELECT permission FROM role_permissions WHERE tenant_id = ? AND role_id = ?")
          .all(this.tenantId, roleId) as { permission: string }[]
      ).map((p) => p.permission);

      this.conn.raw
        .prepare("DELETE FROM role_permissions WHERE tenant_id = ? AND role_id = ?")
        .run(this.tenantId, roleId);

      const ins = this.conn.raw.prepare(
        `INSERT INTO role_permissions (id, tenant_id, role_id, permission, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const p of cleaned) {
        ins.run(generateUuidV7(this.clock), this.tenantId, roleId, p, now);
      }

      this.conn.raw
        .prepare(
          "UPDATE roles SET updated_at = ?, version = version + 1 WHERE tenant_id = ? AND id = ?",
        )
        .run(now, this.tenantId, roleId);

      this.audit.record({
        actorId,
        action: "ROLE_PERMISSIONS_UPDATED",
        entity: "role",
        entityId: roleId,
        before: { permissions: before },
        after: { permissions: cleaned },
      });
    });

    return { id: role.id, name: role.name, permissions: cleaned };
  }

  public listUsers(): readonly {
    readonly id: string;
    readonly name: string;
    readonly login: string;
    readonly roleId: string;
    readonly roleName: string;
    readonly active: boolean;
    readonly hasPassword: boolean;
  }[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT u.id, u.name, u.login, u.role_id, r.name AS role_name, u.active,
                CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password
         FROM users u
         JOIN roles r ON r.tenant_id = u.tenant_id AND r.id = u.role_id
         WHERE u.tenant_id = ?
         ORDER BY u.active DESC, u.name ASC`,
      )
      .all(this.tenantId) as {
      id: string;
      name: string;
      login: string;
      role_id: string;
      role_name: string;
      active: number;
      has_password: number;
    }[];

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      login: r.login,
      roleId: r.role_id,
      roleName: r.role_name,
      active: r.active === 1,
      hasPassword: r.has_password === 1,
    }));
  }

  public getUserSessionById(userId: string): PinSession | undefined {
    const user = this.conn.raw
      .prepare(
        `SELECT id, name, login, role_id
         FROM users
         WHERE tenant_id = ? AND id = ? AND active = 1`,
      )
      .get(this.tenantId, userId) as
      { id: string; name: string; login: string; role_id: string } | undefined;
    if (!user) return undefined;
    return {
      userId: user.id,
      name: user.name,
      login: user.login,
      roleId: user.role_id,
      permissions: this.getUserPermissions(user.id),
    };
  }

  public updateUser(
    userId: string,
    patch: {
      readonly name?: string;
      readonly roleId?: string;
      readonly active?: boolean;
      readonly pin?: string;
      readonly password?: string;
    },
    actorId: string,
  ): void {
    const existing = this.conn.raw
      .prepare("SELECT id, name, role_id, active FROM users WHERE tenant_id = ? AND id = ?")
      .get(this.tenantId, userId) as
      { id: string; name: string; role_id: string; active: number } | undefined;
    if (!existing) {
      throw new DomainError("USER_NOT_FOUND", "User account was not found.");
    }

    const nextName = patch.name?.trim() || existing.name;
    const nextRoleId = patch.roleId || existing.role_id;
    const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active;
    const now = this.clock.nowUtcIso();

    this.conn.runInTransaction(() => {
      this.conn.raw
        .prepare(
          `UPDATE users
           SET name = ?, role_id = ?, active = ?, updated_at = ?, version = version + 1
           WHERE tenant_id = ? AND id = ?`,
        )
        .run(nextName, nextRoleId, nextActive, now, this.tenantId, userId);

      if (patch.pin) {
        PinLoginInputSchema.parse({ login: "pin-check", pin: patch.pin });
        this.conn.raw
          .prepare(
            "UPDATE users SET pin_hash = ?, failed_pin_attempts = 0, locked_until = NULL WHERE tenant_id = ? AND id = ?",
          )
          .run(this.hasher.hash(patch.pin), this.tenantId, userId);
      }

      if (patch.password) {
        this.conn.raw
          .prepare("UPDATE users SET password_hash = ? WHERE tenant_id = ? AND id = ?")
          .run(this.hasher.hash(patch.password), this.tenantId, userId);
      }

      this.audit.record({
        actorId,
        action: patch.active === false ? "USER_DEACTIVATED" : "USER_UPDATED",
        entity: "user",
        entityId: userId,
        before: { name: existing.name, roleId: existing.role_id, active: existing.active === 1 },
        after: { name: nextName, roleId: nextRoleId, active: nextActive === 1 },
      });
    });
  }
}
