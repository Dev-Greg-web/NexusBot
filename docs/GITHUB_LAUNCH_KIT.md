# NEXUS — GitHub Launch Kit

Ready-to-paste copy and templates for publishing NEXUS publicly on GitHub.

---

## 1. Suggested GitHub Topics (10)

```text
ai-agents
multi-agent
workflow-automation
local-first
llm-router
electron
react
typescript
playwright
self-hosted
```

---

## 2. Release Notes — `v1.0.0` (Attach `release/NEXUS-Setup-0.1.0.exe`)

```markdown
## NEXUS v1.0.0 — Local-First Multi-Agent AI Workspace

**Highlights**
- **Smart Router & Fail-Closed Safety:** Routes across Gemini, Groq, OpenRouter (`openrouter/free` / `auto`), AntiGravity (`stdin` piping), and local Ollama (`qwen3:4b`) with per-key-per-model cooldowns, `402` `max_tokens` fallback, and Emergency Stop.
- **Dual-Bot Mode:** Side-by-side comparison of two models/bots with a single synthesis block.
- **Artifact Generator (6 formats):** 2-column Live Preview with page count, themes, and watermarks for PDF (Playwright Unicode), DOCX, XLSX (Dashboard, formulas, charts), PPTX, interactive HTML, and Markdown.
- **Visual Workflows DAG:** `Trigger`, `Agent`, `Document`, `Quiz / Fiszki`, `Condition / llm_judge`, and `Output / Vault` nodes with multi-add/delete, `Ctrl+Z`/`Y`, `PUT` save, and `{{topic}}` substitution.
- **PERSISTENT Background Missions:** Autonomous, monitor, and supervised modes with live updates without page reload, `awaiting_approval` safety gates, and 3-layer Markdown reports.
- **Isolated Demo Mode (`npm run demo`):** Try everything without API keys on `data/demo/`.
- **Windows Desktop Installer:** Attach `NEXUS-Setup-0.1.0.exe` (unsigned local NSIS build — Windows SmartScreen may show an unknown publisher warning).

**Quick Start**
- Desktop: download and run `NEXUS-Setup-0.1.0.exe`.
- Source / Demo: `npm install && npm run demo`.
- Cloud 24/7: follow `docs/DEPLOY_RENDER_NEON_R2.md`.

**Verification**
- `typecheck:server`: PASS
- `build`: PASS (`1860 modules`)
- `test:fast`: `178/178` files, `884/884` tests PASS
- `verify:release`: `7/7` checks PASS

**License**
PolyForm Noncommercial License 1.0.0 — free for personal, educational, and non-profit use. Commercial use requires permission.
```

---

## 3. Pinned GitHub Discussion — *Roadmap & Feature Requests*

```markdown
Welcome to **NEXUS**! 👋

This thread tracks upcoming ideas and community priorities. Please reply with:
1. **What workflow you're trying to automate**, and
2. **Which part feels slowest or missing right now.**

### Short-Term Roadmap
- [ ] Code-signed Windows installer & auto-updater (`electron-builder.yml`)
- [ ] Additional artifact themes & interactive HTML templates (`modules/artifacts/artifactThemes.ts`)
- [ ] More visual Workflow DAG starter templates & node options (`modules/workflows/workflowNodeCatalog.ts`)
- [ ] Enhanced Media Vault previews and export bundles (`apps/frontend/src/components/media/DocumentPreviewCard.tsx`)
- [ ] Expanded local Ollama model presets (`shared/providers/ollama.ts`)

Note: NEXUS is source-available under **PolyForm Noncommercial License 1.0.0** (free for personal, educational, and non-profit use).
```

---

## 4. Four `good first issue` Templates (Verified Repo Paths)

### Issue 1 — Add a new visual artifact theme preset
- **Labels:** `good first issue`, `enhancement`, `ui`
- **File:** `modules/artifacts/artifactThemes.ts`
- **Task:** Add a new high-contrast color palette preset (e.g. `slate_emerald` or `amber_obsidian`) following the existing theme object structure, verify contrast for PDF/HTML headers, and confirm it renders in the `Generuj artefakt` Live Preview.

### Issue 2 — Add a reusable search/filter preset or keyboard hint to Workflow Node Picker
- **Labels:** `good first issue`, `ux`, `workflows`
- **File:** `apps/frontend/src/components/workflows/WorkflowNodePicker.tsx`
- **Task:** Improve discoverability when searching nodes (e.g. Polish/English keyword aliases like `pdf`, `docx`, `quiz`, `flashcards`, `warunek`) and add a small keyboard hint for closing the picker with `Escape`.

