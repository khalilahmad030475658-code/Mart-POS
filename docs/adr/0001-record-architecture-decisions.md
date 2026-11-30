# ADR 0001: Record Architecture Decisions

- **Date:** 2026-11-30
- **Status:** Accepted
- **Deciders:** Product Owner / Developer, Lead Engineer

## Context

Mart POS Platform comprises five coordinated components — an offline-first Windows POS terminal (Electron, React, TypeScript, encrypted WAL SQLite, Kysely), a multi-tenant cloud backend (Node LTS, Fastify, PostgreSQL with RLS, `pg-boss`, Zod/OpenAPI), a vendor control panel (Next.js, TypeScript, Tailwind, TanStack), a mobile-first Owner PWA, and legally mandated FBR fiscal integration (`FiscalGateway`) — built for Pakistani marts (PKR paisa, `Asia/Karachi`, English + Urdu RTL).

Accounting invariants, offline power-cut durability, hash-chain integrity, PostgreSQL tenant isolation, remote licensing safety, and FBR legal compliance cannot rely on informal chat memory across phases.

## Decision

We will record every architecturally significant decision as a numbered Markdown document in `docs/adr/NNNN-short-kebab-title.md` (Context, Decision, Consequences) alongside the Implementation Plan artifacts required by `GEMINI.md` and `AGENTS.md`.

Decisions requiring an ADR include:

- Monorepo layout, dependency pinning, and static guardrail choices (Phase 0A).
- `Money` (integer paisa), `Quantity` (milli-units), `Clock` service, tax rounding, and largest-remainder discount semantics (Phase 0B).
- SQLite WAL + encryption, `synchronous=FULL` `finalize-bill` transaction, `stock_movements`/`stock_levels` projection, gap-free `{terminal}-{yymm}-{seq}` numbering, and hash chain canonicalization (Phase 1A).
- Monochrome raster Urdu receipt pipeline and hardware transport abstraction (Phase 1C).
- PostgreSQL RLS role design, sync outbox/conflict/snapshot protocol, and Ed25519 license state machine (Phases 3A–3B).
- FBR `FiscalGateway` mapping strictly cited from `docs/fbr/` (Phase 4).
- Windows installer signing, staged update channels, automatic rollback, and cloud backup/restore-drill architecture (Phases 5 & 7).

## Consequences

- Every critical technical decision has a permanent, version-controlled record linked from `docs/PROGRESS.md`.
- Superseded decisions remain in history and are marked `Superseded by ADR NNNN` rather than silently edited.
- Future sessions and independent adversarial reviews (`REVIEW <PHASE>`) can verify code directly against documented decisions alongside `AGENTS.md`, `GEMINI.md`, `docs/BLUEPRINT.pdf`, and `docs/fbr/`.
