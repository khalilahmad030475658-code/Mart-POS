---
name: urdu-rtl-check
description: Reviews Urdu and RTL support. Use when touching UI strings, layout, receipts,
  fonts, number or date formatting.
---
Check: logical CSS properties (inline-start/end), no left/right hacks; layout mirrors in RTL;
numbers, barcodes, codes and FBR numbers stay LTR; strings only from i18n catalogs (ICU), no
concatenated sentences; Urdu strings marked needs-review; Urdu and English item names both
searchable; Urdu receipts rendered as raster; fonts bundled locally; line heights fit Urdu;
dates, currency and digit grouping follow settings.
Output a table: finding, file:line, severity, fix. Do not modify code.
