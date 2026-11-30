-- 0001_initial_shop_schema.sql
-- Hand-written forward-only SQLite migration for Mart POS Platform (Blueprint 5.1 & 5.2).
-- Money columns use integer paisa (_paisa). Quantity columns use integer milli-units (_milli).
-- Finalized sales, closed shifts, stock_movements, ledgers, and audit_log are immutable.

-- ============================================================================
-- Users, Roles & Explicit Permissions
-- ============================================================================
CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, name)
);

CREATE TABLE role_permissions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  permission TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, role_id, permission)
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT,
  name TEXT NOT NULL,
  login TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  password_hash TEXT,
  role_id TEXT NOT NULL REFERENCES roles(id),
  failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, login)
);

-- ============================================================================
-- Catalog, Units, Barcodes, Prices & Tax Codes
-- ============================================================================
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, name)
);

CREATE TABLE tax_codes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  rate_bp INTEGER NOT NULL CHECK (rate_bp >= 0 AND rate_bp <= 10000),
  kind TEXT NOT NULL CHECK (kind IN ('standard', 'reduced', 'exempt', 'zero_rated', 'retail_price')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  flags_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_tax_codes_lookup ON tax_codes(tenant_id, code, effective_from);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_ur TEXT NOT NULL DEFAULT '',
  receipt_name TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  brand_id TEXT REFERENCES brands(id),
  base_unit TEXT NOT NULL,
  tax_code TEXT NOT NULL,
  price_includes_tax INTEGER NOT NULL DEFAULT 1,
  track_batch INTEGER NOT NULL DEFAULT 0,
  is_weighed INTEGER NOT NULL DEFAULT 0,
  reorder_level_milli INTEGER NOT NULL DEFAULT 0,
  classification_code TEXT,
  needs_review INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, code)
);
CREATE INDEX idx_items_tenant_active ON items(tenant_id, active);

CREATE TABLE item_units (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_name TEXT NOT NULL,
  factor_to_base_milli INTEGER NOT NULL CHECK (factor_to_base_milli > 0),
  is_base INTEGER NOT NULL DEFAULT 0,
  price_override_paisa INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, item_id, unit_name)
);
CREATE UNIQUE INDEX idx_item_units_single_base ON item_units(tenant_id, item_id) WHERE is_base = 1;

CREATE TABLE item_barcodes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  barcode TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, barcode)
);
CREATE INDEX idx_item_barcodes_item ON item_barcodes(tenant_id, item_id);

CREATE TABLE item_prices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  price_list TEXT NOT NULL DEFAULT 'default',
  price_paisa INTEGER NOT NULL CHECK (price_paisa >= 0),
  effective_from TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_item_prices_lookup ON item_prices(tenant_id, item_id, unit_id, price_list, effective_from DESC);

-- Bilingual FTS5 index for <100ms search across 50,000 items (English, Urdu, code, barcodes)
CREATE VIRTUAL TABLE items_fts USING fts5(
  item_id UNINDEXED,
  tenant_id UNINDEXED,
  code,
  barcodes,
  name_en,
  name_ur,
  tokenize = 'unicode61 remove_diacritics 0'
);

-- ============================================================================
-- Parties, Batches & Settings
-- ============================================================================
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  customer_group TEXT NOT NULL DEFAULT 'default',
  credit_limit_paisa INTEGER NOT NULL DEFAULT 0,
  tax_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX idx_customers_phone ON customers(tenant_id, phone) WHERE phone IS NOT NULL;

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  terms_days INTEGER NOT NULL DEFAULT 0,
  tax_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_no TEXT NOT NULL,
  expiry_date TEXT,
  cost_paisa INTEGER NOT NULL CHECK (cost_paisa >= 0),
  received_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, branch_id, item_id, batch_no)
);

CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('tenant', 'branch', 'terminal')),
  scope_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, scope, scope_id, key)
);

-- ============================================================================
-- Shifts & Cash Movements
-- ============================================================================
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  cashier_id TEXT NOT NULL REFERENCES users(id),
  business_date TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  opening_float_paisa INTEGER NOT NULL CHECK (opening_float_paisa >= 0),
  counted_cash_paisa INTEGER,
  expected_cash_paisa INTEGER,
  variance_paisa INTEGER,
  approved_by TEXT REFERENCES users(id),
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSING', 'CLOSED')),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_shifts_one_open_per_terminal
  ON shifts(tenant_id, branch_id, terminal_code)
  WHERE status IN ('OPEN', 'CLOSING');

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  kind TEXT NOT NULL CHECK (kind IN ('in', 'out', 'drop', 'payout')),
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cash_movements_shift ON cash_movements(tenant_id, shift_id);

