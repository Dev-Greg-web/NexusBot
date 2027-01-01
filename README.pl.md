<p align="center">
  <img src="docs/assets/nexus-logo-512.png" alt="NEXUS Logo" width="112" height="112" />
</p>

<h1 align="center">NEXUS</h1>

> **Koniec z przełączaniem między pięcioma kartami AI, ręcznym kopiowaniem skryptów i niedokończonymi raportami.** NEXUS to lokalny i gotowy do chmury workspace wieloagentowy, który zamienia jedno polecenie w delegowany research, zwalidowane workflowy DAG, autonomiczne misje w tle oraz gotowe pliki PDF, DOCX, XLSX, PPTX, HTML i Markdown.

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-amber.svg)](LICENSE)
[![Desktop: Windows .exe](https://img.shields.io/badge/Desktop-Windows%20.exe-blue.svg)](electron-builder.yml)
[![Cloud Ready: Render + Neon + R2](https://img.shields.io/badge/Cloud-Render%20%7C%20Neon%20%7C%20R2-emerald.svg)](docs/DEPLOY_RENDER_NEON_R2.md)
[![Audit Status](https://img.shields.io/badge/E2E%20Audit-GO%20(2026--12--30)-brightgreen.svg)](docs/audit/PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md)

[🇬🇧 English version (`README.md`)](README.md) · [Architektura](ARCHITECTURE.md) · [Współpraca](CONTRIBUTING.md) · [Deploy w chmurze](docs/DEPLOY_RENDER_NEON_R2.md) · [Launch Kit](docs/GITHUB_LAUNCH_KIT.md)

---

## Demo (15 s skrót)

> **Informacja o Windows Defender / SmartScreen:**  
> Instalator `NEXUS-Setup-0.1.0.exe` nie posiada płatnego certyfikatu podpisu cyfrowego (*code-signing*), dlatego Windows SmartScreen może wyświetlić komunikat *„System Windows ochronił ten komputer / Nieznany wydawca”*.  
> Jeśli plik pochodzi prosto z oficjalnej zakładki [Releases](https://github.com/Dev-Greg-web/NexusBot/releases) w tym repozytorium, kliknij **Więcej informacji → Uruchom mimo to** (albo zbuduj go samodzielnie z kodu poleceniem `npm run build:exe`).

![NEXUS 15-sekundowe demo promocyjne](docs/assets/nexus-demo-promo-15s.gif)

🎬 **Pełne nagranie 51 s:** [`docs/assets/nexus-demo.webm`](docs/assets/nexus-demo.webm) · Wersja MP4 (X/Reddit/LinkedIn): [`docs/assets/nexus-demo-promo-15s.mp4`](docs/assets/nexus-demo-promo-15s.mp4)

| Dashboard i pasek botów | Dual-Bot z syntezą | Generator artefaktów (Live Preview) |
| :---: | :---: | :---: |
| ![Dashboard](docs/assets/01-dashboard.png) | ![Dual-Bot](docs/assets/02-dual-bot.png) | ![Generator](docs/assets/03-artifact-preview.png) |

| Edytor Workflows DAG | Tryb PERSISTENT i raport | Media Vault (HTML / PDF) |
| :---: | :---: | :---: |
| ![Workflows](docs/assets/04-workflows.png) | ![PERSISTENT](docs/assets/05-persistent-report.png) | ![Media Vault](docs/assets/06-media-vault.png) |

---

## Szybki start (3 komendy — zero kluczy API na start)

Przetestuj NEXUS bezpiecznie na odizolowanej bazie demo (`data/demo/`) z przykładowymi botami, rozmową Dual-Bot, workflowami DAG, ukończoną misją `PERSISTENT` i wygenerowanymi artefaktami:

```powershell
git clone https://github.com/<your-username>/NexusBot.git
cd NexusBot
npm install && npm run demo
```

Uruchomienie pełnego trybu lokalnego z własnymi kluczami API:

```powershell
Copy-Item .env.example .env   # uzupełnij własne klucze (.env jest w .gitignore)
npm run dev:all
```

- Interfejs webowy: `http://localhost:5173`
- Backend API: `http://127.0.0.1:8787` (`GET /api/health`)

---

## Kluczowe funkcje

- **Smart Router i odporność na błędy:** `Gemini`, `Groq`, `OpenRouter` (`openrouter/free` / `auto`), `AntiGravity` (prompt przez `stdin` bez `ENAMETOOLONG`) oraz lokalna `Ollama` (`qwen3:4b`) — cooldown per-key-per-model, automatyczne obniżanie `max_tokens` przy `402` i **Emergency Stop / killSwitch**.
- **Delegowanie `NEXUS Orchestrator`:** limit głębokości `3`, ochrona przed cyklem, żywa karta `BotDelegationCard`.
- **Tryby czatu i `@`-narzędzia:** zwykły czat, Temporary/Incognito, **Dual-Bot** (2 kolumny + `Synteza obu botów`), `@web_search`, `@code_runner`, `@memory`, `@files`, `@system_info`.
- **Generator Artefaktów (6 formatów):** 2-kolumnowy **Live Preview**, `Liczba stron`, motywy i `WatermarkConfig` dla **PDF** (Playwright Unicode), **DOCX**, **XLSX** (Dashboard, formuły, wykresy), **PPTX**, interaktywnego **HTML/Canvas** i **Markdown**.
- **Workflows DAG:** węzły `Trigger`, `Agent`, `Document PDF/DOCX/XLSX`, `Quiz / Fiszki`, `Condition / llm_judge`, `Output / Vault`, multi-add/delete, `Ctrl+Z`/`Y`, zapis `PUT` bez duplikatów, podstawianie `{{topic}}`.
- **Tryb `PERSISTENT`:** autonomiczne misje w tle z żywym odświeżaniem bez `F5`, bramką bezpieczeństwa `awaiting_approval` dla ryzykownych akcji oraz 3-warstwowym raportem Markdown.
- **Media Vault i produktywność:** deduplikacja, wyszukiwarka, filtry, grupowanie po dacie, przypinanie, podgląd `PDF`/`HTML`/`MD`, Learning Studio, Memory, Zaplanowane zadania, Mission Control i Command Palette (`Ctrl+K`).
- **Desktop Dock (Dynamic Island)** *(Windows-local)*: pływający overlay Electron na pulpicie Windows z żywymi statusami botów, szybkim czatem i menu zasobnika systemowego.
- **Computer Use (`desk-mcp`)** *(Windows-local)*: autonomiczne sterowanie pulpitem Windows (mysz, klawiatura, okna) chronione przez `DesktopControlArbiter`, Focus Guard, zgody użytkownika i `Emergency Stop`.
- **`NEXUS Live` (dawniej Skydive)** *(Windows-local)*: interaktywna sesja na żywo (głos + obserwacja ekranu + adnotacje + przerwania użytkownika + lokalne `whisper.cpp` STT / TTS, polityka `FREE_ONLY`).

---

## Architektura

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

## Instalator Windows `.exe` i Chmura 24/7

- **Budowa instalatora NSIS (`release/NEXUS-Setup-0.1.0.exe`):**
  ```powershell
  $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
  npm run build:exe
  ```
  Plik [`electron-builder.yml`](electron-builder.yml) wyklucza `data/`, `.env*`, `.nexus-*`, `tests/`, `tmp/`, `docs/` oraz `*.zip`.
- **Deploy 24/7 (Render + Neon PostgreSQL + Cloudflare R2):** instrukcja w [`docs/DEPLOY_RENDER_NEON_R2.md`](docs/DEPLOY_RENDER_NEON_R2.md).

---

## Licencja (Non-Commercial)

Projekt to **kod źródłowy dostępny publicznie — darmowy do użytku osobistego i niekomercyjnego** na licencji **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

- **Dozwolone:** darmowy użytek prywatny, edukacyjny, naukowy i non-profit.
- **Zabronione:** sprzedaż, dystrybucja komercyjna, płatny SaaS i użycie komercyjne bez pisemnej zgody autora.
- **Licencja komercyjna:** skontaktuj się z autorem repozytorium.
