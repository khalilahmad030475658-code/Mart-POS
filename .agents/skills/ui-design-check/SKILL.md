---
name: ui-design-check
description: Reviews UI work against the design system. Use after any screen or component change.
---
Check: only packages/ui tokens and components; no gradients, emoji, decorative illustrations,
oversized radii or glass effects; 4 px spacing grid; tabular right-aligned numerals; keyboard
path for every action with visible focus ring; shortcuts shown inline; AA contrast in light and
dark; cashier screens usable at 1366x768; error text says what happened and what to do; no
animation in the checkout path; empty states have one sentence and one action.
Output a table: finding, file:line, severity, fix. Do not modify code.
