-- 0004_shifts_reports_and_backups.sql
-- Forward-only migration for Phase 1D (Blueprint M3, M10, M11, M15, 3.6 & 8.2 Scenarios 10, 15, 20).
-- Adds immutable Z reports (with SQLite immutability triggers), branch business-day closures,
-- and encrypted backup history tracking.

CREATE TABLE shift_z_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  z_number TEXT NOT NULL,
  business_date TEXT NOT NULL,
  cashier_id TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT NOT NULL REFERENCES users(id),
  opening_float_paisa INTEGER NOT NULL CHECK (opening_float_paisa >= 0),
  cash_sales_paisa INTEGER NOT NULL DEFAULT 0,
  card_sales_paisa INTEGER NOT NULL DEFAULT 0,
  wallet_sales_paisa INTEGER NOT NULL DEFAULT 0,
  credit_sales_paisa INTEGER NOT NULL DEFAULT 0,
  other_sales_paisa INTEGER NOT NULL DEFAULT 0,
  gross_sales_paisa INTEGER NOT NULL DEFAULT 0,
  discount_total_paisa INTEGER NOT NULL DEFAULT 0,
  tax_total_paisa INTEGER NOT NULL DEFAULT 0,
  returns_total_paisa INTEGER NOT NULL DEFAULT 0,
  net_sales_paisa INTEGER NOT NULL DEFAULT 0,
  cash_in_paisa INTEGER NOT NULL DEFAULT 0,
  cash_out_paisa INTEGER NOT NULL DEFAULT 0,
  expected_cash_paisa INTEGER NOT NULL,
  counted_cash_paisa INTEGER NOT NULL,
  variance_paisa INTEGER NOT NULL,
  denominations_json TEXT NOT NULL DEFAULT '{}',
  sale_count INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  report_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, shift_id),
  UNIQUE (tenant_id, z_number)
);
CREATE INDEX idx_shift_z_reports_date ON shift_z_reports(tenant_id, branch_id, business_date DESC);

CREATE TRIGGER trg_shift_z_reports_immutable_update
BEFORE UPDATE ON shift_z_reports
BEGIN
  SELECT RAISE(ABORT, 'Z reports are immutable.');
END;

CREATE TRIGGER trg_shift_z_reports_immutable_delete
BEFORE DELETE ON shift_z_reports
BEGIN
  SELECT RAISE(ABORT, 'Z reports cannot be deleted.');
END;

CREATE TABLE business_day_closures (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  closed_by TEXT NOT NULL REFERENCES users(id),
  z_report_count INTEGER NOT NULL DEFAULT 0,
  total_sales_paisa INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, branch_id, business_date)
);

CREATE TABLE backup_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('manual', 'shift_close', 'scheduled')),
  file_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  encrypted INTEGER NOT NULL DEFAULT 1 CHECK (encrypted IN (0, 1)),
  integrity_status TEXT NOT NULL,
  restore_drill_ok INTEGER NOT NULL DEFAULT 0 CHECK (restore_drill_ok IN (0, 1)),
  retention_tier TEXT NOT NULL DEFAULT 'daily' CHECK (retention_tier IN ('daily', 'weekly')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_backup_runs_created ON backup_runs(tenant_id, created_at DESC);
