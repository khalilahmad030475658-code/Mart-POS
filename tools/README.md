# Tools

Workspace tooling and verification scripts for Mart POS Platform (Blueprint 4.3):

- `eslint-plugin-mart-pos/` — Custom ESLint rules enforcing Blueprint 4.4 (no float money, no direct `Date`, no string-built SQL).
- `check-staged-secrets.mjs` — Pre-commit and CI guard preventing `.env`, key files, private keys, or non-empty `.env.example` values from entering Git.
- Future phases will add seed (10,000 items / 2,000 bills), load test, release, and restore-drill scripts here.
