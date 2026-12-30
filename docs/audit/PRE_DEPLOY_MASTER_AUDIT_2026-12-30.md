# NEXUS — Pełny Audyt E2E przed wdrożeniem (2026-12-30)

## Werdykt końcowy: **GO** (z jawnie oznaczonymi elementami `BLOCKED_ENV`)

- **Backup bazy przed audytem:** `data/backups/nexus-pre-audit-2026-12-30.db` (`218 939 392 B`) + `-wal`/`-shm`.
- **Stan bazy po audycie:** `data/nexus.db` `schemaVersion: 25`, `journalMode: "wal"`, zero pozostałości `[AUDIT-*]` (`persistent_missions: 1`, `workflows: 0`, `media_assets: 28`).
- **Sekrety / higiena repo:** zero wycieków kluczy w kodzie, logach (`data/tmp_out.log`, `data/tmp_err.log`) i plikach śledzonych; `.gitignore` i `.dockerignore` blokują `.env*`, `.nexus-*`, `data/`, `*.log`. Zero surowych `fetch('/api/...')` w UI poza `apps/frontend/src/utils/apiClient.ts`.
- **Limit `<= 300` linii:** 28/29 zmodyfikowanych/nowych plików mieści się w limicie (maks. 297 linii w `BotWorkspace.tsx`); jedyny plik lekko ponad limit to istniejący wcześniej `modules/missions/persistentMissionPlanner.ts` (316 linii fizycznych / 292 niepustych).

## 1. Wyniki weryfikacji statycznej i testów

| Komenda | Wynik | Dowód |
|---|---|---|
| `npm run typecheck:server` | **PASS** | Exit `0` (0 błędów) |
| `npm run build` | **PASS** | Exit `0`, `1860 modules transformed`, `built in 3.81s` |
| `npm run test:fast` (audyt wstępny) | 174/175 plików (`876/877`) | Jedyny fail: `integrationsAndFormats.test.ts:90` (polskie znaki w PDF) → **NAPRAWIONO** |
| Ciężkie suity (`presentation*.test.ts`, `reliabilityAcceptanceGate`, `universalToolRouter`) | **PASS** | `16 passed (16)` plików, `130 passed (130)` testów (`213.54s`) |
| Re-test regresyjny Paczki 1 (`vitest run` na 8 plikach) | **PASS** | `8 passed (8)` plików, `30 passed (30)` testów (`21.15s`): `integrationsAndFormats` (7/7), `persistentMissions` (8/8), `paczka1AuditFixes` (4/4), `workflowAgentFallback` (1/1), `postgresSchema` (4/4), `cloudAuth` (3/3), `regression` (2/2), `migrateDeprecatedModels` (1/1) |
| Smoke-test HTTP (`http://127.0.0.1:8787`) | **PASS** | 119 sprawdzeń, **0× `HTTP 5xx`**; `/api/live/status` i `/api/computer-use/status` 10/10 `HTTP 200` |
| Parity SQLite v25 vs Neon PostgreSQL v8 | **PASS** | `SQLITE_ONLY_TABLES: []`, `PG_ONLY_TABLES: []`, `postgresSchema.test.ts` 4/4 PASS |

## 2. Wykryte i naprawione problemy (P1 / P2)

| Obszar | Problem | Naprawa | Dowód |
|---|---|---|---|
| **PDF / polskie znaki** | Google Fonts (`latin`/`latin-ext`) dzieliło font na 2 subsety `.woff2`, przez co `pypdf` wstawiał spacje (`Za ż ó łć`). | `scripts/pdf_playwright_builder.py`: dla `pl`/`latin-ext` użyty jednolity systemowy font Unicode. | `integrationsAndFormats.test.ts` **7/7 PASS** |
| **PPTX w generatorze artefaktów** | `artifactService.ts` przekazywał niedozwolone pola `language`/`footerText`, brakowało `spec.plan`, a karty miały placeholdery `Punkt 1`/`Kluczowa teza`. | Nowy `modules/artifacts/artifactPptxSpec.ts` + aktualizacja `artifactService.ts` i `deriveCardTitle()`. | Live `POST /api/artifacts/generate` PPTX → **`HTTP 200` (`37 701 B`)**, następnie usunięty |
| **PDF `Liczba stron: 2`** | `artifactContentGenerator.ts:110` wymuszał `minSections = Math.max(8, pages * 3)` (przelewało 2 str. na 4). | Skalowanie `minSections` do `pages <= 2 ? 3 : Math.max(4, Math.min(20, pages * 2))`. | `typecheck:server` + `build` PASS |
| **Przestarzałe modele Gemini** | Hardcoded `gemini-3.8-flash` / `gemini-2.5-flash` w 4 plikach aktywnych. | Zamienione na `DEFAULT_ACTIVE_GEMINI_MODEL` (`systemOrchestrator.ts`, `learningStudyGuideService.ts`, `geminiService.ts`, `geminiTools.ts`). | `paczka1AuditFixes.test.ts` **4/4 PASS** |
| **Cloud Mode `/api/mcp/status`** | Zwracał lokalne ścieżki (`C:\Users\...`, `D:\...`) w trybie `cloud`. | `apps/backend/routes/integrationsStatusRoutes.ts`: zwraca `unavailable_in_cloud` bez ścieżek. | `paczka1AuditFixes.test.ts` **PASS** |
| **Workflow `Dodaj węzeł`** | Brak `ai:document` i `ai:quiz` w katalogu węzłów. | Dodane do `modules/workflows/workflowNodeCatalog.ts`. | Live `GET /api/workflows/node-catalog` potwierdzone |
| **Workflow `Agent Research` fallback** | Przy `auto` i błędzie/pustej odpowiedzi `groq`/`openrouter` zwracał `HTTP 500`. | `modules/workflows/workflowAgentNode.ts`: domyślny `DEFAULT_ACTIVE_GEMINI_MODEL` + hedged fallback. | `workflowAgentFallback.test.ts` **PASS** |
| **Nagłówek czatu (`1440×900`)** | Tytuł `NEXUS Orchestrator` ścinał się do `N`, a `Historia czatów` nachodziła na ikony. | `apps/frontend/src/components/BotWorkspace.tsx`: `@container` i progi responsywne. | Live Browser C4 re-test: **`178.7px`, zero kolizji** |
| **Media Vault podgląd `.docx`/`.xlsx`/`.md`** | Biały `<iframe>` i auto-pobieranie `.docx`. | Nowy `apps/frontend/src/components/media/DocumentPreviewCard.tsx` + `MediaPreviewModal.tsx` (`MarkdownRenderer` dla `.md`, karta pobierania dla Office). | `npm run build` PASS |
| **`/api/memory/entries/:id/revisions`** | Zwracał `200 []` zamiast `404` dla nieistniejącego ID. | `apps/backend/routes/memoryRoutes.ts`: zwraca `404`. | Live test `HTTP 404` |
| **Raport `PERSISTENT` (fence)** | Niedomknięty blok ```` ``` ```` potrafił wchłonąć nagłówek `## Podsumowanie wykonania`. | `modules/missions/persistentMissionAuditor.ts`: automatyczne domknięcie nieparzystego ```` ``` ````. | `persistentMissions.test.ts` **8/8 PASS** |

