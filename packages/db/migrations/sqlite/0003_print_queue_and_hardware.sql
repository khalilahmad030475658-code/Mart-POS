-- 0003_print_queue_and_hardware.sql
-- Forward-only migration for Phase 1C durable print queue and hardware diagnostics (Blueprint M13 & 8.2 Scenario 6).
-- Print jobs live strictly outside finalizeBill transactions so printer failures never block billing.

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  terminal_code TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('sale', 'z_report', 'x_report', 'test', 'label', 'customer_payment')),
  doc_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  render_mode TEXT NOT NULL CHECK (render_mode IN ('raster', 'text')),
  paper_width_mm INTEGER NOT NULL CHECK (paper_width_mm IN (58, 80)),
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 1 AND copies <= 5),
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'bilingual')),
  open_drawer INTEGER NOT NULL DEFAULT 0 CHECK (open_drawer IN (0, 1)),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'PRINTING', 'PRINTED', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code TEXT,
  last_error TEXT,
  next_retry_at TEXT,
  printed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_print_jobs_queue
  ON print_jobs(tenant_id, branch_id, terminal_code, status, created_at DESC);

CREATE INDEX idx_print_jobs_doc
  ON print_jobs(tenant_id, doc_type, doc_id);
