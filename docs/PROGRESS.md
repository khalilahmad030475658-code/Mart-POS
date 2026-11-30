# Mart POS Platform — Progress Tracker

**Current Phase:** `1C` (Completed — proceeding automatically to `1D` per owner pre-approval)  
**Product Code Written:** `packages/domain`, `packages/ui`, `packages/i18n`, `packages/testing`, `packages/schemas`, `packages/db` (migrations `0001`–`0003`), `apps/terminal` (main services, ESC/POS raster & text receipt engine, ISO Code 128B & QR encoders, durable SQLite print queue, USB/Serial/LAN/`FakePrinter` transports, Hardware Diagnostics screen, keyboard-first Checkout Screen + Playwright acceptance & 4x throttled CPU performance tests)

---

## Done

- [x] **ONBOARD:** Aligned [AGENTS.md](../AGENTS.md) & [GEMINI.md](../GEMINI.md), 8 review skills, [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf), [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf), pushed (`052c40c`).
- [x] **0A:** Bootstrapped pnpm + Turborepo Blueprint 4.3 monorepo, Blueprint 4.4 ESLint plugin, Husky, CI + Gitleaks, [ADR-0002](./adr/0002-monorepo-tooling-and-lint-guardrails.md); committed & pushed (`4b35a4e`).
- [x] **0B:** Implemented pure `packages/domain` (`Money`, `Quantity`, `TaxCode`, `Clock`/`FakeClock`, half-up tax, largest-remainder discounts, `fast-check` property tests, PKR grouping formatters) and `packages/ui` (Blueprint 7.3–7.7 tokens, 6 components, Vite demo, WCAG AA CI check), [ADR-0003](./adr/0003-domain-money-tax-and-ui-tokens.md), [0B-self-review.md](./reviews/0B-self-review.md); committed locally (`31d8b08`).
- [x] **1A:** Implemented forward-only SQLite migration `0001_initial_shop_schema.sql`, `node:sqlite` + Kysely driver seam, automatic pre-migration backup/restore, `AuditService`, `AuthService` (`scrypt` PIN + lockout + manager approvals), `CatalogService` (multi-units, bilingual FTS5), `StockService`, `ShiftService`, single-TX `synchronous=FULL` `SalesService.finalizeBill` with 8-step fault injection + real `SIGKILL` power-cut tests, 10,000-item / 2,000-bill `seed-mart.ts`, [ADR-0004](./adr/0004-sqlite-migrations-and-finalize-transaction.md), and [1A-self-review.md](./reviews/1A-self-review.md).
- [x] **1B Deliverable 1 (`packages/i18n` & offline fonts):** Built ICU English (LTR) + Urdu (RTL) catalogs via `intl-messageformat@12.1.5` (all Urdu entries tagged `needs-review`, aligned to Appendix E), pure-math `DD/MM/YYYY` and `Asia/Karachi` shift time formatters, and locally bundled `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, and `@fontsource/noto-naskh-arabic` in `packages/ui` (zero runtime CDN/network calls).
- [x] **1B Deliverable 2 (Checkout Screen & IPC Bridge):** Implemented Blueprint `7.5` checkout layout (`1366x768`), clickable honest status pills (`Online`/`Offline`/`Syncing`, `FBR OK`/`Pending`/`Failed`), bottom function-key bar (`F1–F12`, `Ctrl+P`), always-focused scan/search field, HID scanner inter-key detection (`<= 35 ms`), `3*` quantity prefix, scale-printed EAN-13 (`20` weight / `21` price), bilingual search overlay, multi-bill hold/recall surviving full restarts (`0002_checkout_draft_meta.sql`), customer attach (`F3`) + khata limit enforcement, line & bill discounts (`F6`) with cashier cap & manager PIN approval, price override, `Cash`/`Card`/`Wallet`/`Credit`/`Split` tenders + cash rounding, post-payment Change Due panel, draft crash recovery (`Alt+R`), instant mid-bill English/Urdu RTL switching (`Alt+L`), and hardened Electron config/preload + Zod string-bigint IPC bridge.
- [x] **1B Deliverable 3 (Keyboard-Only E2E & Throttled-CPU Perf Budgets):** Verified Playwright keyboard-only (zero mouse clicks) tests for Blueprint `8.2` scenarios `1, 3, 4, 5`, EN/UR RTL mirroring + draft recovery + zero external requests, `1366x768` English & Urdu screenshots ([1b-checkout-en.png](./reviews/1b-checkout-en.png), [1b-checkout-ur.png](./reviews/1b-checkout-ur.png)), and Blueprint `1.4` budgets on a `4x` throttled CPU profile against a 50,000-item SQLite+FTS5 catalog.
- [x] **1B Governance & Docs:** Created [ADR-0005](./adr/0005-checkout-ui-i18n-and-ipc-bridge.md) and [docs/reviews/1B-self-review.md](./reviews/1B-self-review.md) (`ui-design-check` & `urdu-rtl-check`).
- [x] **1C (Receipts & Hardware):** Implemented forward-only migration `0003_print_queue_and_hardware.sql` (`print_jobs`), pure-TS Code 128B + ISO QR Code + 1-bit monochrome PNG + ESC/POS `GS v 0` raster & fast text renderer (58 mm & 80 mm), configurable presets (Generic 80mm/58mm, Epson TM-T82/T88, Xprinter XP-80T/Q200, Black Copper BC-85AC), `UsbPrinterTransport`/`SerialPrinterTransport`/`LanPrinterTransport`/`FakePrinter`, mandatory FBR `C2`/`C3` receipt compliance guard, non-blocking post-commit durable print queue (`Scenario 6`), Hardware Diagnostics UI + zero-PII support bundle, golden receipt artifacts (`1c-receipt-raster-80mm.png`, `1c-receipt-en-80mm.png`, `1c-receipt-ur-80mm.png`), [ADR-0006](./adr/0006-receipt-rendering-and-hardware-abstraction.md), and [1C-self-review.md](./reviews/1C-self-review.md).
- [x] **1D (Users, Shifts, Reports, Backup & Restore):** Implemented forward-only migration `0004_shifts_reports_and_backups.sql` (`shift_z_reports` with immutability triggers, `business_day_closures`, `backup_runs`), full Blueprint `M11` explicit permission catalog & 5 built-in roles + custom roles + PIN/password auth + server-side IPC RBAC enforcement with audit logging (`Scenario 15`), PKR-denomination blind shift close with manager variance PIN approval + immutable thermal Z reports + branch day close (`Scenario 10`), 17 reconciled local reports across all 5 Blueprint `M10` groups (`Scenario 22`) with zero-dep CSV/OOXML `.xlsx`/PDF 1.4 exports, AES-256-GCM encrypted backups + 14d/8w retention + restore drill + safety-copy restore wizard (`Scenario 20`) + Rule 14 Full Shop Data Export ZIP working in `LOCKED` mode, [ADR-0007](./adr/0007-rbac-shifts-reports-and-encrypted-backup.md), and [1D-self-review.md](./reviews/1D-self-review.md) (`INDEPENDENT REVIEW REQUIRED`).

---

## In Progress

- [ ] **Owner verification, commit & push for Phases 1A + 1B (plus pending `31d8b08`):** Run full local verification commands, commit, and push `main` to `skyveeemarketing-cell/Mart-POS`.
- [ ] **Optional Independent UI/RTL Review:** Review `1b-checkout-en.png`, `1b-checkout-ur.png`, and [1B-self-review.md](./reviews/1B-self-review.md) using `ui-design-check` and `urdu-rtl-check`; have a native Urdu speaker review `packages/i18n/src/catalog-ur.ts` (`needs-review`) before pilot launch.
- [ ] **Precondition for `GO 1C`:** Owner provides **80 mm thermal printer model** and **USB barcode scanner model** details.
- [ ] **Precondition for `GO 3A`:** Owner installs Docker Desktop manually (`https://www.docker.com/products/docker-desktop/`).

