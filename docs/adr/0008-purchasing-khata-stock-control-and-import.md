# ADR-0008: Purchasing, Stock Control, Dual Party Ledgers, Expenses & Atomic Bulk Item Import

- **Status:** Accepted
- **Date:** 2026-11-30
- **Phase:** `2` (Blueprint `M4` bulk import, `M6`, `M7`, `M8`, `M9`, `5.2`, `8.2 Scenarios 11–14`)

## Context

Pakistani marts require reliable day-to-day back-office operations completely offline on the shop terminal without compromising accounting accuracy, stock ledger reconciliation, or checkout speed:

1. **Bulk Catalog Import & Undo (`M4` / Scenario 11):** Shops onboard 10,000+ SKUs from supplier CSV/Excel spreadsheets containing messy rows (missing names, bad tax codes, negative prices, duplicate barcodes) and need an exact preview of every error plus a safe one-click undo if an import goes wrong.
2. **Purchasing & Goods Receiving (`M6` & `M7` / Scenario 12):** Marts purchase in cartons/packs (`factor_to_base_milli`), receive free goods schemes, track batch numbers and expiry dates, return damaged stock to suppliers, pay suppliers, and require exact weighted-average item costing that **never mutates historical COGS on already-finalized sales**.
3. **Stock Control (`M6` / Scenario 13):** Stock adjustments (with mandatory reason codes), Stock Takes (`COUNTING -> REVIEW -> APPROVED`), and 30/60/90-day expiry alerts must keep `stock_levels` 100% reconciled against immutable `stock_movements`.
4. **Customers / Khata (`M8` / Scenario 14):** Credit sales, manager PIN limit overrides, partial khata payments with thermal receipts, WhatsApp/PDF statements, and non-deleting deactivation (preserving balances forever).
5. **Expenses & Day Book (`M9`):** Ad-hoc & recurring expenses, unified Day Book cash flows, Simple Profit (`Net Sales - COGS - Expenses`), and accountant `.xlsx` / `.csv` exports.

## Decisions

### 1. Forward-Only Additive Migration `0005_purchasing_stock_import_and_expenses.sql`

- Adds `items.avg_cost_paisa`, `items.shelf_location`, `items.default_supplier_id`, `purchase_orders.po_number`, `po_lines.received_milli`, `goods_receipts.grn_number`, `grn_lines.free_qty_milli`.
- Adds `supplier_returns`, `supplier_return_lines`, `stock_adjustment_lines`, `recurring_expenses`, `import_batches`, and `import_batch_items` (deliberately without a hard FK on `import_batch_items.item_id` so undo can delete unreferenced newly-imported items while preserving the batch manifest for audit history).

### 2. Integer Weighted-Average Costing & Frozen Sale COGS

- On every `receiveGoods` line inside ONE SQLite transaction:
  - Converts paid & free quantities to base milli-units strictly via `Quantity.convertToBase(factor_to_base_milli)`.
  - Computes effective base cost (`divRoundHalfUp(lineTotalPaisa * 1000n, totalBaseQtyMilli)`).
  - Computes new weighted-average `items.avg_cost_paisa` using exact `bigint` arithmetic (`divRoundHalfUp((existingValue + lineTotalPaisa) * 1000n, existingQtyMilli + totalBaseQtyMilli)`).
- `SalesService.finalizeBill` snapshots `items.avg_cost_paisa` into `sale_lines.cost_paisa` and `stock_movements.cost_paisa` at finalization time; subsequent GRNs update ONLY `items.avg_cost_paisa`, NEVER historical `sale_lines.cost_paisa`.
- `ReportsService.inventoryValuation` uses `items.avg_cost_paisa` (with fallback to latest movement cost) so Inventory Valuation reconciles directly against `stock_levels` and `avg_cost_paisa`.

### 3. Dual Immutable Party Ledgers (`supplier_ledger` & `customer_ledger`)

- Supplier payable balance is always `SUM(credit_paisa - debit_paisa)` (`goods_receipt` credits; `supplier_return` and `payment` debit).
- Customer khata receivable balance is always `SUM(debit_paisa - credit_paisa)` (`credit_sale` debits; `payment` credits).
- Neither suppliers nor customers are ever deleted; deactivation sets `active = 0` while preserving exact balances and statement history.
- Customer khata payments enqueue a `customer_payment` thermal receipt through Phase 1C `PrintQueueService` strictly post-commit (so printer outages never roll back a committed payment).

### 4. Set-Based O(N) Bulk Import & Atomic Undo (Zero New Dependencies)

- Reuses our zero-dependency RFC-4180 CSV parser and pure-TS OOXML `.xlsx` parser/writer (`apps/terminal/src/main/exports/tabular-export.ts`), with pure string-to-`bigint` parsing (`parseRupeesStringToPaisa` and `parseQtyStringToMilli`, zero float math).
- `applyImportBatch` inserts all valid rows (e.g., 9,700 valid rows out of 10,000) in **ONE single SQLite transaction** using prepared statements.
- `undoImportBatch` executes **set-based O(N) SQL deletes** (1 single scan on `items_fts` instead of N unindexed virtual-table scans) so undoing 9,700 items completes in ~1 second; any item already referenced by `sale_lines`, `stock_movements`, or `grn_lines` safely falls back to `active = 0` to preserve foreign-key integrity.

### 5. Pure Integer Calendar Math for Expiry Buckets

- To comply strictly with `mart-pos/no-direct-date` (AGENTS.md Rule 5), 30/60/90-day expiry bucket math uses Howard Hinnant's civil-calendar integer day algorithm (`isoDateToEpochDay`) with zero `Date` calls.

## Consequences

- **Positive:** Zero new npm dependencies added across Phases `1C`, `1D`, and `2`; 10,000-row import + undo executes in ~8.4s end-to-end on HDD; stock reconciliation (`stock.reconcileAll()`) remains empty across all purchasing, return, adjustment, and stock take workflows; every IPC route is Zod-validated and server-side RBAC-enforced.
- **Follow-up:** Stock & party ledger accounting invariants should be verified by an independent reviewer per `docs/reviews/2-self-review.md` before pilot launch.
