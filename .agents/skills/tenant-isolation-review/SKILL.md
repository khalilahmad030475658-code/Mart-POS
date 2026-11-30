---
name: tenant-isolation-review
description: Reviews multi-tenant isolation. Use when touching the cloud schema, API routes,
  sync endpoints, reports, the control panel or the owner console.
---
Check: tenant_id on every table and every query; Postgres RLS enabled and forced; tenant set
per request (SET LOCAL); API never uses a superuser or bypass role; cross-tenant tests (read,
write, list, export, report) exist for EVERY route; ids never trusted without tenant scope;
vendor staff use a separate audited role; support sessions are time-limited and logged; no
tenant data in logs, error messages or metrics.
Output a table: finding, file:line, severity, fix. Do not modify code.