---

## Next

1. Owner verifies checks locally, reviews English/Urdu screenshots, commits, and pushes to `origin/main`.
2. Owner provides **80 mm thermal printer & USB barcode scanner model details** and issues **`GO 1C`** → Hardware, Receipts & Printing (ESC/POS + Urdu raster receipts, durable print queue, drawer kick, HID scanner hardware profile, receipt templates & reprint).

---

## Decisions

- **ADR-0001:** Architecture Decision Records in `docs/adr/NNNN-*.md`.
- **ADR-0002:** Monorepo tooling, 14-day cooldown, Blueprint 4.4 ESLint rules.
- **ADR-0003:** Pure `bigint` domain library and WCAG AA light/dark `packages/ui` tokens.
- **ADR-0004:** `node:sqlite` + Kysely driver seam (with SQLCipher swap boundary), pre-migration backup/restore, `scrypt` PIN hashing, and single-TX `finalizeBill` fault-injection tests ([0004-sqlite-migrations-and-finalize-transaction.md](./adr/0004-sqlite-migrations-and-finalize-transaction.md)).
- **ADR-0005:** Offline bundled `@fontsource/*` typography, ICU `packages/i18n` `needs-review` catalogs, native `<dialog>`, hardened Electron IPC & loopback bridge, migration `0002`, and `4x` throttled CPU performance instrumentation ([0005-checkout-ui-i18n-and-ipc-bridge.md](./adr/0005-checkout-ui-i18n-and-ipc-bridge.md)).

---

## Open Questions

1. **Hardware models for `GO 1C`:** Which exact 80 mm thermal receipt printer (e.g., Epson TM-T82/TM-T88, Xprinter XP-80T/XP-Q200, Black Copper BC-85AC) and USB barcode scanner will be connected at the pilot counter?
2. **Native Urdu speaker sign-off:** Schedule native-speaker review of `packages/i18n/src/catalog-ur.ts` (`status: "needs-review"`) before Phase 5 pilot release.
