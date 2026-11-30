# Phase 2 Self-Review — Purchasing, Stock Control, Khata Ledgers, Expenses & Bulk Import

- **Scope:** Migration `0005_purchasing_stock_import_and_expenses.sql`, `SupplierPurchasingService`, `StockControlService`, expanded `CustomerService`, `ExpenseService`, `ItemImportService`, `SalesService` COGS snapshotting, `ReportsService` weighted-average valuation, server-side RBAC IPC channels, 5 keyboard-first back-office screens (`PurchasingView`, `StockControlView`, `CustomersKhataView`, `ExpensesDayBookView`, `ItemImportView`), bilingual EN/UR i18n keys, `phase-2.test.ts` (Scenarios 11–14), and `backoffice-phase2.spec.ts`.
- **Status:** **INDEPENDENT REVIEW REQUIRED** (Blueprint Sec. 4.1 / Playbook Sec. 1.2 — Stock ledger, weighted-average costing, supplier payables ledger, and customer khata ledger invariants).

## Invariant Checklist

| Invariant / Rule                                                        | Verification                                                                                                                                                           | Status |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Integer `bigint` paisa & milli-units everywhere (zero float money math) | `parseRupeesStringToPaisa`, `computeLineValue`, `divRoundHalfUp`; ESLint `mart-pos/no-float-money` 0 errors                                                            | PASS   |
| No direct `Date` calls (`Clock` only)                                   | Pure integer `isoDateToEpochDay` for 30/60/90d expiry & dead stock; ESLint `mart-pos/no-direct-date` 0 errors                                                          | PASS   |
| Weighted-average cost never mutates historical `sale_lines.cost_paisa`  | Verified in `phase-2.test.ts` Scenario 12 (`readPastSaleCost()` exact match before & after carton GRN)                                                                 | PASS   |
| `stock_levels` 100% reconciled with immutable `stock_movements`         | `stock.reconcileAll()` returns `[]` after GRNs, free goods, supplier returns, damage adjustments, and stock take approvals                                             | PASS   |
| Suppliers & customers never deleted; deactivation preserves balances    | `deactivateSupplier` / `deactivateCustomer` set `active = 0`; Scenario 14 verifies inactive customer retains exact Rs 200 khata balance                                | PASS   |
| Customer payment receipt prints post-commit without reversing payment   | `customers:recordPayment` commits ledger + audit + outbox first, then enqueues `customer_payment` receipt via `PrintQueueService`                                      | PASS   |
| Bulk import 10k rows + 300 errors + atomic Undo                         | Scenario 11 verifies exact 300 errors detected, 9,700 rows inserted atomically, FTS searchable, and set-based O(N) Undo removes all 9,700 cleanly + `.xlsx` round-trip | PASS   |
| Server-side RBAC enforced on every Phase 2 IPC channel                  | Every `purchasing:*`, `stock:*`, `customers:*`, `expenses:*`, `import:*` handler calls `auth.requirePermission(...)` and logs `PERMISSION_DENIED`                      | PASS   |
| Zero new external dependencies                                          | Reused zero-dep CSV/OOXML `.xlsx`/PDF 1.4 module & Node built-ins                                                                                                      | PASS   |
| Modern Web Guidance & Design System compliance                          | Scrollable `.bo-table-wrapper` (`tabIndex={0}`, `role="region"`, `aria-labelledby`), `:user-invalid`, `@mart-pos/ui` tokens & logical CSS only                         | PASS   |

## Items Flagged for Independent Reviewer

1. **Weighted-Average Cost Edge Case (Negative/Zero On-Hand):** When `existingQtyMilli <= 0n` or `existingAvgCostPaisa <= 0n` during a GRN, `SupplierPurchasingService.receiveGoods` resets `avg_cost_paisa` to the new GRN's effective base unit cost (`lineTotalPaisa * 1000n / totalBaseQtyMilli`). Confirm this matches the pilot shop's accountant expectation when receiving stock into a negative-stock SKU.
2. **Stock Take Batch Scope:** `createStockTake` snapshots total item on-hand across batches and posts variance movements to the item's default bucket (`batch_id = NULL`, `batch_key = ''`) so total item stock and `stock.reconcileAll()` stay 100% exact. Confirm whether per-batch physical counting is needed before Phase 4/5.
3. **Native Urdu Review:** New Phase 2 UI labels in `packages/i18n/src/catalog-ur.ts` are tagged `status: "needs-review"` and require native-speaker verification before pilot launch.
