# ADR-0007: Explicit RBAC, Blind Shift Close & Immutable Z Reports, Local Reports & AES-256-GCM Backups

- **Status:** Accepted
- **Date:** 2026-11-30
- **Phase:** `1D` (Users, Shifts, Reports, Backup & Restore)

## Context

Shop owners need least-privilege staff accounts (Owner, Manager, Cashier, Stock keeper, Accountant + custom roles), blind-count cash shifts with manager variance approval and immutable Z reports, accurate local reports exportable to CSV/Excel/PDF, and reliable encrypted backups + restore wizard + full data export even under a locked license.

## Decisions

1. **Explicit Database-Backed RBAC (`permissions.ts`, `auth-service.ts`):** Every privileged IPC channel enforces `auth.requirePermission(actorId, permission, entity, entityId)` against explicit `role_permissions` rows — never hardcoded role names. Unauthorized attempts are rejected with `PERMISSION_DENIED` and appended to `audit_log`.
2. **Immutable Z Reports & Day Close (`0004_shifts_reports_and_backups.sql`, `shift-service.ts`):** `shift_z_reports` carries SQLite `BEFORE UPDATE` and `BEFORE DELETE` abort triggers, a gap-free `Z-{terminal}-{yymm}-{seq}` sequence, PKR denomination breakdowns, and SHA-256 `report_hash`. Blind count hides expected cash until submission; variances exceeding threshold require `approve_shift_variance` PIN approval and a reason note.
3. **Zero-Dependency Exporters (`exports/zip.ts`, `exports/tabular-export.ts`):** Implemented pure-TypeScript RFC 4180 UTF-8 CSV (with BOM for Urdu in Excel), OOXML `.xlsx` writer & reader over PKZIP (`node:zlib`), and multi-page PDF 1.4 writer — adding zero third-party npm packages.
4. **Encrypted Backup, Restore Drill & Rule 14 Full Export (`backup-service.ts`):** Online SQLite snapshots verified with `PRAGMA integrity_check`, gzip-compressed and encrypted with AES-256-GCM (`MPBK` header + IV + auth tag + SHA-256) using a per-tenant `scrypt`-derived 256-bit key. Retention keeps 14 daily / 8 weekly backups. Restore always verifies decrypted integrity in staging and saves a timestamped safety copy of the live database before replacing. Full Shop Data Export ZIP (`csv/*.csv` + `pdf/*.pdf`) explicitly succeeds in every license state including `LOCKED`.

## Consequences

- **INDEPENDENT REVIEW REQUIRED (Playbook Sec. 2.2):** Roles, permissions, and server-side IPC authorization checks (`permissions.ts`, `auth-service.ts`, `checkout-controller.ts`) are flagged for independent review before pilot rollout.
- Zero new supply-chain dependencies added.
