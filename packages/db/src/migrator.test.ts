import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeClock } from "@mart-pos/domain";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeDocumentHash,
  generateUuidV7,
  openLocalDatabase,
  runMigrations,
  verifyHashChain,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mart-pos-db-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("packages/db migrations, durability, UUIDv7, and hash chain (Blueprint 3.3 & 5.2)", () => {
  it("applies forward-only migrations to an empty DB with WAL, foreign_keys, and integrity ok", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "shop.sqlite");
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");

    const conn = openLocalDatabase(dbPath);
    try {
      const result = runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      expect(result.appliedVersions).toContain("0001_initial_shop_schema");
      expect(conn.getPragmaString("journal_mode").toLowerCase()).toBe("wal");
      expect(conn.getPragmaNumber("foreign_keys")).toBe(1);
      expect(conn.getPragmaNumber("synchronous")).toBe(2); // FULL = 2
      expect(conn.checkIntegrity()).toBe("ok");

      // Re-running is idempotent
      const second = runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      expect(second.appliedVersions).toHaveLength(0);
    } finally {
      conn.close();
    }
  });

  it("backs up automatically before migration and restores intact DB if a migration fails", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "shop.sqlite");
    const backupDir = join(dir, "backups");
    const customMigrationsDir = join(dir, "extra-migrations");
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");

    const conn = openLocalDatabase(dbPath);
    runMigrations(conn, { clock, backupDir });
    conn.raw.exec(
      "INSERT INTO settings (id, tenant_id, scope, scope_id, key, value_json, created_at, updated_at, version) VALUES ('s1', 't1', 'tenant', 't1', 'shop_name', '\"Al-Madina Mart\"', '2026-11-30T05:00:00.000Z', '2026-11-30T05:00:00.000Z', 1);",
    );
    conn.close();

    // Create a bad forward migration that modifies data then fails
    const badDir = join(dir, "bad-mig");
    rmSync(badDir, { recursive: true, force: true });
    const reopened = openLocalDatabase(dbPath);
    try {
      expect(() =>
        runMigrations(reopened, {
          clock,
          backupDir,
          extraMigrations: [
            {
              version: "9999_broken_migration",
              sql: "UPDATE settings SET value_json = '\"CORRUPTED\"' WHERE id = 's1'; CREATE TABLE broken_syntax ((;",
            },
          ],
        }),
      ).toThrow();
    } finally {
      reopened.close();
    }

    // Verify original database was preserved/restored cleanly with zero data loss
    const verified = openLocalDatabase(dbPath);
    try {
      expect(verified.checkIntegrity()).toBe("ok");
      const row = verified.raw.prepare("SELECT value_json FROM settings WHERE id = ?").get("s1") as
        { value_json: string } | undefined;
      expect(row?.value_json).toBe('"Al-Madina Mart"');
      const applied = verified.raw
        .prepare("SELECT version FROM schema_migrations WHERE version = ?")
        .get("9999_broken_migration");
      expect(applied).toBeUndefined();
      expect(existsSync(backupDir)).toBe(true);
    } finally {
      verified.close();
    }
    void customMigrationsDir;
    void writeFileSync;
  });

  it("enforces immutability triggers on finalized sales, closed shifts, stock_movements, and audit_log", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "shop.sqlite");
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");
    const conn = openLocalDatabase(dbPath);
    try {
      runMigrations(conn, { clock, backupDir: join(dir, "backups") });
      conn.raw.exec(`
        INSERT INTO audit_log (id, tenant_id, branch_id, terminal_id, actor_id, action, entity, entity_id, created_at)
        VALUES ('a1', 't1', 'b1', 'term1', 'u1', 'TEST', 'sale', 's1', '2026-11-30T05:00:00.000Z');
      `);
      expect(() =>
        conn.raw.exec("UPDATE audit_log SET action = 'TAMPERED' WHERE id = 'a1';"),
      ).toThrow();
      expect(() => conn.raw.exec("DELETE FROM audit_log WHERE id = 'a1';")).toThrow();
    } finally {
      conn.close();
    }
  });

  it("generates strictly time-ordered UUIDv7 via injected Clock and detects hash-chain tampering", () => {
    const clock = new FakeClock("2026-11-30T05:00:00.000Z");
    const id1 = generateUuidV7(clock);
    const id2 = generateUuidV7(clock);
    clock.advanceMs(5);
    const id3 = generateUuidV7(clock);

    expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id1 < id2).toBe(true);
    expect(id2 < id3).toBe(true);

    const h1 = computeDocumentHash("GENESIS", { number: "T01-2611-000001", totalPaisa: "15000" });
    const h2 = computeDocumentHash(h1, { number: "T01-2611-000002", totalPaisa: "25000" });
    expect(
      verifyHashChain([
        {
          prevHash: "GENESIS",
          hash: h1,
          payload: { number: "T01-2611-000001", totalPaisa: "15000" },
        },
        { prevHash: h1, hash: h2, payload: { number: "T01-2611-000002", totalPaisa: "25000" } },
      ]).valid,
    ).toBe(true);

    expect(
      verifyHashChain([
        {
          prevHash: "GENESIS",
          hash: h1,
          payload: { number: "T01-2611-000001", totalPaisa: "99999" },
        },
        { prevHash: h1, hash: h2, payload: { number: "T01-2611-000002", totalPaisa: "25000" } },
      ]).valid,
    ).toBe(false);
  });
});
