# Contributing to NEXUS

Thank you for your interest in improving NEXUS! Contributions, bug reports, and feature ideas are welcome under the terms of the project license.

## 1. Local Setup (No API Keys Needed)

```powershell
git clone https://github.com/<your-username>/NexusBot.git
cd NexusBot
npm install
npm run demo
```

This starts NEXUS against an isolated demo database (`data/demo/nexus-demo.db`) so you never risk modifying real user data.

## 2. Running Checks

Before opening a pull request, make sure these pass:

```powershell
npm run typecheck:server
npm run build
npm run test:fast
```

For full verification (including architecture import integrity and Python document/presentation smoke checks):

```powershell
npm run verify:release
```

## 3. Code Rules & Architecture

- **Read [`ARCHITECTURE.md`](ARCHITECTURE.md)** first so new code lives in the right module.
- **Keep files small (`<= 300` lines)** for new or modified `.ts`, `.tsx`, and `.js` files. Split helpers cleanly when needed.
- **No raw `fetch('/api/...')` in UI components** — always go through `apps/frontend/src/utils/apiClient.ts` or domain API helpers.
- **Never commit secrets or user data** (`.env*`, `.nexus-*`, `data/`, cookies, API keys).

## 4. Reporting Bugs & Suggesting Features

- Open a GitHub Issue with clear reproduction steps, expected vs. actual behavior, and whether you ran `local`, `demo`, or `cloud` mode.
- Check [`docs/GITHUB_LAUNCH_KIT.md`](docs/GITHUB_LAUNCH_KIT.md) for starter `good first issue` ideas.

## 5. License Notice

NEXUS is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**. Commercial use, resale, and paid SaaS hosting are prohibited without prior written permission from the author. By submitting a contribution, you agree that your contribution may be distributed under the same license.

## Licensing & Relicensing

By submitting a pull request to this repository, you agree that your contribution is licensed under the current project license (`PolyForm Noncommercial 1.0.0`), and you grant the repository maintainer permission to relicense the project (including your contribution) under a more permissive open-source license such as `MIT` or `Apache-2.0` in the future.