### Issue 3 — Enrich demo seed with an extra example workflow or study guide
- **Labels:** `good first issue`, `documentation`, `demo`
- **File:** `scripts/demoData.ts`
- **Task:** Add one realistic, secret-free demo item (e.g. a second Learning Studio study guide or a 3-step `Research -> Summary -> Email Draft` workflow) and verify `npx vitest run tests/server/demoMode.test.ts` stays green.

### Issue 4 — Improve file metadata display in Media Vault document fallback card
- **Labels:** `good first issue`, `ui`, `media-vault`
- **File:** `apps/frontend/src/components/media/DocumentPreviewCard.tsx`
- **Task:** Display friendlier file-type labels (e.g. `"Prezentacja PowerPoint"`, `"Arkusz Excel"`, `"Dokument Word"`) and a subtle tip explaining why Office binaries download directly instead of opening in an `<iframe>`.

---

## 5. Launch Post Drafts

### Hacker News (`Show HN`)
> **Title:** Show HN: NEXUS – Local-first multi-agent workspace with Smart Router, DAG workflows, and 6-format artifacts
>
> **Body:**
> I built NEXUS because I got tired of bouncing between five AI chat tabs, losing context, and manually turning LLM outputs into clean PDFs, spreadsheets, or slide decks.
>
> It runs locally on Windows (SQLite WAL + React/Node + optional Electron `.exe`) or 24/7 in the cloud (Render + Neon Postgres + Cloudflare R2). Core pieces:
> - Multi-provider Smart Router (Gemini, Groq, OpenRouter, AntiGravity, local Ollama) with per-key/per-model cooldowns and a fail-closed Emergency Stop.
> - Dual-Bot side-by-side comparison with a single synthesis block.
> - Artifact generator with Live Preview for PDF (Playwright), DOCX, XLSX (formulas + charts), PPTX, interactive HTML, and Markdown.
> - Visual DAG workflow editor (`Trigger -> Agent -> PDF -> Quiz`) and `PERSISTENT` background missions with approval gates.
>
> You can try it in 3 commands with zero API keys using an isolated demo DB: `npm install && npm run demo`. License is PolyForm Noncommercial 1.0.0.
>
> **Question for HN:** When you run multi-agent workflows locally, what single failure mode annoys you the most — rate-limit fallbacks, tool-arg hallucinations, or observability/debugging?

### Reddit (`r/SideProject`, `r/opensource`, `r/LocalLLaMA`)
> **Title:** I built NEXUS — a local-first multi-agent workspace that generates PDF/DOCX/XLSX/PPTX/HTML artifacts & runs visual DAG workflows (zero-key demo mode)
>
> **Body:**
> Hey everyone! I've been building **NEXUS** to replace the messy loop of copying LLM answers across tabs into Word/Excel/PowerPoint.
>
> Highlights:
> - **Smart Router** across Gemini, Groq, OpenRouter (`openrouter/free`), AntiGravity, and local Ollama (`qwen3:4b`) with cooldowns and Emergency Stop.
> - **Dual-Bot mode** (2 models side-by-side + synthesis).
> - **6-format Artifact Generator** with 2-column Live Preview, themes, and watermarks.
> - **Visual Workflows DAG** (`Research -> PDF -> Quiz`) + **PERSISTENT** background missions with safety gates (`awaiting_approval`).
> - Ships with an **isolated demo mode** (`npm run demo` — zero API keys needed) and a Windows `.exe` installer config.
>
> Source-available under **PolyForm Noncommercial 1.0.0** (free for personal, educational, and non-profit use).
>
> *Feedback question:* If you were trying this for the first time, would you prefer a one-click Windows `.exe` with Ollama auto-detected, or a Docker Compose setup?

### X / Twitter
> Just shipped **NEXUS** — a local-first multi-agent AI workspace that turns prompts into delegated research, DAG workflows, background missions, and real PDF/DOCX/XLSX/PPTX/HTML files.
>
> Try it with zero API keys: `npm install && npm run demo`
>
> What's the one artifact format you wish AI tools generated reliably every single time?
>
> *(Attach `docs/assets/nexus-demo-promo-15s.mp4`)*
