/**
 * Encrypted Backup, Sample Restore Drill, Restore Wizard & Full Shop Data Export
 * (Blueprint M15, 3.6, 8.2 Scenario 20 & AGENTS.md Rule 14).
 *
 * Invariants:
 * - Backups take a consistent online snapshot via SQLite VACUUM INTO (or WAL-checkpointed copy),
 *   verify PRAGMA integrity_check === 'ok', gzip compress, and AES-256-GCM encrypt with a
 *   per-tenant key derived via scrypt.
 * - Restore ALWAYS verifies decrypted integrity in a temporary staging file AND writes a
 *   timestamped safety copy of the current DB BEFORE touching the live database file.
 * - Full Shop Data Export (ZIP of CSVs + summary PDFs) works in EVERY license state including
 *   LOCKED (AGENTS.md Rule 14).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { generateUuidV7, openLocalDatabase, type LocalDatabaseConnection } from "@mart-pos/db";
import { DomainError, type Clock } from "@mart-pos/domain";
import { exportTabularCsv } from "../exports/tabular-export.js";
import { createZipBuffer, type ZipEntryInput } from "../exports/zip.js";
import type { AuditService } from "./audit-service.js";
import type { ReportsService } from "./reports-service.js";

const BACKUP_MAGIC = Buffer.from("MPBK", "ascii");
const BACKUP_FORMAT_VERSION = 1;
const DAILY_RETENTION_LIMIT = 14;
const WEEKLY_RETENTION_LIMIT = 8;

export interface BackupRunRecord {
  readonly id: string;
  readonly triggerKind: "manual" | "shift_close" | "scheduled";
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly encrypted: boolean;
  readonly integrityStatus: string;
  readonly restoreDrillOk: boolean;
  readonly retentionTier: "daily" | "weekly";
  readonly createdAt: string;
}

export interface RestoreDrillResult {
  readonly backupId: string;
  readonly integrityStatus: string;
  readonly salesCount: number;
  readonly itemsCount: number;
  readonly usersCount: number;
  readonly ok: boolean;
}

export interface RestoreResult {
  readonly restoredFromPath: string;
  readonly safetyCopyPath: string;
  readonly targetDbPath: string;
  readonly integrityStatus: string;
}

export interface FullShopExportResult {
  readonly filename: string;
  readonly fileCount: number;
  readonly sizeBytes: number;
  readonly zipBuffer: Buffer;
  readonly zipBase64: string;
  readonly licenseState: string;
}

function deriveTenantBackupKey(tenantId: string, localKeyMaterial: string): Buffer {
  return scryptSync(localKeyMaterial, `mart-pos-backup-v1:${tenantId}`, 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
}

function encryptBackupPayload(
  plaintextSqlite: Buffer,
  key: Buffer,
): {
  readonly encryptedBlob: Buffer;
  readonly plaintextSha256: string;
} {
  const plaintextSha256 = createHash("sha256").update(plaintextSqlite).digest("hex");
  const compressed = gzipSync(plaintextSqlite, { level: 6 });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const shaBytes = Buffer.from(plaintextSha256, "hex"); // 32 bytes

  // Header: 4B magic + 1B version + 12B iv + 16B tag + 32B plaintext sha256 + ciphertext
  const header = Buffer.alloc(4 + 1 + 12 + 16 + 32);
  BACKUP_MAGIC.copy(header, 0);
  header[4] = BACKUP_FORMAT_VERSION;
  iv.copy(header, 5);
  authTag.copy(header, 17);
  shaBytes.copy(header, 33);

  return {
    encryptedBlob: Buffer.concat([header, ciphertext]),
    plaintextSha256,
  };
}

function decryptBackupPayload(
  encryptedBlob: Buffer,
  key: Buffer,
): {
  readonly sqliteBuffer: Buffer;
  readonly expectedSha256: string;
} {
  if (encryptedBlob.length < 66) {
    throw new DomainError("BACKUP_CORRUPT", "Backup file is too small or corrupted.");
  }
  if (!encryptedBlob.subarray(0, 4).equals(BACKUP_MAGIC)) {
    throw new DomainError(
      "BACKUP_INVALID_FORMAT",
      "File is not a valid Mart POS encrypted backup.",
    );
  }
  const version = encryptedBlob[4];
  if (version !== BACKUP_FORMAT_VERSION) {
    throw new DomainError(
      "BACKUP_UNSUPPORTED_VERSION",
      `Unsupported backup version ${String(version)}.`,
    );
  }

  const iv = encryptedBlob.subarray(5, 17);
  const authTag = encryptedBlob.subarray(17, 33);
  const expectedSha256 = encryptedBlob.subarray(33, 65).toString("hex");
  const ciphertext = encryptedBlob.subarray(65);

  let compressed: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new DomainError(
      "BACKUP_DECRYPT_FAILED",
      "Backup authentication failed. Check the shop backup key or verify the file was not tampered with.",
    );
  }

  const sqliteBuffer = gunzipSync(compressed);
  const actualSha = createHash("sha256").update(sqliteBuffer).digest("hex");
  if (actualSha !== expectedSha256) {
    throw new DomainError(
      "BACKUP_CHECKSUM_MISMATCH",
      "Backup checksum verification failed after decryption.",
    );
  }

  return { sqliteBuffer, expectedSha256 };
}

export class BackupService {
  private readonly backupDir: string;
  private readonly tenantKey: Buffer;

  public constructor(
    private readonly conn: LocalDatabaseConnection,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly reports: ReportsService,
    private readonly tenantId: string,
    private readonly branchId: string,
    options: { readonly backupDir?: string; readonly keyMaterial?: string } = {},
  ) {
    this.backupDir =
      options.backupDir ??
      (conn.dbPath !== ":memory:"
        ? join(dirname(conn.dbPath), "encrypted-backups")
        : mkdtempSync(join(tmpdir(), "mart-pos-backups-")));
    // Local per-tenant backup secret (production loads from Windows DPAPI / OS credential store)
    const material = options.keyMaterial ?? `local-dpapi-tenant-key-${tenantId}-${branchId}`;
    this.tenantKey = deriveTenantBackupKey(tenantId, material);
  }

  public getBackupDir(): string {
    return this.backupDir;
  }

  public createBackup(input: {
    readonly actorId: string;
    readonly triggerKind: "manual" | "shift_close" | "scheduled";
    readonly retentionTier?: "daily" | "weekly";
  }): BackupRunRecord {
    mkdirSync(this.backupDir, { recursive: true });
    const id = generateUuidV7(this.clock);
    const now = this.clock.nowUtcIso();
    const safeTs = now.replaceAll(":", "-").replaceAll(".", "-");
    const tier = input.retentionTier ?? "daily";

    const stageDir = mkdtempSync(join(tmpdir(), "mart-pos-bk-stage-"));
    const snapshotPath = join(stageDir, "snapshot.sqlite");

    try {
      // Consistent SQLite online backup via checkpoint + file copy (or VACUUM INTO for :memory: DBs)
      if (this.conn.dbPath !== ":memory:") {
        this.conn.checkpointAndCopyBackup(snapshotPath);
      } else {
        const sql = "VACUUM INTO '" + snapshotPath.replaceAll("'", "''") + "';";
        this.conn.raw.exec(sql);
      }

      // Verify snapshot integrity before encrypting
      const verifyConn = openLocalDatabase(snapshotPath);
      const integrity = verifyConn.checkIntegrity();
      verifyConn.close();
      if (integrity !== "ok") {
        throw new DomainError(
          "BACKUP_INTEGRITY_FAILED",
          `Database snapshot failed integrity check: ${integrity}.`,
        );
      }

      const rawSqlite = readFileSync(snapshotPath);
      const { encryptedBlob, plaintextSha256 } = encryptBackupPayload(rawSqlite, this.tenantKey);
      const filePath = join(this.backupDir, `martpos-${tier}-${safeTs}-${id.slice(-6)}.mpbk`);
      writeFileSync(filePath, encryptedBlob);
      const sizeBytes = statSync(filePath).size;

      this.conn.runInTransaction(() => {
        this.conn.raw
          .prepare(
            `INSERT INTO backup_runs (
              id, tenant_id, branch_id, trigger_kind, file_path, size_bytes, sha256,
              encrypted, integrity_status, restore_drill_ok, retention_tier, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?)`,
          )
          .run(
            id,
            this.tenantId,
            this.branchId,
            input.triggerKind,
            filePath,
            sizeBytes,
            plaintextSha256,
            integrity,
            tier,
            now,
          );

        this.audit.record({
          actorId: input.actorId,
          action: "BACKUP_CREATED",
          entity: "backup",
          entityId: id,
          after: { triggerKind: input.triggerKind, sizeBytes, integrity, tier },
        });
      });

      this.enforceRetention(tier);

      return {
        id,
        triggerKind: input.triggerKind,
        filePath,
        sizeBytes,
        sha256: plaintextSha256,
        encrypted: true,
        integrityStatus: integrity,
        restoreDrillOk: false,
        retentionTier: tier,
        createdAt: now,
      };
    } finally {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }

  private enforceRetention(tier: "daily" | "weekly"): void {
    const keepLimit = tier === "weekly" ? WEEKLY_RETENTION_LIMIT : DAILY_RETENTION_LIMIT;
    const rows = this.conn.raw
      .prepare(
        `SELECT id, file_path FROM backup_runs
         WHERE tenant_id = ? AND retention_tier = ?
         ORDER BY created_at DESC`,
      )
      .all(this.tenantId, tier) as { id: string; file_path: string }[];

    if (rows.length <= keepLimit) return;
    const stale = rows.slice(keepLimit);
    for (const old of stale) {
      if (existsSync(old.file_path)) {
        rmSync(old.file_path, { force: true });
      }
      this.conn.raw
        .prepare("DELETE FROM backup_runs WHERE tenant_id = ? AND id = ?")
        .run(this.tenantId, old.id);
    }
  }

  public listBackups(limit = 30): BackupRunRecord[] {
    const rows = this.conn.raw
      .prepare(
        `SELECT id, trigger_kind, file_path, size_bytes, sha256, encrypted,
                integrity_status, restore_drill_ok, retention_tier, created_at
         FROM backup_runs
         WHERE tenant_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(this.tenantId, limit) as {
      id: string;
      trigger_kind: "manual" | "shift_close" | "scheduled";
      file_path: string;
      size_bytes: number;
      sha256: string;
      encrypted: number;
      integrity_status: string;
      restore_drill_ok: number;
      retention_tier: "daily" | "weekly";
      created_at: string;
    }[];

    return rows.map((r) => ({
      id: r.id,
      triggerKind: r.trigger_kind,
      filePath: r.file_path,
      sizeBytes: r.size_bytes,
      sha256: r.sha256,
      encrypted: r.encrypted === 1,
      integrityStatus: r.integrity_status,
      restoreDrillOk: r.restore_drill_ok === 1,
      retentionTier: r.retention_tier,
      createdAt: r.created_at,
    }));
  }

  public verifyBackupRestoreDrill(backupId: string, actorId: string): RestoreDrillResult {
    const row = this.conn.raw
      .prepare("SELECT id, file_path FROM backup_runs WHERE tenant_id = ? AND id = ?")
      .get(this.tenantId, backupId) as { id: string; file_path: string } | undefined;
    if (!row || !existsSync(row.file_path)) {
      throw new DomainError("BACKUP_NOT_FOUND", "Backup file was not found on disk.");
    }

    const stageDir = mkdtempSync(join(tmpdir(), "mart-pos-bk-drill-"));
    const restoredPath = join(stageDir, "drill.sqlite");
    try {
      const encrypted = readFileSync(row.file_path);
      const { sqliteBuffer } = decryptBackupPayload(encrypted, this.tenantKey);
      writeFileSync(restoredPath, sqliteBuffer);

      const testConn = openLocalDatabase(restoredPath);
      const integrity = testConn.checkIntegrity();
      const salesCount = (
        testConn.raw
          .prepare("SELECT COUNT(*) AS c FROM sales WHERE status = 'FINALIZED'")
          .get() as {
          c: number;
        }
      ).c;
      const itemsCount = (
        testConn.raw.prepare("SELECT COUNT(*) AS c FROM items").get() as { c: number }
      ).c;
      const usersCount = (
        testConn.raw.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }
      ).c;
      testConn.close();

      const ok = integrity === "ok";
      this.conn.runInTransaction(() => {
        this.conn.raw
          .prepare("UPDATE backup_runs SET restore_drill_ok = ? WHERE tenant_id = ? AND id = ?")
          .run(ok ? 1 : 0, this.tenantId, backupId);

        this.audit.record({
          actorId,
          action: "BACKUP_RESTORE_DRILL",
          entity: "backup",
          entityId: backupId,
          after: { integrity, salesCount, itemsCount, usersCount, ok },
        });
      });

      return { backupId, integrityStatus: integrity, salesCount, itemsCount, usersCount, ok };
    } finally {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }

  /**
   * Plain-language Restore Wizard (Blueprint M15 & Scenario 20):
   * 1) Decrypts and verifies backup integrity in staging BEFORE touching destination.
   * 2) Saves a timestamped safety copy of the current DB (if present).
   * 3) Restores decrypted SQLite DB cleanly onto targetDbPath and verifies integrity_check = ok.
   */
  public restoreBackupToPath(input: {
    readonly backupFilePath: string;
    readonly targetDbPath: string;
    readonly safetyCopyDir?: string;
    readonly actorId?: string;
  }): RestoreResult {
    if (!existsSync(input.backupFilePath)) {
      throw new DomainError("BACKUP_NOT_FOUND", "Selected backup file does not exist.");
    }

    const stageDir = mkdtempSync(join(tmpdir(), "mart-pos-restore-"));
    const stagedDb = join(stageDir, "staged.sqlite");
    try {
      const encrypted = readFileSync(input.backupFilePath);
      const { sqliteBuffer } = decryptBackupPayload(encrypted, this.tenantKey);
      writeFileSync(stagedDb, sqliteBuffer);

      const verifyConn = openLocalDatabase(stagedDb);
      const stagedIntegrity = verifyConn.checkIntegrity();
      verifyConn.close();
      if (stagedIntegrity !== "ok") {
        throw new DomainError(
          "BACKUP_INTEGRITY_FAILED",
          `Backup failed integrity verification (${stagedIntegrity}). Current shop database was not modified.`,
        );
      }

      // Mandatory safety copy before overwriting current DB (Blueprint M15)
      const safetyDir = input.safetyCopyDir ?? join(this.backupDir, "pre-restore-safety");
      mkdirSync(safetyDir, { recursive: true });
      const safeTs = this.clock.nowUtcIso().replaceAll(":", "-").replaceAll(".", "-");
      const safetyCopyPath = join(safetyDir, `pre-restore-safety-${safeTs}.sqlite`);
      if (existsSync(input.targetDbPath)) {
        copyFileSync(input.targetDbPath, safetyCopyPath);
      } else {
        writeFileSync(safetyCopyPath, Buffer.alloc(0));
      }

      // Replace destination cleanly and strip stale WAL/SHM sidecars
      mkdirSync(dirname(input.targetDbPath), { recursive: true });
      rmSync(`${input.targetDbPath}-wal`, { force: true });
      rmSync(`${input.targetDbPath}-shm`, { force: true });
      copyFileSync(stagedDb, input.targetDbPath);

      const finalConn = openLocalDatabase(input.targetDbPath);
      const finalIntegrity = finalConn.checkIntegrity();
      finalConn.close();
      if (finalIntegrity !== "ok") {
        throw new DomainError(
          "RESTORE_VERIFICATION_FAILED",
          `Restored database integrity check returned ${finalIntegrity}. Safety copy preserved at ${safetyCopyPath}.`,
        );
      }

      return {
        restoredFromPath: input.backupFilePath,
        safetyCopyPath,
        targetDbPath: input.targetDbPath,
        integrityStatus: finalIntegrity,
      };
    } finally {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }

  /**
   * Full Shop Data Export (AGENTS.md Rule 14 & Blueprint M15):
   * Exports all shop tables as UTF-8 CSVs + summary PDFs inside a standard ZIP archive.
   * Explicitly allowed in EVERY license state including LOCKED.
   */
  public exportFullShopData(input: {
    readonly actorId: string;
    readonly licenseState?: "ACTIVE" | "GRACE" | "RESTRICTED" | "LOCKED";
  }): FullShopExportResult {
    const licenseState = input.licenseState ?? "ACTIVE";
    const tableQueries: readonly {
      readonly name: string;
      readonly selectSql: string;
      readonly pragmaSql: string;
    }[] = [
      {
        name: "items",
        selectSql: "SELECT * FROM items WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(items)",
      },
      {
        name: "item_units",
        selectSql: "SELECT * FROM item_units WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(item_units)",
      },
      {
        name: "item_barcodes",
        selectSql: "SELECT * FROM item_barcodes WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(item_barcodes)",
      },
      {
        name: "item_prices",
        selectSql: "SELECT * FROM item_prices WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(item_prices)",
      },
      {
        name: "tax_codes",
        selectSql: "SELECT * FROM tax_codes WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(tax_codes)",
      },
      {
        name: "customers",
        selectSql: "SELECT * FROM customers WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(customers)",
      },
      {
        name: "customer_ledger",
        selectSql: "SELECT * FROM customer_ledger WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(customer_ledger)",
      },
      {
        name: "suppliers",
        selectSql: "SELECT * FROM suppliers WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(suppliers)",
      },
      {
        name: "supplier_ledger",
        selectSql: "SELECT * FROM supplier_ledger WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(supplier_ledger)",
      },
      {
        name: "shifts",
        selectSql: "SELECT * FROM shifts WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(shifts)",
      },
      {
        name: "shift_z_reports",
        selectSql: "SELECT * FROM shift_z_reports WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(shift_z_reports)",
      },
      {
        name: "cash_movements",
        selectSql: "SELECT * FROM cash_movements WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(cash_movements)",
      },
      {
        name: "sales",
        selectSql: "SELECT * FROM sales WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(sales)",
      },
      {
        name: "sale_lines",
        selectSql: "SELECT * FROM sale_lines WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(sale_lines)",
      },
      {
        name: "sale_payments",
        selectSql: "SELECT * FROM sale_payments WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(sale_payments)",
      },
      {
        name: "stock_levels",
        selectSql: "SELECT * FROM stock_levels WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(stock_levels)",
      },
      {
        name: "stock_movements",
        selectSql: "SELECT * FROM stock_movements WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(stock_movements)",
      },
      {
        name: "expenses",
        selectSql: "SELECT * FROM expenses WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(expenses)",
      },
      {
        name: "audit_log",
        selectSql: "SELECT * FROM audit_log WHERE tenant_id = ?",
        pragmaSql: "PRAGMA table_info(audit_log)",
      },
    ];

    const entries: ZipEntryInput[] = [];
    for (const table of tableQueries) {
      const rows = this.conn.raw.prepare(table.selectSql).all(this.tenantId) as Record<
        string,
        unknown
      >[];

      const colNames =
        rows.length > 0
          ? Object.keys(rows[0] ?? {})
          : (this.conn.raw.prepare(table.pragmaSql).all() as { name: string }[]).map((c) => c.name);

      const csv = exportTabularCsv(
        colNames.map((name) => ({ key: name, label: name })),
        rows.map((r) => {
          const out: Record<string, string> = {};
          for (const col of colNames) {
            const val = r[col];
            out[col] = val === null || val === undefined ? "" : String(val);
          }
          return out;
        }),
      );
      entries.push({ name: `csv/${table.name}.csv`, data: csv });
    }

    // Add executive PDF summaries
    const today = this.clock.todayBusinessDate();
    const salesPdf = this.reports.exportReport(
      { reportId: "sales_daily", fromDate: "2000-01-01", toDate: today },
      "pdf",
    );
    const invPdf = this.reports.exportReport(
      { reportId: "inventory_valuation", fromDate: today, toDate: today },
      "pdf",
    );
    entries.push({ name: "pdf/sales-summary.pdf", data: salesPdf.buffer });
    entries.push({ name: "pdf/inventory-valuation.pdf", data: invPdf.buffer });
    entries.push({
      name: "README.txt",
      data: `Mart POS Full Shop Data Export\nExported UTC: ${this.clock.nowUtcIso()}\nLicense State: ${licenseState}\nTenant: ${this.tenantId}\nTables: ${tableQueries.length}\n`,
    });

    const zipBuffer = createZipBuffer(entries);

    this.audit.record({
      actorId: input.actorId,
      action: "FULL_SHOP_DATA_EXPORTED",
      entity: "tenant",
      entityId: this.tenantId,
      after: { licenseState, fileCount: entries.length, sizeBytes: zipBuffer.length },
    });

    return {
      filename: `mart-pos-full-export-${today}.zip`,
      fileCount: entries.length,
      sizeBytes: zipBuffer.length,
      zipBuffer,
      zipBase64: zipBuffer.toString("base64"),
      licenseState,
    };
  }
}
