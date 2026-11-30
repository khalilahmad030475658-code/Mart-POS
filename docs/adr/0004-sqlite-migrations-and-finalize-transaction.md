# ADR 0004: Local SQLite Migrations, Driver Seam, Slow PIN Hashing, and Atomic Finalize

- **Date:** 2026-11-30
- **Status:** Accepted
- **Deciders:** Product Owner / Developer, Lead Engineer

## Context

Phase 1A delivers the shop-local SQLite database (`packages/db`), typed boundary schemas (`packages/schemas`), Electron main-process checkout/stock/shift/auth services (`apps/terminal`), and the 10,000-item / 2,000-bill Pakistani mart seed tool (`Blueprint 3.3, 5.1–5.4, M1, M3, M4, M11`).

The target Windows dev environment runs `Node v26.2.0` (`ABI 147`) without Visual Studio C++ Build Tools installed, while production Windows Electron packaging requires SQLCipher-compatible encryption at rest (`Blueprint 3.7`).

## Decision

1. **SQLite Driver Seam (`node:sqlite` + Kysely Dialect):**
   - Wrap Node's built-in `node:sqlite` (`DatabaseSync`) behind `LocalDatabaseConnection` (`packages/db/src/connection.ts`) with a Kysely SQLite dialect adapter.
   - Verified natively on Windows `Node v26.2.0`: `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = FULL`, `PRAGMA foreign_keys = ON`, and Unicode Urdu FTS5 (`باسمتی چاول`) work with zero native build toolchain.
   - When Electron Windows packaging integrates SQLCipher (`better-sqlite3-multiple-ciphers` + Windows DPAPI key via `safeStorage`), only `openLocalDatabase` swaps drivers; all migrations, Kysely queries, triggers, and services remain unchanged.

2. **Forward-Only Migrations with Automatic Pre-Migration Backup & Restore:**
   - `packages/db/migrations/sqlite/0001_initial_shop_schema.sql` implements all Blueprint 5.2 shop/document/ledger tables, bilingual `items_fts` FTS5 index, and SQLite immutability triggers (`sales`, `shifts`, `stock_movements`, `audit_log`, `customer_ledger`, `supplier_ledger`).
   - `stock_levels` uses a non-null `batch_key TEXT NOT NULL DEFAULT ''` column so SQLite enforces a single projection row per `(tenant_id, branch_id, item_id, batch_key)` even when `batch_id IS NULL`.
   - `runMigrations` verifies applied migration checksums, runs `PRAGMA wal_checkpoint(TRUNCATE)` and copies a pre-migration backup file, executes each migration inside `BEGIN IMMEDIATE`, and automatically restores the backup + checks `PRAGMA integrity_check` if a migration fails.

3. **Single-Transaction `finalizeBill` & Fault Injection (`AGENTS.md` Rule 9):**
   - `SalesService.finalizeBill` executes exclusively inside `conn.runInTransaction()` (`PRAGMA synchronous = FULL` + `BEGIN IMMEDIATE`): idempotent by `draft_id`, allocates gap-free `{terminal}-{yymm}-{seq}` in `document_sequences`, links SHA-256 hash chain (`prev_hash | canonicalJson`), writes `sales`, `sale_lines`, `sale_payments`, `stock_movements`, `stock_levels` projection, `customer_ledger` (when credit), and `outbox`. Zero printing or network I/O runs inside the transaction.
   - Exposes a test-only `faultHook(step)` covering all 8 internal steps, verified alongside a real child-process `SIGKILL` power-cut simulation (`power-cut-worker.mjs`).

4. **Slow PIN Hashing & Clock-Injected UUIDv7:**
   - `AuthService` hashes PINs with `node:crypto` `scryptSync` (`N=16384, r=8, p=1`, 16-byte random salt, `timingSafeEqual`) behind a pluggable `SecretHasher` interface, enforces explicit `role_permissions` rows, locks accounts for 15 minutes after 5 failed PIN attempts using injected `Clock`, and logs manager PIN approvals with reason codes to `audit_log`.
   - `generateUuidV7(clock)` produces RFC 9562 time-ordered UUIDv7 IDs strictly via injected `Clock`.

5. **Pinned Phase 1A Dependencies (`>= 14 days` Old as of `2026-11-30`):**
   - `kysely@0.28.20` (`2026-11-12`): Type-safe SQL query builder over hand-written SQLite migrations (Blueprint 4.2).
   - `zod@4.6.7` (`2026-10-12`): Runtime validation schemas for main-process services and typed IPC (Blueprint 4.2).

## Consequences

- Zero native build friction locally or in CI while preserving a single-file swap path for SQLCipher encryption at rest.
- Every finalize-bill rollback path, power-cut crash recovery, and populated-DB migration (`10,000 items, 2,000 bills`) is proven by automated tests on real disk SQLite files.
