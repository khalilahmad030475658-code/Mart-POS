# Mart POS Platform — Progress Tracker

**Current Phase:** `ONBOARD` (Completed & Blueprint Reconciled — Stopped, waiting for `GO 0A`)  
**Product Code Written:** None

---

## Done
- [x] Read all 18 pages of [docs/Antigravity_Master_Playbook.pdf](./Antigravity_Master_Playbook.pdf) (v1.0) and copied into `D:\mart-pos\docs\`.
- [x] Read all 50 pages of [docs/BLUEPRINT.pdf](./BLUEPRINT.pdf) (v1.0) and copied from Downloads into `D:\mart-pos\docs\BLUEPRINT.pdf`.
- [x] Aligned [AGENTS.md](../AGENTS.md) verbatim to Playbook section 3.1 and created [GEMINI.md](../GEMINI.md) verbatim from Playbook section 3.2.
- [x] Aligned all 8 read-only review skills in `.agents/skills/<name>/SKILL.md` verbatim from Playbook section 5.
- [x] Verified `git version 2.56.1.windows.1`, initialized local repository in `D:\mart-pos` (`main`), and linked `origin` -> `https://github.com/zameenchief-del/pos.git`.
- [x] Installed and verified `pnpm 10.24.0`; verified `Node v26.2.0` and `Chrome 158.0.8127.37`.
- [x] Reconciled [docs/ARCHITECTURE.md](./ARCHITECTURE.md) (no longer provisional) against Blueprint v1.0 exact layout (4.3), stack (4.2), data/tax rules (5.1–5.4), licensing (3.4), UX/tokens/wireframe (7.2–7.10), and quality budgets (1.4).
- [x] Updated [docs/ENVIRONMENT.md](./ENVIRONMENT.md), [docs/adr/0001-record-architecture-decisions.md](./adr/0001-record-architecture-decisions.md), [.env.example](../.env.example), and [.gitignore](../.gitignore).

---

## In Progress
- [ ] **Owner first commit & push:** Configure Git `user.name` and `user.email`, commit onboarding files, and run `git push -u origin main` to `zameenchief-del/pos` (confirm Private visibility, 2FA, branch protection, and secret scanning).
- [ ] **Docker Desktop (before `GO 3A`):** Owner installs manually (`https://www.docker.com/products/docker-desktop/`) before PostgreSQL RLS / `pg-boss` phases.

## Next
1. Owner commits and pushes the onboarding baseline to `zameenchief-del/pos`.
2. Owner issues `GO 0A` → all `GO 0A` preconditions (`AGENTS.md`, `GEMINI.md`, `docs/BLUEPRINT.pdf`, `git`, `node`, `pnpm`) are now met → produce Phase 0A Implementation Plan → wait for `APPROVED`.

---

## Decisions
- **ADR-0001:** Record all architecturally significant decisions under `docs/adr/NNNN-*.md` ([0001-record-architecture-decisions.md](./adr/0001-record-architecture-decisions.md)).
- **Playbook + Blueprint Alignment:** Playbook v1.0 (`30 Nov 2026`) governs phase sequence (`GO 0A`–`GO 7`), commands, and the 17-rule `AGENTS.md`; Blueprint v1.0 (`22 Nov 2026`) is the source of truth for architecture, exact repo layout (4.3), data model (5.2), money/tax formulas (5.3), modules (M1–M18), UX tokens/wireframe (7.2–7.10), and acceptance scenarios (8.2).
- **FBR Gate:** All `VERIFY` items in Blueprint Part 2 remain blocked until official FBR/PRAL documentation and sandbox credentials are placed in `docs/fbr/` before `GO 4`.

---

## Open Questions & Blueprint-vs-Playbook Clarifications to Confirm
1. **Part 5.2 vs. Part 5.3 `sales.total` formula:** Blueprint 5.2 (p.23) notes `total = sum(lines) - bill discount + rounding`, while Blueprint 5.3 rules 2 & 5 (p.24) allocate bill discount across lines before tax so `invoice total = sum of rounded line totals` (+ optional cash rounding line). Confirm Part 5.3 wins (so per-line tax stays exact).
2. **FBR failure state naming (Phase 4):** Blueprint 2.2 (C1, p.9) uses `FBR_FAILED`, whereas Part 5.4 (p.25) and M12 (p.31) use `FBR_RETRY` / `FBR_REJECTED` / `OFFLINE_PENDING`. Will confirm against `docs/fbr/` in Phase 4.
3. **Blueprint Appendix A `Code style` rules:** Blueprint Appendix A adds explicit style rules (`No any without a comment`, `State invariants at the top of each module's main file`, `No 'Oops'`). Confirm we should enforce those alongside Playbook's `AGENTS.md` without altering `AGENTS.md` verbatim.
4. **Node version & GitHub hardening:** Confirm `zameenchief-del/pos` is Private with 2FA/secret scanning enabled, and confirm whether local dev stays on `Node v26.2.0` or pins a specific Node LTS version.
