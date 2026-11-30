import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocalDatabase, runMigrations } from "@mart-pos/db";
import { FakeClock } from "@mart-pos/testing";
import { afterEach, describe, expect, it } from "vitest";
import { AuditService, AuthService, ShiftService } from "./index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-auth-shift-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("AuthService, ShiftService & AuditService (Blueprint M3 & M11)", () => {
  it("authenticates users with slow-hashed PIN, enforces lockout on repeated failures, and logs manager approval", () => {
    const dir = makeTempDir();
    const clock = new FakeClock("2026-11-30T04:00:00.000Z"); // 09:00 PKT
    const conn = openLocalDatabase(join(dir, "shop.sqlite"));
    try {
      runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      const audit = new AuditService(conn, clock, "tenant-1", "branch-1", "T01");
      const auth = new AuthService(conn, clock, audit, "tenant-1", "branch-1");

      const cashierRole = auth.createRole("Cashier", ["sell", "hold", "open_shift", "close_shift"]);
      const managerRole = auth.createRole("Manager", [
        "sell",
        "discount_bill",
        "void_line",
        "approve_variance",
      ]);

      const cashier = auth.createUser({
        name: "Ali",
        login: "ali",
        pin: "1234",
        roleId: cashierRole.id,
      });
      const manager = auth.createUser({
        name: "Usman",
        login: "usman",
        pin: "9876",
        roleId: managerRole.id,
      });

      // PIN must be stored slow-hashed (never plaintext)
      const storedRow = conn.raw
        .prepare("SELECT pin_hash FROM users WHERE id = ?")
        .get(cashier.id) as { pin_hash: string };
      expect(storedRow.pin_hash).not.toContain("1234");
      expect(storedRow.pin_hash.startsWith("scrypt$")).toBe(true);

      // Valid PIN login
      const session = auth.loginWithPin("ali", "1234");
      expect(session.userId).toBe(cashier.id);
      expect(auth.hasPermission(cashier.id, "sell")).toBe(true);
      expect(auth.hasPermission(cashier.id, "void_line")).toBe(false);

      // 5 consecutive wrong PINs trigger lockout
      for (let i = 0; i < 5; i += 1) {
        expect(() => auth.loginWithPin("ali", "0000")).toThrow();
      }
      expect(() => auth.loginWithPin("ali", "1234")).toThrow(/locked/i);

      // Unlocks after lockout window elapses
      clock.advanceMinutes(16);
      expect(auth.loginWithPin("ali", "1234").userId).toBe(cashier.id);

      // Manager PIN approval logs requester, approver, and reason to audit_log
      const approval = auth.verifyManagerApproval({
        requesterUserId: cashier.id,
        approverLogin: "usman",
        approverPin: "9876",
        requiredPermission: "void_line",
        action: "VOID_DRAFT_LINE",
        entity: "sale_draft",
        entityId: "draft-1",
        reason: "Customer changed mind",
      });
      expect(approval.approverId).toBe(manager.id);

      const logs = audit.listRecent(10);
      expect(logs.some((l) => l.action === "VOID_DRAFT_LINE" && l.approverId === manager.id)).toBe(
        true,
      );
    } finally {
      conn.close();
    }
  });

  it("enforces one open shift per terminal, blocks close with open draft, and locks closed shift", () => {
    const dir = makeTempDir();
    const clock = new FakeClock("2026-11-30T04:00:00.000Z");
    const conn = openLocalDatabase(join(dir, "shop.sqlite"));
    try {
      runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      const audit = new AuditService(conn, clock, "tenant-1", "branch-1", "T01");
      const auth = new AuthService(conn, clock, audit, "tenant-1", "branch-1");
      const shifts = new ShiftService(conn, clock, audit, "tenant-1", "branch-1", "T01");

      const role = auth.createRole("Cashier", ["open_shift", "close_shift", "cash_in_out"]);
      const cashier = auth.createUser({ name: "Ali", login: "ali", pin: "1234", roleId: role.id });

      const shift = shifts.openShift({ cashierId: cashier.id, openingFloatPaisa: 500_000n });
      expect(shift.status).toBe("OPEN");

      // Second open shift on same terminal must fail
      expect(() =>
        shifts.openShift({ cashierId: cashier.id, openingFloatPaisa: 100_000n }),
      ).toThrow();

      shifts.recordCashMovement({
        shiftId: shift.id,
        kind: "in",
        amountPaisa: 50_000n,
        reason: "Extra change",
        approvedBy: cashier.id,
      });
      shifts.recordCashMovement({
        shiftId: shift.id,
        kind: "drop",
        amountPaisa: 100_000n,
        reason: "Safe drop",
        approvedBy: cashier.id,
      });

      // Insert an open DRAFT sale -> closing shift must be blocked (Blueprint 5.4 & M3)
      conn.raw
        .prepare(
          `INSERT INTO sales (
            id, draft_id, number, tenant_id, branch_id, terminal_code, shift_id, cashier_id,
            subtotal_paisa, discount_paisa, tax_paisa, rounding_paisa, total_paisa,
            status, fiscal_state, device_time, business_date, prev_hash, hash, created_at
          ) VALUES (
            'draft-sale-1', 'draft-1', NULL, 'tenant-1', 'branch-1', 'T01', ?, ?,
            0, 0, 0, 0, 0,
            'DRAFT', 'NONE', '2026-11-30T04:05:00.000Z', '2026-11-30', NULL, NULL, '2026-11-30T04:05:00.000Z'
          )`,
        )
        .run(shift.id, cashier.id);
      expect(() =>
        shifts.closeShift({
          shiftId: shift.id,
          countedCashPaisa: 450_000n,
          approvedBy: cashier.id,
        }),
      ).toThrow(/draft/i);

      // Hold the draft so shift can close
      conn.raw.prepare("UPDATE sales SET status = 'HELD' WHERE id = ?").run("draft-sale-1");

      const closed = shifts.closeShift({
        shiftId: shift.id,
        countedCashPaisa: 445_000n, // expected = 500,000 + 50,000 - 100,000 = 450,000 -> variance -5,000
        approvedBy: cashier.id,
      });
      expect(closed.status).toBe("CLOSED");
      expect(closed.expectedCashPaisa).toBe(450_000n);
      expect(closed.variancePaisa).toBe(-5_000n);

      // Closed shift is immutable
      expect(() =>
        conn.raw
          .prepare("UPDATE shifts SET counted_cash_paisa = 999999 WHERE id = ?")
          .run(shift.id),
      ).toThrow();
    } finally {
      conn.close();
    }
  });
});
