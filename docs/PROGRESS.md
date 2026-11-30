# Mart POS Platform — Progress Tracker

**Current Phase:** `2` (Completed & verified locally — **STOPPED cleanly before `GO 3A`** pending Owner review, `git push`, and Cloud/Docker preconditions)  
**Product Code Written:** `packages/domain`, `packages/ui`, `packages/i18n`, `packages/testing`, `packages/schemas`, `packages/db` (migrations `0001`–`0005`), `apps/terminal` (checkout, ESC/POS receipts & hardware diagnostics, RBAC, blind shifts & immutable Z reports, 17 reconciled reports & CSV/XLSX/PDF exports, AES-256-GCM backups & full shop data export, purchasing/GRN/suppliers, stock control & stock take, customers/khata, expenses & day book, bulk CSV/XLSX item import with atomic undo, and Playwright E2E + `4x` throttled CPU performance suites).

---

## Done

- [x] **ONBOARD:** Aligned [AGENTS.md](../AGENTS.md) & [GEMINI.md](../GEMINI.md), 8 review skills, [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf), [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf), pushed (`052c40c`).
- [x] **0A:** Bootstrapped pnpm + Turborepo Blueprint 4.3 monorepo, Blueprint 4.4 ESLint plugin, Husky, CI + Gitleaks, [ADR-0002](./adr/0002-monorepo-tooling-and-lint-guardrails.md); committed & pushed (`4b35a4e`).
- [x] **0B:** Implemented pure `packages/domain` (`Money`, `Quantity`, `TaxCode`, `Clock`/`FakeClock`, half-up tax, largest-remainder discounts, `fast-check` property tests, PKR grouping formatters) and `packages/ui` (Blueprint 7.3–7.7 tokens, 6 components, Vite demo, WCAG AA CI check), [ADR-0003](./adr/0003-domain-money-tax-and-ui-tokens.md), [0B-self-review.md](./reviews/0B-self-review.md); committed locally (`31d8b08`).
- [x] **1A + 1B:** Implemented forward-only SQLite migrations `0001`–`0002`, `node:sqlite` + Kysely driver seam, pre-migration backup/restore, `AuditService`, `AuthService`, `CatalogService` (bilingual FTS5), `StockService`, `ShiftService`, single-TX `synchronous=FULL` `SalesService.finalizeBill` with 8-step fault injection + real `SIGKILL` tests, offline `@fontsource/*` typography + ICU `packages/i18n`, keyboard-first `1366x768` Checkout Screen with EN/UR RTL switching + hold/recall + crash recovery, Playwright keyboard-only E2E + `4x` CPU 50k-SKU perf budgets, [ADR-0004](./adr/0004-sqlite-migrations-and-finalize-transaction.md), [ADR-0005](./adr/0005-checkout-ui-i18n-and-ipc-bridge.md), [1A-self-review.md](./reviews/1A-self-review.md), [1B-self-review.md](./reviews/1B-self-review.md); committed locally (`fd98aa4`).
- [x] **1C (Receipts & Hardware):** Implemented forward-only migration `0003_print_queue_and_hardware.sql` (`print_jobs`), pure-TS ISO Code 128B + ISO QR Code + 1-bit monochrome PNG + ESC/POS `GS v 0` raster & fast text renderer (58 mm & 80 mm), printer presets (Generic 80mm/58mm, Epson TM-T82/T88, Xprinter XP-80T/Q200, Black Copper BC-85AC), `UsbPrinterTransport`/`SerialPrinterTransport`/`LanPrinterTransport`/`FakePrinter`, mandatory FBR `C2`/`C3` receipt compliance guard, non-blocking post-commit durable print queue (`Scenario 6`), Hardware Diagnostics UI + zero-PII support bundle, golden receipt artifacts (`1c-receipt-raster-80mm.png`, `1c-receipt-en-80mm.png`, `1c-receipt-ur-80mm.png`), [ADR-0006](./adr/0006-receipt-rendering-and-hardware-abstraction.md), [1C-self-review.md](./reviews/1C-self-review.md); committed locally (`842ec8a`).
- [x] **1D (Users, Shifts, Reports, Backup & Restore):** Implemented forward-only migration `0004_shifts_reports_and_backups.sql` (`shift_z_reports` with immutability triggers, `business_day_closures`, `backup_runs`), Blueprint `M11` explicit RBAC catalog + 5 built-in roles + custom roles + PIN/password auth + server-side IPC enforcement (`Scenario 15`), PKR-denomination blind shift close + manager variance approval + immutable thermal Z reports + branch day close (`Scenario 10`), 17 reconciled local reports across all 5 Blueprint `M10` groups (`Scenario 22`) with zero-dep CSV/OOXML `.xlsx`/PDF 1.4 exports, AES-256-GCM encrypted backups + 14d/8w retention + restore drill + safety-copy restore wizard (`Scenario 20`) + Rule 14 Full Shop Data Export ZIP working in `LOCKED` mode, [ADR-0007](./adr/0007-rbac-shifts-reports-and-encrypted-backup.md), [1D-self-review.md](./reviews/1D-self-review.md) (`INDEPENDENT REVIEW REQUIRED`); committed locally (`592f497`).
- [x] **2 (Purchasing, Stock Control, Customers/Khata, Expenses & Bulk Import):** Implemented forward-only migration `0005_purchasing_stock_import_and_expenses.sql`, `SupplierPurchasingService` (Suppliers CRUD/deactivate/ledger/statement/PDF/payment, PO `DRAFT -> APPROVED -> PARTIALLY_RECEIVED -> RECEIVED` + WhatsApp, carton/pack GRN + batch/expiry + free goods + exact integer weighted-average costing without altering past `sale_lines.cost_paisa`, Supplier Returns, GRN ZPL Barcode Labels — `Scenario 12`), `StockControlService` (mandatory-reason Stock Adjustments, Stock Take `COUNTING -> REVIEW -> APPROVED` reconciling `stock.reconcileAll()` & Inventory Valuation, 30/60/90d Expiry & Reorder/Dead Stock — `Scenario 13`), expanded `CustomerService` (Khata payments + thermal receipt via `PrintQueueService`, statement PDF/WhatsApp, non-deleting deactivation preserving balance — `Scenario 14`), `ExpenseService` (expenses, recurring templates, Day Book, Simple Profit `Net Sales - COGS - Expenses`, accountant `.xlsx`/`.csv` export), `ItemImportService` (zero-dep CSV & `.xlsx` template/preview/apply/set-based O(N) atomic Undo — `Scenario 11` 10,000 rows / 300 errors / 9,700 imported & undone), 5 keyboard-first back-office screens, Playwright E2E (`backoffice-phase2.spec.ts`), [ADR-0008](./adr/0008-purchasing-khata-stock-control-and-import.md), and [2-self-review.md](./reviews/2-self-review.md) (`INDEPENDENT REVIEW REQUIRED`).

