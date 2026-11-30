# ADR 0003: Pure Domain Money/Tax Engine and WCAG AA Design Token System

- **Date:** 2026-11-30
- **Status:** Accepted
- **Deciders:** Product Owner / Developer, Lead Engineer

## Context

Phase 0B delivers the financial calculation core (`packages/domain`) and the shared design system (`packages/ui`) per Blueprint Parts 2.3, 5.1, 5.3, 7.2–7.4, 7.7, 7.9, and 8.1. Every POS screen, receipt, Z-report, cloud sync payload, and future FBR submission depends on these exact invariants.

## Decision

1. **Pure `bigint` Money & Milli-Unit Quantities (`packages/domain`):**
   - `packages/domain` maintains **zero runtime dependencies** and zero I/O.
   - `Money` stores signed 64-bit integer paisa (`bigint`, bounded to `[-2^63, 2^63 - 1]`).
   - `Quantity` stores integer milli-units (`1000n = 1.000` base unit) with exact string parsing and unit conversion (`convertToBase`).
   - `divRoundHalfUp` performs exact integer half-up division (half-away-from-zero for signed paisa so full returns mirror original bills without 1-paisa drift).
   - `Clock` (`packages/domain/src/clock.ts`) is the sole module allowed to call `Date`; `FakeClock` is re-exported from `packages/testing`. Business dates always resolve in `Asia/Karachi`.

2. **Blueprint 5.3 Invoice & Tax Semantics:**
   - Tax rules live strictly as `TaxCode` data (`rateBp` basis points, non-overlapping effective dates); zero rate literals exist in code.
   - Line discounts apply first; bill-level discounts allocate across lines via the **largest-remainder method** with deterministic tie-breaking by lowest line index (`SUM(allocated) === billDiscount`).
   - Tax is computed per line after discounts (inclusive `round(v * bp / (10000 + bp))`, exclusive `round(v * bp / 10000)`). Invoice tax = sum of line taxes; invoice total = sum of rounded line totals.
   - Optional nearest-rupee cash rounding (`computeCashRounding`) produces a separate signed adjustment line applying only to the cash tender portion.

3. **Dark-Mode WCAG AA Contrast Tokens (`packages/ui`):**
   - Blueprint 7.3 hex colors are preserved verbatim (`#0B6B5D` light / `#3FB6A2` dark brand; `#B42318` light / `#F0746A` dark danger).
   - Because white text (`#FFFFFF`) on dark-mode `#3FB6A2` yields `~2.44:1` (below WCAG AA `4.5:1`), we introduce explicit foreground-on-fill tokens: `brand.onBrand` (`#FFFFFF` light / `#121413` dark → `~7.4:1`) and `status.onDanger` (`#FFFFFF` light / `#121413` dark → `~6.8:1`).
   - Every text/background pair in both light and dark themes is verified automatically in Vitest (`packages/ui/src/contrast.test.ts`) and in CI (`pnpm check:contrast`).

4. **Pinned Phase 0B Dependencies (`>= 14 days` Old as of `2026-11-30`):**
   - `fast-check@4.10.2` (`2026-09-20`): Property-based testing for allocations, totals, tax, and rounding.
   - `react@19.1.10` & `react-dom@19.1.10` (`2026-10-14`), `@types/react@19.3.0` & `@types/react-dom@19.3.0` (`2026-09-09`): Shared UI component runtime and strict types.
   - `vite@8.3.8` (`2026-11-11`), `@vitejs/plugin-react@6.3.0` (`2026-11-09`): Design-system demo page bundler.
   - `jsdom@31.0.1` (`2026-11-13`), `@testing-library/react@16.3.3` (`2026-08-27`), `@testing-library/dom@10.4.2` (`2026-09-13`), `@testing-library/user-event@14.6.10` (`2026-11-12`): Accessible component and keyboard tests.

## Consequences

- Financial calculations cannot drift by floating-point error across terminal, receipts, reports, or cloud reconciliation.
- Any future token edit that breaks WCAG AA contrast in light or dark mode fails CI immediately.
- Downstream UI packages import tokens and accessible components from `@mart-pos/ui` without inventing ad-hoc styles.