-- ============================================================================
-- Sales, Lines, Payments & Returns
-- ============================================================================
CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  number TEXT,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  cashier_id TEXT NOT NULL REFERENCES users(id),
  customer_id TEXT REFERENCES customers(id),
  subtotal_paisa INTEGER NOT NULL,
  discount_paisa INTEGER NOT NULL,
  tax_paisa INTEGER NOT NULL,
  rounding_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'HELD', 'VOIDED_DRAFT', 'FINALIZED')),
  fiscal_state TEXT NOT NULL CHECK (fiscal_state IN ('NONE', 'FBR_PENDING', 'FBR_RETRY', 'FBR_CONFIRMED', 'FBR_REJECTED', 'OFFLINE_PENDING')),
  fiscal_number TEXT,
  device_time TEXT NOT NULL,
  business_date TEXT NOT NULL,
  prev_hash TEXT,
  hash TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, draft_id)
);
CREATE UNIQUE INDEX idx_sales_number_unique ON sales(tenant_id, number) WHERE number IS NOT NULL;
CREATE INDEX idx_sales_shift ON sales(tenant_id, shift_id, status);
CREATE INDEX idx_sales_terminal_chain ON sales(tenant_id, terminal_code, created_at);

CREATE TABLE sale_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  line_no INTEGER NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  batch_id TEXT REFERENCES batches(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_price_paisa INTEGER NOT NULL CHECK (unit_price_paisa >= 0),
  discount_paisa INTEGER NOT NULL CHECK (discount_paisa >= 0),
  tax_code TEXT NOT NULL,
  rate_bp INTEGER NOT NULL CHECK (rate_bp >= 0),
  tax_paisa INTEGER NOT NULL CHECK (tax_paisa >= 0),
  line_total_paisa INTEGER NOT NULL CHECK (line_total_paisa >= 0),
  cost_paisa INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sale_lines_sale ON sale_lines(tenant_id, sale_id);

CREATE TABLE sale_payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'credit', 'other')),
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa >= 0),
  reference TEXT,
  tendered_paisa INTEGER NOT NULL CHECK (tendered_paisa >= 0),
  change_paisa INTEGER NOT NULL CHECK (change_paisa >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sale_payments_sale ON sale_payments(tenant_id, sale_id);

CREATE TABLE returns (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  original_sale_id TEXT REFERENCES sales(id),
  reason TEXT NOT NULL,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('cash', 'credit', 'exchange')),
  total_paisa INTEGER NOT NULL,
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, number)
);

CREATE TABLE return_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  return_id TEXT NOT NULL REFERENCES returns(id),
  original_sale_line_id TEXT REFERENCES sale_lines(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  batch_id TEXT REFERENCES batches(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa >= 0),
  disposition TEXT NOT NULL CHECK (disposition IN ('restock', 'damaged', 'return_to_supplier'))
);

-- ============================================================================
-- Immutable Stock Ledger & Projection
-- ============================================================================
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_id TEXT REFERENCES batches(id),
  batch_key TEXT NOT NULL DEFAULT '',
  qty_delta_milli INTEGER NOT NULL CHECK (qty_delta_milli <> 0),
  reason TEXT NOT NULL CHECK (reason IN ('sale', 'return', 'purchase_receipt', 'adjustment', 'damage', 'transfer_out', 'transfer_in', 'stock_take')),
  source_doc_type TEXT NOT NULL,
  source_doc_id TEXT NOT NULL,
  cost_paisa INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_stock_movements_item ON stock_movements(tenant_id, branch_id, item_id, batch_key);

CREATE TABLE stock_levels (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_id TEXT REFERENCES batches(id),
  batch_key TEXT NOT NULL DEFAULT '',
  on_hand_milli INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, branch_id, item_id, batch_key)
);

-- ============================================================================
-- Purchasing, Adjustments, Stock Takes, Transfers, Ledgers & Expenses (Blueprint 5.2)
-- ============================================================================
CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')),
  expected_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE po_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  ordered_milli INTEGER NOT NULL CHECK (ordered_milli > 0),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0)
);

CREATE TABLE goods_receipts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  supplier_invoice_no TEXT NOT NULL,
  po_id TEXT REFERENCES purchase_orders(id),
  total_paisa INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE grn_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  grn_id TEXT NOT NULL REFERENCES goods_receipts(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  unit_id TEXT NOT NULL REFERENCES item_units(id),
  batch_id TEXT REFERENCES batches(id),
  received_milli INTEGER NOT NULL CHECK (received_milli > 0),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0)
);

CREATE TABLE stock_adjustments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE stock_takes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PLANNED', 'COUNTING', 'REVIEW', 'APPROVED', 'CANCELLED')),
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE stock_take_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  stock_take_id TEXT NOT NULL REFERENCES stock_takes(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_id TEXT REFERENCES batches(id),
  counted_milli INTEGER NOT NULL,
  system_milli INTEGER NOT NULL,
  variance_milli INTEGER NOT NULL
);

CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  from_branch_id TEXT NOT NULL,
  to_branch_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'SENT', 'RECEIVED')),
  created_at TEXT NOT NULL
);