---

## Pending Owner Actions (Stopped Before `GO 3A`)

- [ ] **Push local commits on `main` to GitHub:** Owner runs `git push origin main` when ready (`0B`, `1A+1B`, `1C`, `1D`, and `2` are all committed locally with zero remote push).
- [ ] **Independent Reviews Recommended Before Pilot:**
  - Review [1D-self-review.md](./reviews/1D-self-review.md) (RBAC & encrypted backup/restore) and [2-self-review.md](./reviews/2-self-review.md) (stock ledger, weighted-average cost, supplier & khata ledgers).
  - Schedule native Urdu speaker review of `packages/i18n/src/catalog-ur.ts` (`status: "needs-review"`).
- [ ] **Preconditions for `GO 3A` (Cloud API, PostgreSQL Sync & Staging):**
  1. Install and start **Docker Desktop** (`https://www.docker.com/products/docker-desktop/`) for local PostgreSQL + Redis dev/test containers.
  2. Confirm **Staging cloud target / PostgreSQL hosting preference** (e.g., local Docker-only staging first vs. managed Postgres + object storage).

---

## Decisions

- **ADR-0001:** Architecture Decision Records in `docs/adr/NNNN-*.md`.
- **ADR-0002:** Monorepo tooling, 14-day cooldown, Blueprint 4.4 ESLint rules.
- **ADR-0003:** Pure `bigint` domain library and WCAG AA light/dark `packages/ui` tokens.
- **ADR-0004:** `node:sqlite` + Kysely driver seam (with SQLCipher swap boundary), pre-migration backup/restore, `scrypt` PIN hashing, and single-TX `finalizeBill` fault-injection tests.
- **ADR-0005:** Offline bundled `@fontsource/*` typography, ICU `packages/i18n` `needs-review` catalogs, native `<dialog>`, hardened Electron IPC & loopback bridge, migration `0002`, and `4x` throttled CPU performance instrumentation.
- **ADR-0006:** Zero-dependency ESC/POS raster/text engine, ISO Code 128B & QR encoders, USB/Serial/LAN/`FakePrinter` transports, FBR receipt compliance guard, and post-commit durable SQLite print queue.
- **ADR-0007:** Explicit RBAC permission catalog, blind cash-count shifts & immutable trigger-protected Z reports, 17 reconciled reports + zero-dep CSV/XLSX/PDF exports, and AES-256-GCM backups + Rule 14 full data export.
- **ADR-0008:** Integer weighted-average costing with frozen historical sale COGS, dual immutable party ledgers (`supplier_ledger`/`customer_ledger`), set-based O(N) bulk import + atomic Undo, and pure-integer calendar expiry math.
