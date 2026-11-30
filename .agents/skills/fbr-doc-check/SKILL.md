---
name: fbr-doc-check
description: Verifies any FBR-related code or claim against official documents in docs/fbr.
  Use for fiscal gateway, invoice payloads, QR, offline queue, tax categories.
---
For every field, endpoint, error code or rule used in code: cite the exact document and
section in docs/fbr/. If it cannot be cited, list it as UNVERIFIED and stop. Never fill gaps
from memory or from blog posts. Output: mapping table (our field -> doc section) + unverified list.
