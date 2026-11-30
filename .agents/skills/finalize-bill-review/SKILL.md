---
name: finalize-bill-review
description: Reviews the bill-finalize transaction, stock ledger, outbox, numbering and hash
  chain. Use when touching sales finalize, shifts, sync outbox or document numbers.
---
Check: single transaction; synchronous=FULL; idempotent by draft id; stock movement and
projection updated together; gap-free numbering inside the transaction; hash chain updated;
outbox row written; crash/power-cut tests exist for every step; no I/O (print, network) inside
the transaction. Output a table of findings with severity. Do not modify code.
