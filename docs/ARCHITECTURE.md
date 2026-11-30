# Mart POS Platform — Architecture Summary

> **Status:** Reconciled against [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf) (v1.0, 50 pages) and [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf) (v1.0).  
> **Market & Runtime:** Pakistani marts (1–10 counters, 1–5 branches, 3k–60k items) · Currency: `PKR` (integer paisa, `_paisa`) · Timezone: `Asia/Karachi` (UTC stored, local business date) · Languages: English (LTR) + Urdu (RTL).  
> **FBR Compliance:** All items marked `VERIFY` in Blueprint Part 2 remain **UNVERIFIED / BLOCKED** until official FBR/PRAL documentation and sandbox credentials are placed in `docs/fbr/`.

---

## 1. System Topology & Technology Stack (Blueprint Parts 3.1, 3.2, 4.2, 4.3)

| Layer / Component                               | Responsibility                                                                                                                                                                            | Stack                                                                                                                                                                                                                                              |
| :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **POS Terminal (`apps/terminal`)**              | Offline-first shop counter & back office, local SQLite, hardware, sync, licensing, FBR submission                                                                                         | Electron (`contextIsolation`, `sandbox`, strict CSP, typed IPC), React, TypeScript, Vite, TanStack Query, Zustand, React Aria/Radix, Tailwind CSS, SQLite WAL (`better-sqlite3` / SQLCipher-compatible), Kysely, hand-written SQL migrations, FTS5 |
| **Cloud API (`services/api`)**                  | Stateless versioned HTTPS JSON API: auth, sync ingest/pull, license/heartbeat, signed commands, releases, reports                                                                         | Node LTS, Fastify, Zod type provider, OpenAPI generation, Kysely, PostgreSQL (RLS, PITR), S3-compatible object storage, Cloudflare edge (TLS/WAF/rate limit)                                                                                       |
| **Cloud Worker (`services/worker`)**            | Queued/scheduled jobs: alerts, nightly stock/hash/report reconciliation, daily summaries, backup checks, billing                                                                          | `pg-boss` (Postgres-backed queue — no Redis in v1)                                                                                                                                                                                                 |
| **Vendor Control Panel (`apps/control-panel`)** | Fleet health (1k clients / 5k terminals), remote lock/unlock/commands, releases/rollouts, billing, TOTP 2FA staff, audited support sessions                                               | Next.js (App Router), TypeScript, Tailwind, TanStack Table & Query, `argon2id`, `otplib` TOTP, JOSE                                                                                                                                                |
| **Owner Console (`apps/owner-console`)**        | Mobile-first read-only PWA (`360 px+`, slow mobile data): sales, hourly chart, shift cash, branches, low stock, expiry, receivables, FBR status (`as of HH:MM`) + scheduled daily summary | Next.js / Mobile-first PWA + provider-agnostic `MessageGateway` (mock first)                                                                                                                                                                       |
| **FBR Fiscal Layer (`packages/fiscal`)**        | Single `FiscalGateway` interface (`submitInvoice`, `submitReturn`, `getStatus`, `validateConfig`)                                                                                         | `MockGateway` (all failure modes), `OfflineGateway`; real `PralGateway` / `DigitalInvoicingGateway` only after `docs/fbr/`                                                                                                                         |

### Monorepo Layout (Blueprint Part 4.3 — pnpm Workspaces + Turborepo)

```text
mart-pos/
  AGENTS.md   GEMINI.md
  docs/       BLUEPRINT.pdf   fbr/   adr/   runbooks/
  apps/       terminal/   control-panel/   owner-console/
  services/   api/   worker/
  packages/   domain/   schemas/   db/   fiscal/   ui/   i18n/   testing/
  tools/      (seed 10k items / 2k bills, load test, release, restore drill)
```

