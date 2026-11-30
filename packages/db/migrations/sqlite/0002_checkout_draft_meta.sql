-- 0002_checkout_draft_meta.sql
-- Forward-only non-destructive SQLite migration for Phase 1B checkout draft autosave and held bills.
-- Keeps existing finalized sales immutability triggers intact (triggers apply only when OLD.status = 'FINALIZED').

ALTER TABLE sales ADD COLUMN held_at TEXT;
ALTER TABLE sales ADD COLUMN draft_meta_json TEXT;

CREATE INDEX idx_sales_held_terminal
  ON sales(tenant_id, branch_id, terminal_code, status, held_at)
  WHERE status IN ('DRAFT', 'HELD');

CREATE INDEX idx_sales_terminal_number
  ON sales(tenant_id, terminal_code, number DESC)
  WHERE status = 'FINALIZED';
