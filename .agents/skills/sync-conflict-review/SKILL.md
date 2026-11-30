---
name: sync-conflict-review
description: Reviews offline-first sync. Use when touching outbox, ingest, cursor pull,
  snapshots, conflict handling, document numbering or clock logic.
---
Check: outbox row written in the same transaction as the change; batches idempotent; ordering
and duplicates handled; resume after partial failure; master-data conflicts logged and
documents append-only; clock-skew detection; hash chain verified on ingest; snapshot plus
incremental catch-up; protocol version negotiation; tests with a fake network that drops,
delays, duplicates and reorders; six-hour offline then catch-up scenario.
Output a table: finding, file:line, severity, fix. Do not modify code.