CREATE TABLE customer_ledger (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  debit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
  credit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
  source_doc_type TEXT NOT NULL,
  source_doc_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_customer_ledger_party ON customer_ledger(tenant_id, customer_id, created_at);

CREATE TABLE supplier_ledger (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  debit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
  credit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
  source_doc_type TEXT NOT NULL,
  source_doc_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_supplier_ledger_party ON supplier_ledger(tenant_id, supplier_id, created_at);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  shift_id TEXT REFERENCES shifts(id),
  category TEXT NOT NULL,
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
  method TEXT NOT NULL,
  note TEXT,
  business_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE fiscal_submissions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_doc_type TEXT NOT NULL,
  source_doc_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT,
  status TEXT NOT NULL,
  next_retry_at TEXT,
  created_at TEXT NOT NULL
);

-- ============================================================================
-- Gap-Free Sequences, Append-Only Audit Log & Sync Outbox
-- ============================================================================
CREATE TABLE document_sequences (
  tenant_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  series TEXT NOT NULL,
  year_month TEXT NOT NULL,
  last_number INTEGER NOT NULL CHECK (last_number >= 0),
  PRIMARY KEY (tenant_id, terminal_code, series, year_month)
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  approver_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_log_created ON audit_log(tenant_id, created_at DESC);

CREATE TABLE outbox (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  acked_at TEXT
);
CREATE INDEX idx_outbox_unacked ON outbox(tenant_id, created_at) WHERE acked_at IS NULL;

-- ============================================================================
-- Immutability Triggers (AGENTS.md Rule 3, 4 & Blueprint 5.2)
-- ============================================================================
CREATE TRIGGER trg_sales_immutable_update
BEFORE UPDATE ON sales
WHEN OLD.status = 'FINALIZED'
  AND (
    NEW.id <> OLD.id
    OR NEW.draft_id <> OLD.draft_id
    OR NEW.number IS NOT OLD.number
    OR NEW.subtotal_paisa <> OLD.subtotal_paisa
    OR NEW.discount_paisa <> OLD.discount_paisa
    OR NEW.tax_paisa <> OLD.tax_paisa
    OR NEW.rounding_paisa <> OLD.rounding_paisa
    OR NEW.total_paisa <> OLD.total_paisa
    OR NEW.status <> OLD.status
    OR NEW.prev_hash IS NOT OLD.prev_hash
    OR NEW.hash IS NOT OLD.hash
    OR NEW.device_time <> OLD.device_time
    OR NEW.business_date <> OLD.business_date
  )
BEGIN
  SELECT RAISE(ABORT, 'Finalized sales are immutable.');
END;

CREATE TRIGGER trg_sales_immutable_delete
BEFORE DELETE ON sales
WHEN OLD.status = 'FINALIZED'
BEGIN
  SELECT RAISE(ABORT, 'Finalized sales cannot be deleted.');
END;

CREATE TRIGGER trg_shifts_immutable_update
BEFORE UPDATE ON shifts
WHEN OLD.status = 'CLOSED'
BEGIN
  SELECT RAISE(ABORT, 'Closed shifts are immutable.');
END;

CREATE TRIGGER trg_shifts_immutable_delete
BEFORE DELETE ON shifts
WHEN OLD.status = 'CLOSED'
BEGIN
  SELECT RAISE(ABORT, 'Closed shifts cannot be deleted.');
END;

CREATE TRIGGER trg_stock_movements_no_update
BEFORE UPDATE ON stock_movements
BEGIN
  SELECT RAISE(ABORT, 'Stock movements are immutable.');
END;

CREATE TRIGGER trg_stock_movements_no_delete
BEFORE DELETE ON stock_movements
BEGIN
  SELECT RAISE(ABORT, 'Stock movements cannot be deleted.');
END;

CREATE TRIGGER trg_audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'Audit log entries are append-only.');
END;

CREATE TRIGGER trg_audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'Audit log entries cannot be deleted.');
END;

CREATE TRIGGER trg_customer_ledger_no_update
BEFORE UPDATE ON customer_ledger
BEGIN
  SELECT RAISE(ABORT, 'Customer ledger entries are immutable.');
END;

CREATE TRIGGER trg_customer_ledger_no_delete
BEFORE DELETE ON customer_ledger
BEGIN
  SELECT RAISE(ABORT, 'Customer ledger entries cannot be deleted.');
END;

CREATE TRIGGER trg_supplier_ledger_no_update
BEFORE UPDATE ON supplier_ledger
BEGIN
  SELECT RAISE(ABORT, 'Supplier ledger entries are immutable.');
END;

CREATE TRIGGER trg_supplier_ledger_no_delete
BEFORE DELETE ON supplier_ledger
BEGIN
  SELECT RAISE(ABORT, 'Supplier ledger entries cannot be deleted.');
END;