## 3. Wyniki E2E na żywo w przeglądarce (`http://localhost:5173`)

- **Pass C1 (Czat, tryby, narzędzia):** Zwykły czat + F5 **PASS**, Incognito + F5 **PASS**, Dual-Bot (2 kolumny, 1× `Synteza obu botów`, 0 niechcianych `.docx`) **PASS**, `@web_search` (klikalne linki `<a>`) **PASS**, `@code_runner` (`1066`, bez surowego LaTeX) **PASS**, `@memory`/`@files`/`@system_info` obecne **PASS**.
- **Pass C2 (Artefakty 6 formatów):** Modal 2-kolumnowy Live Preview + `Liczba stron` + `WatermarkConfig` + natychmiastowe zamknięcie z paskiem postępu **PASS**; PDF, DOCX, XLSX (Dashboard, formuły, wykres), HTML, MD **PASS**; PPTX po naprawie **LIVE `HTTP 200`**.
- **Pass C3 (Workflows):** `Trigger`, `Agent`, `Document`, `Quiz/Fiszki`, `Condition`/`llm_judge`, `Output/Vault`, multi-add, multi-delete (`Delete`), `Ctrl+Z`/`Y`, zapis `PUT` (zero duplikatów), `F5`, wykonanie z `{{topic}}` (zero `[object Object]`) **PASS**.
- **Pass C4 (`PERSISTENT` i moduły):** Realne wykonanie (`openrouter/openrouter/auto`, `groq/openai/gpt-oss-120b`, `8347 tok`), **żywe odświeżanie bez F5** (`Pracuje` → `2/3 passed` → `Zakończona` `3/3 passed`), etykieta `10 min` bez ucięcia, kontrolki `Pauza`/`Wznów`/`Uruchom krok teraz`/`Zakończ i pokaż raport`/`Usuń`, bramka `awaiting_approval`, `F5` **PASS**; Media Vault (grupowanie, wyszukiwarka, filtry, przypinanie, polski toast) **PASS**; `Zaplanowane` (`Codziennie o 08:00`, CRUD) **PASS**; `Nauka` (Markdown + F5) **PASS**; `Memory` **PASS**; `Mission Control` **PASS**; `Command Palette` **PASS**.
- Host-verified zrzuty ekranu (wybrane):
  - `browser_evidence/e15f308e-bd60-4b1b-8cd5-d9687d0ae926/final_step_48.png`
  - `browser_evidence/e15f308e-bd60-4b1b-8cd5-d9687d0ae926/final_step_102.png`
  - `browser_evidence/e15f308e-bd60-4b1b-8cd5-d9687d0ae926/final_step_187.png`
  - `browser_evidence/e15f308e-bd60-4b1b-8cd5-d9687d0ae926/final_step_250.png`

## 4. Elementy `BLOCKED_ENV` i uwagi higieniczne

- **`BLOCKED_ENV` — Computer Use (okna OS / Electron):** `ENOENT: D:\Apps\AntigravityComputerUse\f312e90c66\releases\1.0.6-2026-11-24T17-53-20-186Z-8a57a90d\server\native\StorageGuard.cs` (raporty diagnostyczne: `9a315d957a7d00ffe8398321`, `006ece0e2379b5d8127e0347`, `03f5c27f00c99c36b1845cda`).
- **`BLOCKED_ENV` — Ollama lokalnie:** daemon wyłączony (`127.0.0.1:11434`).
- **`BLOCKED_ENV` — MCP / media zewnętrzne:** `desk-mcp` zainstalowany (61 narzędzi, niepodłączony), `NotebookLM` i `Google Flow` skonfigurowane (wymagają sesji/logowania), `ComfyUI` offline (`127.0.0.1:8188`).
- **Uwaga higieniczna (nie usuwano plików użytkownika):** w repo znajdują się śledzone archiwa `.zip` (`apps.zip`, `modules.zip`, `scripts.zip`, `shared.zip`, `apps/desktop.zip`, `apps/frontend/src/components/workflows.zip`, `modules/connectors.zip`, `modules/workflows.zip`) oraz pusty plik `vite` (0 B).
- **Uwaga techniczna:** `workflow_runs` ma FK do `workflows(id)`, więc kliknięcie `Wznów od błędu` na niesapisanym szablonie zwraca `404`.
