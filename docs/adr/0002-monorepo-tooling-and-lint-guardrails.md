# ADR 0002: Monorepo Tooling, Supply-Chain Pinning, and Blueprint 4.4 Lint Guardrails

- **Date:** 2026-11-30
- **Status:** Accepted
- **Deciders:** Product Owner / Developer, Lead Engineer

## Context

Phase 0A bootstraps the Mart POS Platform repository according to Blueprint Parts 0.3, 3.1, 3.2, and 4 (`AGENTS.md` and `GEMINI.md`). Every downstream phase depends on:

- The exact Blueprint 4.3 monorepo layout (`apps/*`, `services/*`, `packages/*`, `tools/`).
- Strict TypeScript across all packages, with zero runtime dependencies in `packages/domain`.
- Automated static guardrails forbidding float money arithmetic, direct `Date` usage outside the `Clock` service, and raw SQL string building (Blueprint 4.4).
- Supply-chain discipline: exact version pinning, one-line justification for every dependency, and no packages published in the last 14 days (Blueprint 3.7, `AGENTS.md`).

## Decision

1. **Workspace & Supply-Chain Policy:**
   - Use `pnpm@10.24.0` workspaces + `turbo@2.11.11` with `minimumReleaseAge: 20160` (14 days) in `pnpm-workspace.yaml` so both direct and transitive dependencies honor the 14-day release cooldown.
   - Pin all root `devDependencies` to exact versions verified as published on or before `2026-11-14` (`>= 16 days` old as of `2026-11-30`):
     - `turbo@2.11.11` (`2026-11-11`): Monorepo task runner and caching (Blueprint 4.2).
     - `typescript@6.0.3` (`2026-04-17`): Strict TypeScript compiler matching `typescript-eslint@8.72.2` peer range `<6.1.0` (Blueprint 4.1).
     - `eslint@10.15.0` (`2026-11-14`): Static linting engine enforcing Blueprint 4.4 rules.
     - `@eslint/js@10.0.1` (`2026-02-06`): ESLint v10 core JavaScript recommended preset.
     - `typescript-eslint@8.72.2` (`2026-11-09`): Strict TypeScript ESLint rules and parser.
     - `prettier@3.10.1` (`2026-11-12`): Deterministic formatting aligned with `.editorconfig`.
     - `vitest@5.1.0` (`2026-11-02`): Unit and guardrail test runner supporting Node `>=24` / `26` (Blueprint 4.2).
     - `@types/node@26.6.6` (`2026-10-28`): Node.js 26 type definitions for root tooling scripts.
     - `husky@9.1.7` (`2024-11-18`): Git pre-commit hook management.
     - `lint-staged@17.6.0` (`2026-09-26`): Runs ESLint and Prettier strictly on staged files before commit.

2. **Blueprint 4.4 Custom ESLint Plugin (`tools/eslint-plugin-mart-pos`):**
   - Zero extra npm dependencies; tested via Vitest before implementation (`rules.test.ts`).
   - Enforces `mart-pos/no-direct-date`, `mart-pos/no-float-money`, `mart-pos/no-string-built-sql`, and `@typescript-eslint/no-explicit-any`.

3. **Secret Hygiene & CI:**
   - Pre-commit hook runs `tools/check-staged-secrets.mjs` (blocking `.env*` except `.env.example`, private keys, credential filenames, and non-empty `.env.example` values) followed by `lint-staged`.
   - GitHub Actions CI (`.github/workflows/ci.yml`, `permissions: contents: read`, Node 24 LTS) runs formatting, tracked-secret check, ESLint, TypeScript typecheck across all workspaces, Vitest (`TZ=Asia/Karachi`), and Gitleaks history scanning on every push and pull request.

## Consequences

- `typescript` is pinned at `6.0.3` instead of `7.0.2` until `typescript-eslint` supports TypeScript 7.
- Any newly released npm package under 14 days old is automatically blocked by `pnpm-workspace.yaml` unless explicitly overridden for an audited security fix.
- All Phase 0B+ code inherits enforceable money, `Clock`, SQL, formatting, and secret guardrails from the first commit.
