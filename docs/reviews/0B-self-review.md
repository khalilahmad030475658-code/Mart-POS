# Phase 0B Self-Review — Independent Review Handoff

> **Playbook Gate:** Phase `0B` is marked **REVIEW REQUIRED** (Playbook Section 6).  
> **Recommended Next Step for Owner:** Run `REVIEW 0B` with an independent model from a different family in read-only mode using `.agents/skills/money-tax-review/SKILL.md` (and optionally `ui-design-check` / `urdu-rtl-check`) against the high-risk files listed below.

---

## 1. Highest-Risk Code for Independent Adversarial Review

|     Priority     | File & Functions                                                                                                             | Why It Is High Risk                                                                                                                                                               |
| :--------------: | :--------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 (Critical)** | `packages/domain/src/rounding.ts` (`divRoundHalfUp`, `divMod`)                                                               | Every line value, unit conversion, inclusive/exclusive tax calculation, and cash rounding adjustment depends on exact `bigint` half-up and negative symmetry behavior.            |
| **2 (Critical)** | `packages/domain/src/pricing.ts` (`computeLineValue`, `allocateBillDiscount`, `computeInvoiceTotals`, `computeCashRounding`) | Largest-remainder tie-breaking, line-discount-then-bill-discount ordering, and invoice total = sum of rounded lines invariant directly govern customer bills and tax filings.     |
| **3 (Critical)** | `packages/domain/src/tax.ts` (`validateTaxCodes`, `findActiveTaxCode`, `computeLineTax`)                                     | Inclusive vs. exclusive basis-point tax math and effective-date overlap checks; any 1-paisa rounding bug or wrong denominator breaks Blueprint 5.3 and future FBR reconciliation. |
|   **4 (High)**   | `packages/domain/src/money.ts` & `packages/domain/src/quantity.ts` (`Money`, `Quantity`, `sumMoney`, `convertToBase`)        | 64-bit signed integer bounds checks, string decimal parsing without floats, and safe-int conversions.                                                                             |
|   **5 (High)**   | `packages/domain/src/clock.ts` (`SystemClock`, `FakeClock`, `formatBusinessDate`)                                            | Sole file allowed to call `Date`; `Asia/Karachi` midnight rollover governs trading business dates and shift boundaries.                                                           |
|  **6 (Medium)**  | `packages/domain/src/format.ts` (`formatPkr`, `formatQuantity`)                                                              | Pure integer grouping (`1,250,000` vs. `12,50,000`) and Arabic-Indic digit mapping without float conversion.                                                                      |
|  **7 (Medium)**  | `packages/ui/src/tokens.ts`, `tokens.css`, `contrast.ts`, `components.css`, `components/*.tsx`                               | Dark-mode foreground contrast (`brand.onBrand`, `status.onDanger`), keyboard/focus ergonomics, logical CSS RTL compliance, and anti-AI rules.                                     |

---

## 2. Self-Audit Checklist Results

### A. `money-tax-review`

| Finding                                                                                                                                                                                                                                                                                                                           | File:Line               | Severity | Fix                                                                                                                                     |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| No violations found. Integer `bigint` paisa used throughout; milli-unit quantities with exact scaling; per-line half-up tax from `TaxCode` data matching Blueprint 5.3 formulas; largest-remainder bill discount; `invoice.total === SUM(line.lineTotal)`; 2,000 `fast-check` property runs + Blueprint 5.3 worked examples pass. | `packages/domain/src/*` | `NONE`   | Note for reviewer: verify `divRoundHalfUp` negative symmetry (half-away-from-zero) matches return-reversal expectations in Phase 1A/M2. |

### B. `ui-design-check` & `urdu-rtl-check`

| Finding                                                                                                                                                                                                    | File:Line                                     | Severity | Fix                                                                                                                                                         |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- | :------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demo page contains inline English/Urdu sample labels (Urdu lines marked `// needs-review`) rather than loading from `packages/i18n` catalogs, because `packages/i18n` catalogs are introduced in Phase 1B. | `packages/ui/demo/main.tsx:26-96`             | `LOW`    | Keep scoped strictly to the Phase 0B design-system demo page; all POS screens in Phase 1B+ must load strings exclusively from `packages/i18n` ICU catalogs. |
| `Dialog` traps Escape and restores previous focus on close, but does not yet implement full `Tab` wrap focus-trap cycling inside the modal backdrop.                                                       | `packages/ui/src/components/Dialog.tsx:31-49` | `LOW`    | Add full Tab/Shift+Tab focus trap before Dialog is used in live Phase 1B cashier permission modals.                                                         |
| Bundled font files (`IBM Plex Sans`, `Noto Naskh Arabic`, `IBM Plex Mono`) are referenced by family name with offline system fallbacks; actual `.woff2` font files are not bundled yet in Phase 0B.        | `packages/ui/src/tokens.css:34-35`            | `LOW`    | Bundle local `.woff2` font assets in Phase 1B (`apps/terminal` / `packages/ui`) so offline machines never depend on OS font availability.                   |
