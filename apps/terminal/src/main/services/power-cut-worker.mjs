/**
 * Child-process power-cut simulator for finalize-atomicity.test.ts.
 * Spawns a real OS process executing synchronous=FULL SQLite writes so the parent test
 * can terminate it with SIGKILL either mid-transaction (before COMMIT) or right after COMMIT.
 */
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const [, , mode, dbPath, shiftId, cashierId, itemId, unitId] = process.argv;

if (!mode || !dbPath || !shiftId || !cashierId || !itemId || !unitId) {
  console.error("Missing required arguments for power-cut worker.");
  process.exit(2);
}

const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = FULL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 5000;");

const nowIso = "2026-11-30T05:05:00.000Z";
const businessDate = "2026-11-30";
const saleId =
  mode === "mid-tx"
    ? "019ab123-0000-7000-8000-000000000001"
    : "019ab123-0000-7000-8000-000000000002";
const draftId = mode === "mid-tx" ? "draft-powercut-mid" : "draft-powercut-commit";
const billNumber = "T01-2611-000001";
const hash = createHash("sha256").update(`GENESIS|${saleId}|${billNumber}|75000`).digest("hex");

db.exec("BEGIN IMMEDIATE;");

db.prepare(
  `INSERT INTO document_sequences (tenant_id, terminal_code, series, year_month, last_number)
   VALUES ('tenant-1', 'T01', 'SALE', '2611', 1)
   ON CONFLICT (tenant_id, terminal_code, series, year_month)
   DO UPDATE SET last_number = last_number + 1`,
).run();

db.prepare(
  `INSERT INTO sales (
    id, draft_id, number, tenant_id, branch_id, terminal_code, shift_id, cashier_id,
    customer_id, subtotal_paisa, discount_paisa, tax_paisa, rounding_paisa, total_paisa,
    status, fiscal_state, fiscal_number, device_time, business_date, prev_hash, hash, created_at
  ) VALUES (?, ?, ?, 'tenant-1', 'branch-1', 'T01', ?, ?, NULL, 75000, 0, 11441, 0, 75000,
    'FINALIZED', 'NONE', NULL, ?, ?, 'GENESIS', ?, ?)`,
).run(saleId, draftId, billNumber, shiftId, cashierId, nowIso, businessDate, hash, nowIso);

db.prepare(
  `INSERT INTO sale_lines (
    id, tenant_id, sale_id, line_no, item_id, unit_id, batch_id,
    qty_milli, base_qty_milli, unit_price_paisa, discount_paisa,
    tax_code, rate_bp, tax_paisa, line_total_paisa, cost_paisa
  ) VALUES (?, 'tenant-1', ?, 1, ?, ?, NULL, 3000, 3000, 25000, 0, 'STD_18', 1800, 11441, 75000, 0)`,
).run(`${saleId}-line-1`, saleId, itemId, unitId);

db.prepare(
  `INSERT INTO sale_payments (
    id, tenant_id, sale_id, method, amount_paisa, reference, tendered_paisa, change_paisa, created_at
  ) VALUES (?, 'tenant-1', ?, 'cash', 75000, NULL, 75000, 0, ?)`,
).run(`${saleId}-pay-1`, saleId, nowIso);

db.prepare(
  `INSERT INTO stock_movements (
    id, tenant_id, branch_id, item_id, batch_id, batch_key,
    qty_delta_milli, reason, source_doc_type, source_doc_id, cost_paisa, created_at
  ) VALUES (?, 'tenant-1', 'branch-1', ?, NULL, '', -3000, 'sale', 'sale', ?, 0, ?)`,
).run(`${saleId}-mov-1`, itemId, saleId, nowIso);

db.prepare(
  `UPDATE stock_levels
   SET on_hand_milli = on_hand_milli - 3000, updated_at = ?
   WHERE tenant_id = 'tenant-1' AND branch_id = 'branch-1' AND item_id = ? AND batch_key = ''`,
).run(nowIso, itemId);

db.prepare(
  `INSERT INTO outbox (event_id, tenant_id, entity, entity_id, payload_json, created_at, acked_at)
   VALUES (?, 'tenant-1', 'sale_finalized', ?, '{}', ?, NULL)`,
).run(`${saleId}-outbox`, saleId, nowIso);

if (mode === "mid-tx") {
  // Hold open transaction until parent sends SIGKILL (simulating abrupt power loss mid-TX)
  process.stdout.write("READY_TO_KILL\n");
  setInterval(() => {
    // Wait for SIGKILL
  }, 1000);
} else if (mode === "post-commit") {
  db.exec("COMMIT;");
  // Hold process alive after durable commit until parent sends SIGKILL
  process.stdout.write("COMMITTED_READY_TO_KILL\n");
  setInterval(() => {
    // Wait for SIGKILL
  }, 1000);
}
