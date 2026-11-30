-- 0005_purchasing_stock_import_and_expenses.sql
-- Forward-only additive migration for Phase 2 (Blueprint M4 bulk import, M6, M7, M8, M9, 5.2).
-- Zero table rebuilds; fully safe on empty and populated 10k-item / 2k-bill SQLite databases.

ALTER TABLE items ADD COLUMN avg_cost_paisa INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN shelf_location TEXT;
ALTER TABLE items ADD COLUMN default_supplier_id TEXT REFERENCES suppliers(id);

ALTER TABLE purchase_orders ADD COLUMN po_number TEXT;
ALTER TABLE po_lines ADD COLUMN received_milli INTEGER NOT NULL DEFAULT 0;

ALTER TABLE goods_receipts ADD COLUMN grn_number TEXT;
ALTER TABLE grn_lines ADD COLUMN free_qty_milli INTEGER NOT NULL DEFAULT 0;

CREATE TABLE supplier_returns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  return_number TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  grn_id TEXT REFERENCES goods_receipts(id),
  reason TEXT NOT NULL,
  total_paisa INTEGER NOT NULL CHECK (total_paisa >= 0),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, return_number)
);

CREATE TABLE supplier_return_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  return_id TEXT NOT NULL REFERENCES supplier_returns(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  batch_id TEXT REFERENCES batches(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0),
  line_total_paisa INTEGER NOT NULL CHECK (line_total_paisa >= 0)
);

CREATE TABLE stock_adjustment_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  adjustment_id TEXT NOT NULL REFERENCES stock_adjustments(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_id TEXT REFERENCES batches(id),
  qty_delta_milli INTEGER NOT NULL CHECK (qty_delta_milli <> 0),
  unit_cost_paisa INTEGER NOT NULL DEFAULT 0,
  note TEXT
);

CREATE TABLE recurring_expenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
  method TEXT NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  last_posted_date TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('csv', 'xlsx')),
  total_rows INTEGER NOT NULL,
  valid_rows INTEGER NOT NULL,
  error_rows INTEGER NOT NULL,
  applied_rows INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('APPLIED', 'UNDONE')),
  actor_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  undone_at TEXT
);

CREATE TABLE import_batch_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES import_batches(id),
  item_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  barcode_id TEXT NOT NULL,
  price_id TEXT NOT NULL
);
CREATE INDEX idx_import_batch_items_batch ON import_batch_items(tenant_id, batch_id);