- **Zero-I/O Domain (`packages/domain`):** Pure TypeScript, zero framework/I/O deps, highest test coverage (`Vitest` + `fast-check`).
- **Offline Runtime Rule:** Zero runtime network/CDN/remote font dependencies on the terminal; fonts (`IBM Plex Sans`, `Noto Naskh Arabic`, optional `Noto Nastaliq Urdu` for headings/receipts only, `IBM Plex Mono`) are bundled locally.

---

## 2. Core Data Model, Money & `finalize-bill` Invariants (Blueprint Parts 3.3, 5.1–5.4)

- **Three Data Classes (Part 3.3.1):**
  1. **Master data** (items, barcodes, prices, tax codes, customers, suppliers, users, settings): Server authoritative with change sequence; terminals pull via `GET /sync/changes?since=seq`; offline non-overlapping edits merge, overlapping edits resolve last-write-wins by server receive time and log to a visible conflict log; deactivated/tombstoned, never physically deleted.
  2. **Documents & ledgers** (`sales`, `sale_lines`, `sale_payments`, `returns`, `shifts`, `cash_movements`, `stock_movements`, `purchase_orders`, `goods_receipts`, `stock_adjustments`, `stock_takes`, `transfers`, `customer_ledger`, `supplier_ledger`, `expenses`, `fiscal_submissions`, `audit_log`, `outbox`): Created on terminal with client `UUIDv7`, **immutable once finalized**, synced as idempotent events. Corrections are new documents.
  3. **Derived data** (`stock_levels`, customer/supplier balances, shift totals, reports): Never synced as truth; maintained as local projections in the same transaction and recomputed/reconciled nightly on the server.
- **Money, Quantity, Tax & Rounding (Part 5.3):**
  - `Money`: signed 64-bit integer paisa (`_paisa`); no floats, `Number` math, `toFixed`, or `Math.round`.
  - `Quantity`: integer milli-units (`_milli`, `1000` = `1.000` base unit; packs convert via `item_units.factor_to_base_milli`).
  - `Clock`: all timestamps via `Clock` service (UTC stored; trading business date in `Asia/Karachi`); `FakeClock` in tests; no direct `Date.now()` / `new Date()`.
  - Tax rules live in `tax_codes` (`rate_bp` basis points, effective dates, non-overlapping). Line value computed at scale and rounded half-up to paisa; line discounts first, bill discounts allocated by **largest-remainder method**; per-line half-up tax (`inclusive: round(v * rate / (100 + rate))`, `exclusive: round(v * rate / 100)`); invoice tax = sum of line taxes; invoice total = sum of rounded line totals (+ optional separate cash rounding line for cash portion).
- **Atomic `finalize-bill` (AGENTS.md Rule 9):** Single SQLite transaction (`PRAGMA synchronous = FULL`), idempotent by `draft_id`, writing: finalized sale, `sale_lines`, `sale_payments`, `stock_movements`, `stock_levels` projection, ledger entries, `outbox` row, gap-free `{terminal}-{yymm}-{seq}` number (`document_sequences`), and hash chain (`SHA-256(prev_hash + canonical JSON)`). **Zero printing or network I/O inside the transaction**; FBR submit (8 s budget → offline queue with 24 h deadline tracking and 12 h alerts) and raster print queue execute after commit.

---

## 3. Sync, Multi-Tenancy, Licensing & Durability (Blueprint Parts 3.3–3.9)

