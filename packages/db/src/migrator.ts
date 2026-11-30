/**
 * Module invariants (Blueprint 3.3.7 & migration-safety skill):
 * - Forward-only numbered SQL migrations run inside a transaction.
 * - Takes an automatic verified pre-migration backup on file-backed DBs before applying changes.
 * - Restores the pre-migration backup cleanly on failure so no partial state or data loss occurs.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Clock } from "@mart-pos/domain";
import { openLocalDatabase, type LocalDatabaseConnection } from "./connection.js";

export interface MigrationDefinition {
  readonly version: string;
  readonly sql: string;
}

export interface RunMigrationsOptions {
  readonly clock: Clock;
  readonly backupDir?: string;
  readonly migrationsDir?: string;
  readonly extraMigrations?: readonly MigrationDefinition[];
}

export interface RunMigrationsResult {
  readonly appliedVersions: readonly string[];
  readonly backupPath: string | null;
}

const DEFAULT_SQLITE_MIGRATIONS_DIR = resolve(import.meta.dirname, "../migrations/sqlite");

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function loadDiskMigrations(migrationsDir: string): MigrationDefinition[] {
  if (!existsSync(migrationsDir)) return [];
  const files = readdirSync(migrationsDir)
    .filter((file) => /^\d+_.+\.sql$/i.test(file))
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => ({
    version: file.replace(/\.sql$/i, ""),
    sql: readFileSync(join(migrationsDir, file), "utf8"),
  }));
}

export function runMigrations(
  conn: LocalDatabaseConnection,
  options: RunMigrationsOptions,
): RunMigrationsResult {
  conn.raw.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const diskMigrations = loadDiskMigrations(options.migrationsDir ?? DEFAULT_SQLITE_MIGRATIONS_DIR);
  const allMigrations = [...diskMigrations, ...(options.extraMigrations ?? [])].sort((a, b) =>
    a.version.localeCompare(b.version),
  );

  const appliedRows = conn.raw
    .prepare("SELECT version, checksum FROM schema_migrations ORDER BY version ASC")
    .all() as { version: string; checksum: string }[];
  const appliedMap = new Map(appliedRows.map((r) => [r.version, r.checksum]));

  // Verify previously applied migrations have not been altered
  for (const mig of allMigrations) {
    const existingChecksum = appliedMap.get(mig.version);
    if (existingChecksum !== undefined && existingChecksum !== sha256(mig.sql)) {
      throw new Error(
        `Migration checksum mismatch for already-applied version ${mig.version}. Forward-only migrations must never be modified.`,
      );
    }
  }

  const pending = allMigrations.filter((m) => !appliedMap.has(m.version));
  if (pending.length === 0) {
    return { appliedVersions: [], backupPath: null };
  }

  let backupPath: string | null = null;
  if (conn.dbPath !== ":memory:" && options.backupDir) {
    mkdirSync(options.backupDir, { recursive: true });
    const safeTs = options.clock.nowUtcIso().replaceAll(":", "-").replaceAll(".", "-");
    const targetBackupPath = join(options.backupDir, `pre-migration-${safeTs}.sqlite`);
    conn.checkpointAndCopyBackup(targetBackupPath);
    backupPath = targetBackupPath;
  }

  const appliedVersions: string[] = [];
  try {
    for (const mig of pending) {
      conn.runInTransaction(() => {
        conn.raw.exec(mig.sql);
        conn.raw
          .prepare("INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, ?, ?)")
          .run(mig.version, sha256(mig.sql), options.clock.nowUtcIso());
      });
      appliedVersions.push(mig.version);
    }
    return { appliedVersions, backupPath };
  } catch (migrationError) {
    // Automatic restore from pre-migration backup on failure (Blueprint 3.3.7)
    if (backupPath && conn.dbPath !== ":memory:" && existsSync(backupPath)) {
      try {
        conn.close();
      } catch {
        // Ignore close failure before restoring backup
      }
      rmSync(`${conn.dbPath}-wal`, { force: true });
      rmSync(`${conn.dbPath}-shm`, { force: true });
      copyFileSync(backupPath, conn.dbPath);

      const restoredCheck = openLocalDatabase(conn.dbPath);
      const integrity = restoredCheck.checkIntegrity();
      restoredCheck.close();
      if (integrity !== "ok") {
        throw new Error(
          `Migration failed and restored backup integrity check returned ${integrity}.`,
          { cause: migrationError },
        );
      }
    }
    throw migrationError;
  }
}
