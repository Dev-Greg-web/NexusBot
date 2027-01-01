<p align="center">
  <img src="docs/assets/nexus-logo-512.png" alt="NEXUS Logo" width="112" height="112" />
</p>

<h1 align="center">NEXUS</h1>

> **Stop juggling five disconnected AI tabs, broken copy-pasted scripts, and half-finished reports.** NEXUS is a local-first, cloud-ready multi-agent workspace that turns a single prompt into delegated research, validated workflows, persistent background missions, and ready-to-share PDF, DOCX, XLSX, PPTX, HTML, and Markdown artifacts.

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-amber.svg)](LICENSE)
[![Desktop: Windows .exe](https://img.shields.io/badge/Desktop-Windows%20.exe-blue.svg)](electron-builder.yml)
[![Cloud Ready: Render + Neon + R2](https://img.shields.io/badge/Cloud-Render%20%7C%20Neon%20%7C%20R2-emerald.svg)](docs/DEPLOY_RENDER_NEON_R2.md)
[![Audit Status](https://img.shields.io/badge/E2E%20Audit-GO%20(2026--12--30)-brightgreen.svg)](docs/audit/PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md)

[🇵🇱 Czytaj po polsku (`README.pl.md`)](README.pl.md) · [Architecture](ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Cloud Deploy](docs/DEPLOY_RENDER_NEON_R2.md) · [Launch Kit](docs/GITHUB_LAUNCH_KIT.md)

---

> **Note about Windows SmartScreen / Defender:**  
> `NEXUS-Setup-0.1.0.exe` is an unsigned indie build (no paid EV code-signing certificate yet), so Windows Defender SmartScreen may display *"Windows protected your PC / Unknown publisher"*.  
> If you downloaded the installer directly from this repository's [Releases](https://github.com/Dev-Greg-web/NexusBot/releases) page, click **More info → Run anyway** — or inspect the source code and build it yourself with `npm run build:exe`.

## Demo (15s Highlight)

![NEXUS 15-second promo demo](docs/assets/nexus-demo-promo-15s.gif)

🎬 **Watch the full 51-second walkthrough:** [`docs/assets/nexus-demo.webm`](docs/assets/nexus-demo.webm) · Social MP4: [`docs/assets/nexus-demo-promo-15s.mp4`](docs/assets/nexus-demo-promo-15s.mp4)

| Dashboard & Bots | Dual-Bot Synthesis | Artifact Live Preview |
| :---: | :---: | :---: |
| ![Dashboard](docs/assets/01-dashboard.png) | ![Dual-Bot](docs/assets/02-dual-bot.png) | ![Artifact Preview](docs/assets/03-artifact-preview.png) |

| Workflows DAG Editor | PERSISTENT Mission Report | Media Vault (HTML / PDF) |
| :---: | :---: | :---: |
| ![Workflows](docs/assets/04-workflows.png) | ![Persistent Report](docs/assets/05-persistent-report.png) | ![Media Vault](docs/assets/06-media-vault.png) |

---

## Quick Start (3 Commands — Zero API Keys Required)

Try NEXUS safely on an isolated demo database (`data/demo/`) with sample bots, Dual-Bot chats, DAG workflows, a completed `PERSISTENT` mission report, and real generated artifacts:

```powershell
git clone https://github.com/<your-username>/NexusBot.git
cd NexusBot
npm install && npm run demo
```

For full local mode with your own API keys:

```powershell
Copy-Item .env.example .env   # add your own keys (.env is gitignored)
npm run dev:all
```

- Web UI: `http://localhost:5173`
- Backend API: `http://127.0.0.1:8787` (`GET /api/health`)

---

## Key Features

- **Smart Router & Multi-Provider Resilience:** `Gemini`, `Groq`, `OpenRouter` (`openrouter/free` / `auto`), `AntiGravity` (`stdin` piping for large prompts), and local `Ollama` (`qwen3:4b`) — with per-key-per-model cooldowns, automatic `max_tokens` reduction on `402`, and a fail-closed **Emergency Stop / killSwitch**.
- **Orchestrator Delegation:** `NEXUS Orchestrator` delegates to specialist bots with max depth `3`, cycle protection, and live `BotDelegationCard` status.
- **Chat Modes & `@`-Tools:** Standard chat, Temporary/Incognito, **Dual-Bot** side-by-side comparison with single synthesis, plus `@web_search`, `@code_runner`, `@memory`, `@files`, and `@system_info`.
- **Artifact Generator (6 Formats):** 2-column Live Preview with page count, themes, and watermark controls for **PDF** (Playwright Unicode), **DOCX**, **XLSX** (Dashboard, formulas, charts), **PPTX**, interactive **HTML/Canvas**, and **Markdown**.
- **Visual Workflows DAG:** `Trigger`, `Agent`, `Document PDF/DOCX/XLSX`, `Quiz / Fiszki`, `Condition / llm_judge`, and `Output / Vault` nodes with multi-add/delete, `Ctrl+Z`/`Y`, `PUT` save (no duplicates), and `{{topic}}` substitution.
- **PERSISTENT Background Missions:** Autonomous, monitor, or supervised modes with live progress updates without manual refresh, `awaiting_approval` safety gates for risky/financial actions, and 3-layer Markdown reports.
- **Media Vault & Productivity:** Deduplicated Vault with search, filters, date grouping, pin protection, inline PDF/HTML/MD preview, Learning Studio, shared Memory, Scheduled Tasks, Mission Control, and Command Palette (`Ctrl+K`).
- **Desktop Dock (Dynamic Island)** *(Windows-local)*: Floating Electron overlay on the Windows desktop with live bot statuses, quick chat, completion notifications, and a system tray menu.
- **Computer Use (`desk-mcp`)** *(Windows-local)*: Autonomous Windows desktop control (mouse, keyboard, windows) protected by `DesktopControlArbiter`, Focus Guard, user approvals, and `Emergency Stop`.
- **`NEXUS Live` (formerly Skydive)** *(Windows-local)*: Interactive live session (voice + screen observation + annotations + user barge-in + local `whisper.cpp` STT / TTS, `FREE_ONLY` policy).

---

## Architecture

```mermaid
flowchart LR
  UI["Frontend (React 19 + Vite + Tailwind)"] -->|HTTP / SSE / WS| API["Backend (Node HTTP/WS)"]
  DOCK["Electron Companion / Windows .exe"] -->|Bearer Token| API
  API --> ROUTER["Smart Router + Kill Switch"]
  ROUTER --> PROV["Gemini / Groq / OpenRouter / AntiGravity / Ollama"]
  API --> WF["Workflows DAG & Scheduler"]
  API --> MIS["PERSISTENT Missions Runner"]
  API --> ART["Artifact Engine (Playwright + Python builders)"]
  API --> DB[("SQLite v25 (local) / Neon Postgres v8 (cloud)")]
  API --> VAULT[("data/media (local) / Cloudflare R2 (cloud)")]
```

---

## Desktop Installer (Windows `.exe`) & Cloud 24/7

- **Build Windows NSIS Installer (`release/NEXUS-Setup-0.1.0.exe`):**
  ```powershell
  $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
  npm run build:exe
  ```
  Configured via [`electron-builder.yml`](electron-builder.yml) — strictly excludes `data/`, `.env*`, `.nexus-*`, `tests/`, `tmp/`, `docs/`, and `*.zip`.
- **Deploy 24/7 in the Cloud (Render + Neon PostgreSQL + Cloudflare R2):**
  See [`docs/DEPLOY_RENDER_NEON_R2.md`](docs/DEPLOY_RENDER_NEON_R2.md). Desktop-only endpoints return `unavailable_in_cloud` cleanly without leaking local paths.

---

## Documentation & Verification

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — module boundaries & import map (new/edited `.ts/.tsx/.js` files follow the `<= 300` line limit).
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — development workflow, testing, and non-commercial licensing note.
- [`docs/audit/PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md`](docs/audit/PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md) — E2E audit (`GO`).
- [`docs/audit/RELEASE_PACKAGE_2026-12-30.md`](docs/audit/RELEASE_PACKAGE_2026-12-30.md) — release package report.

```powershell
npm run typecheck:server
npm run test:fast
npm run verify:release
```

---

## License (Non-Commercial)

This project is **source-available (public source code, free for personal & noncommercial use)** under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

- **Allowed:** free personal, educational, research, and non-profit use.
- **Not allowed:** selling, commercial distribution, paid SaaS hosting, or commercial internal deployment without prior written permission from the author.
- **Commercial licensing:** contact the repository author to inquire about a commercial license.
