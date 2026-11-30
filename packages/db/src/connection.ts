/**
 * Module invariants (Blueprint 3.2, 3.7, 4.2 & AGENTS.md Rule 9):
 * - Opens local SQLite with WAL mode, foreign_keys=ON, busy_timeout=5000, and synchronous=FULL.
 * - Uses Node's built-in node:sqlite (DatabaseSync) behind a narrow connection seam so
 *   Electron's SQLCipher-compatible driver plugs in cleanly without changing migrations or services.
 * - Provides Kysely query-builder integration over the same connection.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from "kysely";

export interface LocalDatabaseConnection {
  readonly dbPath: string;
  readonly raw: DatabaseSync;
  readonly kysely: Kysely<Record<string, Record<string, unknown>>>;
  runInTransaction<T>(fn: () => T): T;
  getPragmaString(name: string): string;
  getPragmaNumber(name: string): number;
  checkIntegrity(): string;
  checkpointAndCopyBackup(destinationPath: string): void;
  close(): void;
}

class NodeSqliteKyselyConnection implements DatabaseConnection {
  public constructor(private readonly db: DatabaseSync) {}

  public async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    const stmt = this.db.prepare(compiledQuery.sql);
    const params = compiledQuery.parameters as SQLInputValue[];
    const trimmed = compiledQuery.sql.trimStart().toUpperCase();
    const returnsRows =
      trimmed.startsWith("SELECT") ||
      trimmed.startsWith("PRAGMA") ||
      trimmed.startsWith("WITH") ||
      trimmed.includes("RETURNING");

    if (returnsRows) {
      const rows = stmt.all(...params) as R[];
      return { rows };
    }

    const res = stmt.run(...params);
    return {
      rows: [],
      numAffectedRows: BigInt(res.changes),
      insertId:
        typeof res.lastInsertRowid === "bigint" ? res.lastInsertRowid : BigInt(res.lastInsertRowid),
    };
  }

  public streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("Streaming queries are not supported on synchronous local SQLite.");
  }
}

class NodeSqliteKyselyDriver implements Driver {
  private readonly conn: NodeSqliteKyselyConnection;

  public constructor(private readonly db: DatabaseSync) {
    this.conn = new NodeSqliteKyselyConnection(db);
  }

  public async init(): Promise<void> {
    return undefined;
  }

  public async acquireConnection(): Promise<DatabaseConnection> {
    return this.conn;
  }

  public async beginTransaction(): Promise<void> {
    this.db.exec("BEGIN IMMEDIATE");
  }

  public async commitTransaction(): Promise<void> {
    this.db.exec("COMMIT");
  }

  public async rollbackTransaction(): Promise<void> {
    this.db.exec("ROLLBACK");
  }

  public async releaseConnection(): Promise<void> {
    return undefined;
  }

  public async destroy(): Promise<void> {
    return undefined;
  }
}

export function toBigIntValue(raw: unknown): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number" && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === "string" && /^-?\d+$/.test(raw)) return BigInt(raw);
  throw new Error(`Expected integer database column value, received ${String(raw)}.`);
}

export function openLocalDatabase(dbPath: string): LocalDatabaseConnection {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);
  raw.exec("PRAGMA journal_mode = WAL;");
  raw.exec("PRAGMA synchronous = FULL;");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec("PRAGMA busy_timeout = 5000;");
  raw.exec("PRAGMA cache_size = -16000;");
  raw.exec("PRAGMA temp_store = MEMORY;");

  const kysely = new Kysely<Record<string, Record<string, unknown>>>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new NodeSqliteKyselyDriver(raw),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

  let inTx = false;
  let closed = false;

  const connection: LocalDatabaseConnection = {
    dbPath,
    raw,
    kysely,
    runInTransaction<T>(fn: () => T): T {
      if (inTx) {
        return fn();
      }
      // Enforce synchronous=FULL before starting any durable transaction (AGENTS.md Rule 9)
      raw.exec("PRAGMA synchronous = FULL;");
      raw.exec("BEGIN IMMEDIATE;");
      inTx = true;
      try {
        const result = fn();
        raw.exec("COMMIT;");
        inTx = false;
        return result;
      } catch (err) {
        inTx = false;
        try {
          raw.exec("ROLLBACK;");
        } catch {
          // Connection may already have rolled back on SQLite error
        }
        throw err;
      }
    },
    getPragmaString(name: string): string {
      if (!/^[a-z_]+$/i.test(name)) {
        throw new Error(`Invalid PRAGMA name: ${name}`);
      }
      const row = raw.prepare(`PRAGMA ${name};`).get() as Record<string, unknown> | undefined;
      const firstVal = row ? Object.values(row)[0] : undefined;
      return String(firstVal ?? "");
    },
    getPragmaNumber(name: string): number {
      if (!/^[a-z_]+$/i.test(name)) {
        throw new Error(`Invalid PRAGMA name: ${name}`);
      }
      const row = raw.prepare(`PRAGMA ${name};`).get() as Record<string, unknown> | undefined;
      const firstVal = row ? Object.values(row)[0] : undefined;
      return parseInt(String(firstVal ?? "0"), 10);
    },
    checkIntegrity(): string {
      const row = raw.prepare("PRAGMA integrity_check;").get() as
        { integrity_check?: string } | undefined;
      return row?.integrity_check ?? "unknown";
    },
    checkpointAndCopyBackup(destinationPath: string): void {
      if (dbPath === ":memory:") {
        throw new Error("Cannot copy file backup for an in-memory SQLite database.");
      }
      mkdirSync(dirname(destinationPath), { recursive: true });
      raw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      copyFileSync(dbPath, destinationPath);
    },
    close(): void {
      if (closed) return;
      closed = true;
      raw.close();
    },
  };

  return connection;
}
