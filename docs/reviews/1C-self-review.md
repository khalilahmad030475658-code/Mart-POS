# Phase 1C Self-Review — Receipts, ESC/POS, Print Queue & Hardware Diagnostics

- **Scope:** Blueprint `M13`, `7.10`, `2.2 (C2, C3)`, `8.2 Scenario 6`, and owner-approved Generic 80 mm ESC/POS + model presets + USB HID scanner profile.
- **Migration Added:** `packages/db/migrations/sqlite/0003_print_queue_and_hardware.sql` (`print_jobs` durable queue).
- **New External Dependencies:** None (0 new npm packages; pure-TS ISO Code 128B, QR Code, 1-bit PNG via `node:zlib`, ESC/POS `GS v 0` + text mode, `node:net` TCP 9100).

## Checklist Verification

- [x] **Rule 9 / Scenario 6:** Printing and cash drawer kick execute strictly AFTER `SalesService.finalizeBill` commits. Unplugged/paper-out/offline printers leave the bill durably saved, display a calm `"Bill {number} saved. Printer problem."` banner with one-click Retry, and never block the next scan.
- [x] **Stored-Document Parity:** `buildSaleReceiptDocument` reads finalized `sales`, `sale_lines`, and `sale_payments` directly from SQLite; totals never diverge from screen or DB.
- [x] **Blueprint 2.2 (C2/C3):** Verified `fbrRequired=true` blocks `fiscal_state='NONE'`, renders explicit `OFFLINE RECEIPT - FBR REPORTING PENDING` for `OFFLINE_PENDING`, and renders `FBR Invoice No` + QR (+ `TEST / SANDBOX` badge) for `FBR_CONFIRMED`.
- [x] **Golden Artifacts Visually Inspected:**
  - `docs/reviews/1c-receipt-raster-80mm.png` (576-dot monochrome ESC/POS raster + Code 128B)
  - `docs/reviews/1c-receipt-en-80mm.png` (80 mm LTR English receipt with QR & Code 128B)
  - `docs/reviews/1c-receipt-ur-80mm.png` (80 mm RTL Urdu receipt with bundled `Noto Naskh Arabic` HarfBuzz shaping)
- [x] **Zero-PII Support Bundle:** Verified `generateSupportBundle()` contains `includesSalesOrCustomerData: false` and excludes customer names, phones, and invoice numbers.
- [x] **All Phase 0A/0B/1A/1B/1C gates & 4x throttled CPU budgets remain 100% green.**
