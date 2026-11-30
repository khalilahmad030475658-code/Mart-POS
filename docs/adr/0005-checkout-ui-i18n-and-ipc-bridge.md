# ADR 0005: Checkout UI Architecture, Offline Bundled Fonts, ICU i18n, and Typed IPC Bridge

- **Date:** 2026-11-30
- **Status:** Accepted
- **Deciders:** Product Owner / Developer, Lead Engineer

## Context

Phase 1B delivers the cashier Checkout Screen (`apps/terminal`), the bilingual ICU internationalization package (`packages/i18n`), offline bundled typography (`packages/ui`), SQLite draft/hold persistence metadata (`0002_checkout_draft_meta.sql`), and keyboard-only Playwright acceptance and throttled-CPU performance suites (`Blueprint M1, 1.4, 7.1–7.9, 8.2 scenarios 1, 3, 4, 5`).

The checkout counter runs fully offline on low-end Windows PCs (Core i3, 4 GB RAM, `1366x768` up to `150%` scaling), requires instant English (LTR) / Urdu (RTL) switching mid-bill without losing line items, forbids floating-point money math and remote CDNs, and enforces strict Electron process isolation (`AGENTS.md` Rule 13).

## Decision

1. **Offline Bundled Fonts (`packages/ui/src/fonts.css`):**
   - Bundle `@fontsource/ibm-plex-sans@5.3.0`, `@fontsource/ibm-plex-mono@5.3.0`, and `@fontsource/noto-naskh-arabic@5.3.0` (published `2026-07-19`) directly into Vite's static output (`dist/renderer/assets/*.woff2`).
   - Zero Google Fonts links or external CDN requests at runtime (verified by Playwright network listener asserting zero non-loopback requests).

2. **ICU Message Catalogs & Instant EN/UR RTL Mirroring (`packages/i18n`):**
   - Use `intl-messageformat@12.1.5` (`2026-11-08`) with typed English (`catalog-en.ts`) and Urdu (`catalog-ur.ts`) catalogs aligned to Blueprint Appendix E.
   - Every machine-drafted Urdu entry carries `status: "needs-review"` enforced by automated unit tests until native-speaker sign-off before pilot launch.
   - Switching language (`Alt+L` or header button) updates `<html lang dir>` only; Zustand cart lines remain untouched. All layout CSS uses logical properties (`inline-start`/`inline-end`, `block-start`/`block-end`), while numbers, currency amounts, barcodes, and keyboard shortcuts stay LTR (`<bdi dir="ltr">` / `dir="ltr"`).
   - Business date (`DD/MM/YYYY`) and `Asia/Karachi` shift time formatting use pure integer UTC arithmetic (zero `new Date()` or `Date.now()`).

3. **Native HTML `<dialog>` & Memoized Checkout Layout (`packages/ui`, `apps/terminal`):**
   - Upgraded `packages/ui/src/components/Dialog.tsx` to native `<dialog>` via `showModal()` with `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, `<h1>` modal headings, omitted redundant `role="dialog"` / `aria-modal`, and `onCloseRef` stabilization so parent updates never reopen dialogs or disrupt focus.
   - Checkout mounts modal dialogs strictly on demand, memoizes `TopBar`, `FunctionKeyBar`, `ScanAndCatalogPane`, `QuickItemsGrid`, `BillPane`, and `BillLineRow`, uses `table-layout: fixed` + `border-collapse: separate` + `contain: layout style paint` on the bill scroll container, and caches immutable per-line domain totals via `WeakMap` for O(1) incremental rendering on 200+ line bills.

4. **Hardened Electron IPC & Shared Loopback Bridge (`apps/terminal`):**
   - `electron-main.ts` enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP (`default-src 'self'`), and blocks unapproved external navigation/popups.
   - `shared/ipc.ts` defines strict Zod request schemas and string-encoded `bigint` wire contracts (`bigintToWire` / `bigintFromWire`) so paisa and milli-units never touch JSON `Number`.
   - `CheckoutController` backs both Electron `ipcMain` (`preload/index.ts`) and `local-bridge-server.ts` (`127.0.0.1` loopback HTTP-RPC with `Access-Control-Max-Age: 86400`) so Vite dev and Playwright E2E/performance tests execute against the exact same real `node:sqlite` Phase 1A services.

5. **Forward-Only Migration `0002`, Coalesced Draft Autosave & Out-of-Order Hash Chain:**
   - Added `packages/db/migrations/sqlite/0002_checkout_draft_meta.sql` (`held_at`, `draft_meta_json`, partial index on `DRAFT`/`HELD`) so unfinished drafts and multiple held bills survive crashes and full process restarts.
   - Updated `SalesService` hash-chain queries to `ORDER BY number DESC/ASC` (`{terminal}-{yymm}-{6-digit seq}`) so held bills recalled and finalized out of creation order keep a strictly valid linear hash chain.
   - Coalesced background `saveDraft` writes in `checkout-store.ts` to the latest snapshot (`500 ms` idle debounce, cancelled on scan submit/finalize and awaited before hold) so rapid scans and 200-line bills never queue SQLite `fsync` writes that block barcode lookups or search.

6. **Throttled-CPU Performance Verification (`Blueprint 1.4`):**
   - Playwright `e2e/performance-budgets.spec.ts` seeds **50,000 active items** into SQLite+FTS5 (with `ANALYZE` and WAL checkpoint), applies Chrome DevTools standard **`4x` CPU throttling** (`Emulation.setCPUThrottlingRate: { rate: 4 }`, configurable via `MART_POS_CPU_THROTTLE`; verified on a 2-core `Intel Core i3-6100U @ 2.30 GHz` host), and measures in-page Event-to-Next-Paint (`keydown`/`input` -> `MutationObserver` -> `requestAnimationFrame`) without Playwright polling jitter against strict Blueprint 1.4 budgets (`< 80 ms` scan p95, `< 100 ms` 50k search p95, `< 300 ms` durable finalize p95, `< 80 ms` p95 on a 200+ line bill).

7. **Pinned Phase 1B Dependencies (`>= 14 days` Old as of `2026-11-30`):**
   - `intl-messageformat@12.1.5` (`2026-11-08`): ICU message & plural formatting for `packages/i18n` (Blueprint 7.8).
   - `@fontsource/ibm-plex-sans@5.3.0` (`2026-07-19`): Offline bundled Latin UI sans font (Blueprint 7.3).
   - `@fontsource/ibm-plex-mono@5.3.0` (`2026-07-19`): Offline bundled monospace font for barcodes/shortcuts (Blueprint 7.3).
   - `@fontsource/noto-naskh-arabic@5.3.0` (`2026-07-19`): Offline bundled Urdu Naskh font (Blueprint 7.3).
   - `zustand@5.1.0` (`2026-11-06`): Minimal reactive checkout state store for `apps/terminal` (Blueprint 4.2).
   - `@playwright/test@1.65.1` (`2026-11-13`): Keyboard-only E2E acceptance and throttled-CPU performance tests (Blueprint 4.2, 8.2).

## Consequences

- Counter billing operates 100% offline with locally bundled Latin and Urdu fonts and instant mid-bill LTR/RTL switching.
- Electron preload and local test bridge share identical Zod-validated string-bigint IPC contracts over real `node:sqlite` services.
- All Blueprint 8.2 checkout scenarios (`1, 3, 4, 5`) and Blueprint 1.4 performance budgets are verified automatically without mouse clicks or mocked backends.
