---
name: money-tax-review
description: Reviews code that handles money, quantities, tax, discounts or rounding. Use
  when a change touches packages/domain or any invoice total.
---
Checklist:
1. Any float, Number() math, toFixed or Math.round on money? Reject.
2. Are quantities integer milli-units? Are unit conversions exact?
3. Tax computed per line, half-up, from data (tax_codes)? Inclusive/exclusive formulas as in
   blueprint 5.3? Bill discount via largest remainder?
4. Is the invoice total the sum of rounded line totals (never recomputed)?
5. Property tests present for allocations, totals and rounding?
Output a table: finding, file:line, severity, fix. Do not modify code.
