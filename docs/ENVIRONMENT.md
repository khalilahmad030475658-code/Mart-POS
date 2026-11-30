# Mart POS Platform — Environment & Connections Checklist

> **Rule:** Secrets live outside the repository in the owner's password manager. The AI never sees production credentials. Production deploys run through CI after the owner's approval. Never commit `.env`, keys, or certificates.

---

## 1. Master Environment Checklist (Playbook Section 4)

| Item | Needed from | Status | Unlocks | How you may use it |
| :--- | :--- | :---: | :--- | :--- |
| **Antigravity plan and Google work account** | Now | `[x]` Active | The AI engineer itself | n/a |
| **GitHub private repository** (2FA, branch protection, secret scanning) | Now | `[x]` Linked (`zameenchief-del/pos` as `origin`; confirm Private, 2FA, branch protection & secret scanning; owner to run initial commit + `git push -u origin main`) | Version control, CI | Local git only; the owner pushes |
| **Local tools:** Git, Node LTS, pnpm, Docker Desktop, Chrome, editor | Now | `[~]` Partial (see Sec. 2) | Build, tests, database tests, browser agent | Read-only version checks with permission |
| **Test hardware:** 80 mm thermal printer, USB scanner, cash drawer | Before Phase 1C | `[ ]` Not connected | Receipt and hardware work | Owner supplies models; AI asks before writing model-specific code |
| **Staging cloud:** managed PostgreSQL with point-in-time recovery, secrets manager | Before Phase 3A | `[ ]` Not connected | Cloud, sync, licensing | Staging only, via CI with owner approval |
| **Domain, Cloudflare** | Before Phase 3A | `[ ]` Not connected | Stable API address, protection | Infrastructure as code, reviewed by owner |
| **Error tracking (Sentry or equivalent)** | Phase 3 | `[ ]` Not connected | Release health, alerts | SDK integration with DSN from env var |
| **Official FBR documents and sandbox access in `docs/fbr/`** | Before Phase 4 | `[ ]` Missing (`docs/fbr/` empty) | Fiscal gateway | Read and cite sections; never guess |
| **Windows code-signing certificate** | Before Phase 5 | `[ ]` Not connected | Signed installer and updates | Build config only; certificate stays with owner |
| **WhatsApp or SMS provider (sandbox)** | Before Phase 6 | `[ ]` Not connected | Daily summary to owners | `MessageGateway` with mock; verify provider rules with owner |
| **MCP servers** | None by default | `[ ]` None used for Mart POS | n/a | Only if the owner adds one; never to production |

---

## 2. Local Tool Check Results (Verified `2026-11-30`)

| Tool | Status | Verified Result | Action Needed |
| :--- | :---: | :--- | :--- |
| **Node.js** | `[x]` Installed | `v26.2.0` (`C:\Program Files\nodejs\node.exe`) | Confirm whether to keep `v26.2.0` or pin Node LTS for Electron / `better-sqlite3` native ABI compatibility |
| **pnpm** | `[x]` Installed | `10.24.0` (installed via `npm install -g pnpm@10.24.0`) | Ready for `GO 0A` |
| **Chrome** | `[x]` Installed | `158.0.8127.37` (`C:\Program Files\Google\Chrome\Application\chrome.exe`) | Ready for UI / RTL / Playwright checks |
| **Git** | `[x]` Installed | `git version 2.56.1.windows.1` (`D:\.gemini\antigravity\Git\cmd\git.exe`); local repo initialized in `D:\mart-pos` (`main` + `origin`) | Owner sets `git config --global user.name` & `user.email`, then commits & pushes |
| **Docker Desktop** | `[ ]` Missing | `NOT FOUND IN PATH` | **Owner installs manually** via https://www.docker.com/products/docker-desktop/ (needed before Phase `3A` for Testcontainers / Postgres RLS) |
| **Editor** | `[ ]` Unchecked | VS Code (`code`) not found in PATH | Confirm preferred editor and open `D:\mart-pos` as active workspace |

---

## 3. Repository Source Documents Status

| Document | Status | Path | Unlocks |
| :--- | :---: | :--- | :--- |
| `AGENTS.md` | `[x]` Aligned to Playbook Sec. 3.1 | `D:\mart-pos\AGENTS.md` | Session-wide hard rules |
| `GEMINI.md` | `[x]` Created from Playbook Sec. 3.2 | `D:\mart-pos\GEMINI.md` | Antigravity-specific plan & safety gates |
| `docs/Antigravity_Master_Playbook.pdf` | `[x]` Copied (18 pages, v1.0) | `D:\mart-pos\docs\Antigravity_Master_Playbook.pdf` | Sequenced phase protocol & commands |
| `docs/BLUEPRINT.pdf` | `[x]` Copied & fully read (50 pages, v1.0) | `D:\mart-pos\docs\BLUEPRINT.pdf` | Authoritative compliance, architecture, schema, UX, test, and phase spec |
| `docs/fbr/` (Official FBR docs) | `[ ]` Empty | `D:\mart-pos\docs\fbr\` | Verified FBR compliance (**Required before `GO 4`**) |
