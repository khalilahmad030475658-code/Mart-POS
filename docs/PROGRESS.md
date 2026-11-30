# Mart POS Platform — Progress Tracker

**Current Phase:** `0A` (Completed — Stopped, waiting for owner commit/push and `GO 0B`)  
**Product Code Written:** None (strictly workspace skeleton, guardrails, CI, and context docs)

---

## Done

- [x] **ONBOARD:** Aligned [AGENTS.md](../AGENTS.md) and [GEMINI.md](../GEMINI.md) verbatim to Playbook Sec. 3, aligned all 8 review skills in `.agents/skills/`, placed [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf) and [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf), verified `Git 2.56.1`, `Node v26.2.0`, `pnpm 10.24.0`, `Chrome 158`, and pushed baseline (`052c40c`) to `skyveeemarketing-cell/Mart-POS`.
- [x] **0A Deliverable 1:** Bootstrapped `pnpm@10.24.0` + `turbo@2.11.11` monorepo with exact Blueprint 4.3 layout (`apps/terminal`, `apps/control-panel`, `apps/owner-console`, `services/api`, `services/worker`, `packages/domain`, `schemas`, `db`, `fiscal`, `ui`, `i18n`, `testing`, `tools/`, `docs/runbooks/`), strict `tsconfig.base.json` (`typescript@6.0.3`), custom Blueprint 4.4 ESLint plugin (`no-direct-date`, `no-float-money`, `no-string-built-sql`), Prettier, Vitest (`TZ=Asia/Karachi`), Husky + `lint-staged` + staged secret checker, and `minimumReleaseAge: 20160` (14-day cooldown).
- [x] **0A Deliverable 2:** Maintained reconciled 2-page [docs/ARCHITECTURE.md](./ARCHITECTURE.md).
- [x] **0A Deliverable 3:** Maintained [docs/PROGRESS.md](./PROGRESS.md), [docs/adr/0001-record-architecture-decisions.md](./adr/0001-record-architecture-decisions.md), and added [docs/adr/0002-monorepo-tooling-and-lint-guardrails.md](./adr/0002-monorepo-tooling-and-lint-guardrails.md).
- [x] **0A Deliverable 4:** Created [.github/workflows/ci.yml](../.github/workflows/ci.yml) running `format:check`, `check:secrets`, `lint`, `typecheck`, `test`, and Gitleaks secret scanning on every push and pull request.
- [x] **0A Tests (TDD first):** Passing guardrail suites (`tools/eslint-plugin-mart-pos/rules.test.ts` and `tools/workspace-guards.test.ts`).

---

## In Progress

- [ ] **Owner review, commit & push for Phase 0A:** Owner runs local checks, commits Phase 0A changes, pushes to `skyveeemarketing-cell/Mart-POS`, and confirms CI green on GitHub Actions.
- [ ] **GitHub repo hardening:** Confirm Private visibility, 2FA, branch protection on `main`, and GitHub Secret Scanning.
- [ ] **Docker Desktop (before `GO 3A`):** Owner installs manually (`https://www.docker.com/products/docker-desktop/`).

---

## Next

1. Owner verifies Phase 0A checks locally, commits, and pushes to `origin/main` (confirming CI passes on GitHub).
2. Owner issues `GO 0B` → Domain library (`packages/domain`: `Money`, `Quantity`, `TaxCode`, `Clock` + `FakeClock`, tax/discount/rounding + `fast-check` property tests) and `packages/ui` design tokens + base components + light/dark contrast CI check (independent review REQUIRED via `money-tax-review`).

---

## Decisions

- **ADR-0001:** Record architecture decisions in `docs/adr/NNNN-*.md` ([0001-record-architecture-decisions.md](./adr/0001-record-architecture-decisions.md)).
- **ADR-0002:** Pinned Phase 0A devDependencies (`>= 14 days` old), `minimumReleaseAge: 20160` in `pnpm-workspace.yaml`, `typescript@6.0.3` for `typescript-eslint@8.72.2` compatibility, local Blueprint 4.4 ESLint plugin, and Gitleaks CI ([0002-monorepo-tooling-and-lint-guardrails.md](./adr/0002-monorepo-tooling-and-lint-guardrails.md)).
- **FBR Gate:** All `VERIFY` items in Blueprint Part 2 remain blocked until `docs/fbr/` is populated before `GO 4`.

---

## Open Questions

1. **Part 5.2 vs. Part 5.3 `sales.total` formula:** Confirm Part 5.3 rules 2 & 5 win in `GO 0B` (bill discount allocated across lines before tax so `invoice total = sum of rounded line totals` + optional cash rounding line).
2. **CI Node version:** `.github/workflows/ci.yml` currently uses Node `24` LTS (`engines.node >= 24.0.0`, compatible with your local `v26.2.0`). Confirm if you prefer keeping Node `24` LTS in CI.
3. **Blueprint Appendix A `Code style` rules:** Confirm enforcing `No any without a comment` and top-of-file invariants alongside Playbook `AGENTS.md`.
