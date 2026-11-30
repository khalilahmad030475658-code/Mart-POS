# Mart POS Platform — Progress Tracker

**Current Phase:** `0B` (Completed — **INDEPENDENT REVIEW REQUIRED** before `GO 1A`; stopped)  
**Product Code Written:** `packages/domain` (pure, zero I/O), `packages/ui` (tokens, 6 base components, Vite demo), `packages/testing` (`FakeClock` export)

---

## Done

- [x] **ONBOARD:** Aligned [AGENTS.md](../AGENTS.md) & [GEMINI.md](../GEMINI.md), aligned 8 review skills, placed [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf) & [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf), pushed baseline (`052c40c`).
- [x] **0A:** Bootstrapped `pnpm@10.24.0` + `turbo@2.11.11` Blueprint 4.3 monorepo, strict TypeScript (`6.0.3`), Blueprint 4.4 ESLint plugin, Prettier, Vitest, Husky + secret check, CI + Gitleaks, [ADR-0002](./adr/0002-monorepo-tooling-and-lint-guardrails.md); committed & pushed (`4b35a4e`).
- [x] **0B Deliverable 1 (`packages/domain` types):** Implemented `Money` (signed 64-bit integer paisa), `Quantity` (integer milli-units + unit conversion), `TaxCode` (data-driven, non-overlapping effective periods), `Clock` (`SystemClock` + `FakeClock` in `Asia/Karachi`, re-exported from `packages/testing`).
- [x] **0B Deliverable 2 (`packages/domain` math):** Implemented exact `bigint` `divRoundHalfUp`, `computeLineValue`, inclusive/exclusive per-line half-up tax (`computeLineTax`), largest-remainder bill discount (`allocateBillDiscount`), `computeInvoiceTotals`, and optional nearest-rupee `computeCashRounding`.
- [x] **0B Deliverable 3 (`fast-check` property tests):** Verified 2,000 randomized property runs (allocations sum exactly, totals equal sum of lines, half-up rounding midpoints, tax never negative, inclusive/exclusive invariants) plus exact Blueprint 5.3 worked examples.
- [x] **0B Deliverable 4 (Number formatting):** Implemented pure integer `formatPkr` (international `1,250,000` and south-asian `12,50,000` grouping, optional decimals, optional Eastern Arabic-Indic digits) and `formatQuantity`.
- [x] **0B Deliverable 5 (`packages/ui`):** Implemented Blueprint 7.3–7.4 light/dark design tokens, 6 accessible base components (`Button`, `Input`, `Table`, `Dialog`, `StatusPill`, `Banner`), Vite design-system demo page (`pnpm build:ui`), and automated WCAG AA contrast checks in Vitest & CI (`pnpm check:contrast`).
- [x] **0B Governance & Docs:** Created [ADR-0003](./adr/0003-domain-money-tax-and-ui-tokens.md) and independent-review handoff [docs/reviews/0B-self-review.md](./reviews/0B-self-review.md).

---

## In Progress

- [ ] **Owner verification, commit & push for Phase 0B:** Run all checks locally, commit Phase 0B, push to `skyveeemarketing-cell/Mart-POS`, and confirm CI green.
- [ ] **Mandatory Independent Review (`REVIEW 0B`):** Run read-only review with a model from a different family using `.agents/skills/money-tax-review/SKILL.md` and [docs/reviews/0B-self-review.md](./reviews/0B-self-review.md) before `GO 1A`.
- [ ] **Docker Desktop (before `GO 3A`):** Owner installs manually (`https://www.docker.com/products/docker-desktop/`).

---

## Next

1. Owner verifies Phase 0B checks locally, runs independent `REVIEW 0B` (`money-tax-review`), commits, and pushes Phase 0B.
2. Owner issues `GO 1A` → Local SQLite database (`packages/db` forward-only migrations, WAL, `synchronous=FULL`, FTS5) and Electron main-process services (`finalize-bill` single TX, shifts, PIN login, hash chain, outbox, failure-injection/power-cut tests, 10k-item/2k-bill seed tool).

---

## Decisions

- **ADR-0001:** Architecture Decision Records in `docs/adr/NNNN-*.md` ([0001-record-architecture-decisions.md](./adr/0001-record-architecture-decisions.md)).
- **ADR-0002:** Monorepo tooling, 14-day release cooldown, Blueprint 4.4 ESLint guardrails ([0002-monorepo-tooling-and-lint-guardrails.md](./adr/0002-monorepo-tooling-and-lint-guardrails.md)).
- **ADR-0003:** Pure `bigint` domain library, Blueprint 5.3 half-up/largest-remainder rules, WCAG AA dark-mode `onBrand`/`onDanger` contrast tokens, and pinned Phase 0B deps ([0003-domain-money-tax-and-ui-tokens.md](./adr/0003-domain-money-tax-and-ui-tokens.md)).

---

## Open Questions

1. **Independent review sign-off (`0B`):** Any findings from the second-model `money-tax-review` pass must be resolved before `GO 1A`.
2. **Encrypted SQLite driver choice for `GO 1A`:** Confirm whether Phase 1A starts with `better-sqlite3` (with SQLCipher build/encryption wired in 1A or SQLCipher-compatible wrapper) on your Windows `Node v26.2.0` + Electron setup (will verify native binary compatibility in the `GO 1A` plan).