- **Multi-Counter Shops (Part 3.3.8):** Phase 1 gives each counter its own local SQLite DB converging through the cloud (simplest, corruption-proof); optional LAN Store Hub deferred to Phase 2+ only if needed.
- **Sync Protocol:** Outbox batches (up to 200 compressed events with idempotency key, exponential backoff + jitter), delta fields only (no images), cursor pull, compressed branch snapshots for new/replacement PCs (< 30 min RTO), client + protocol version negotiation, clock-skew flagging (`> 5 min`), and server-side hash-chain verification on ingest.
- **Multi-Tenancy & Security (Parts 3.7, 3.9):** Hierarchy `Vendor → Tenant → Branch → Terminal → User`. Every cloud table carries `tenant_id`; PostgreSQL RLS is enabled and forced with per-request `SET LOCAL`, non-superuser app role, and mandatory cross-tenant tests on every route. Vendor control panel uses `argon2id`, mandatory TOTP 2FA, separate audited vendor role, 60-minute owner-approved 6-digit support sessions, re-auth + typed confirmation for bulk/destructive actions, and an emergency global-unlock procedure.
- **Licensing & Remote Control (Part 3.4):** Activation code → terminal generates `Ed25519` key pair in Windows DPAPI (`Electron safeStorage`) → server issues EdDSA-signed license token (two-key rotation, ~30-day offline validity) verified offline. 5-minute jittered heartbeat carries health metrics only (zero sales/customer data) and returns refreshed tokens + signed nonce/expiry commands (`lock`, `unlock`, `force sync`, `run backup`, `upload logs`, `apply config`, `check update`). States: `ACTIVE`, `WARNING`, `GRACE` (7d default), `RESTRICTED`, `LOCKED`, plus clock-rollback detection and phone-readable signed offline unlock codes. **Fairness rule:** locks never interrupt an open bill and never delete/hide data; export and backup work in every state.
- **Migrations, Updates & Backups (Parts 3.5–3.6):** Forward-only numbered SQL migrations inside a transaction with automatic pre-migration backup and restore-on-failure (tested on empty + populated 10k-item / 2k-bill DBs). Canary → stable signed Windows updates install only with no open bill and roll back automatically if first-start self-check fails. Encrypted online SQLite backups run at shift close + nightly (14 daily / 8 weekly local; 30 daily + 12 monthly cloud); cloud Postgres uses PITR + daily encrypted dump to a second provider with monthly timed restore drills.

---

## 4. UX System, Urdu RTL, Hardware & Quality Targets (Blueprint Parts 1.4, 7, 8)

- **Design Tokens (`packages/ui`, Parts 7.2–7.7):** Deep green-teal brand (`#0B6B5D` light / `#3FB6A2` dark) on warm neutrals (`#F6F5F1` / `#121413`), separate semantic status tokens, 4 px grid, 6 px control / 8 px panel radius, 1 px borders, tabular right-aligned numerals, WCAG AA contrast checked in CI for both themes, no gradients/emoji/decorative illustrations/glass effects, no animation in checkout, plain error copy (_what happened + why + what to do + Copy details_, no `!`, no `Oops`).
- **Checkout Wireframe & Keyboard Flow (Parts 7.5–7.6):** Top bar (shop, counter, cashier, shift time, Online & FBR pills); Left = always-focused scan/search field (`3*` qty prefix, HID inter-key timing detection) + quick tabs (`Frequent`, `Weighed`, `Categories`, `Quick keys`); Right = bill lines + totals + **`PAY (F9)`**; Bottom = function-key bar (`F1` Help, `F2` Find, `F3` Customer, `F4` Hold, `F5` Recall, `F6` Discount, `F7` Price check, `F8` Return, `F9` Pay, `F10` Manager, `F12` Drawer, `Ctrl+P` Reprint). Fully usable at `1366x768` up to `150%` OS scaling.
- **Urdu RTL & Thermal Printing (Parts 7.8, 7.10, M13):** Instant per-user EN/UR switch, logical CSS properties, mirrored bill/nav, LTR numbers/barcodes/FBR numbers, ICU catalogs (`needs-review` on unverified Urdu), bilingual FTS5 search, and monochrome raster ESC/POS receipts for 58/80 mm USB/serial/LAN printers (Urdu, logo, QR, Code 128 bill number, auto-cut, drawer kick; plus fast text mode for English-only).
- **Performance Budgets (Part 1.4, tested on low-end Core i3 / 4 GB RAM):** Scan-to-line `< 80 ms` (p95), search 50k items `< 100 ms` (p95), durable finalize `< 300 ms` (p95), cold start `< 6 s`, idle RAM `< 400 MB`, installer `< 150 MB`, zero committed sales lost on power cut.
