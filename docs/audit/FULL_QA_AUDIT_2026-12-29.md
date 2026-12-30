# NEXUS — Pełny Audyt QA E2E (2026-12-29)

## 1. Podsumowanie wykonawcze
Przeprowadzono pełny audyt E2E działającej aplikacji NEXUS (`http://127.0.0.1:8787` + `http://localhost:5173/`): testy API na żywo, audyt bazy SQLite (`data/nexus.db`, backup: `data/backups/nexus.db.pre-qa-2026-12-29.bak`), przeklikanie UI w przeglądarce (`browser` subagent), weryfikację generatora wszystkich formatów artefaktów (`PDF`, `DOCX`, `XLSX`, `HTML`, `MD`) oraz sprawdzenia `typecheck:server`, `build` i testów Vitest.

**Werdykt:** **GOTOWY DO CODZIENNEJ PRACY (v1.0 lokalnie)** po wykonaniu 2 prostych kroków ręcznych opisanych w sekcji 5 (klucz Groq / decyzja dla Ollama `qwen3:4b`).

---

## 2. Tabela wyników per obszar

| Obszar | Status | Dowód / obserwacja |
|---|---|---|
| Backend Health / SQLite WAL | `PASS` | `GET /api/health` → `200 OK`, `schemaVersion: 23`, `journalMode: wal`, worker i scheduler uruchomione |
| Czat główny & PlusMenu | `PASS` (drobne `UX_ISSUE`) | `0` błędów JS w konsoli; `+` otwiera `Tryby`, `Kontekst`, `Akcje`, w tym `Generuj artefakt`. Przy wąskim oknie `1028px` przyciski `Proactive` i `Nowy czat` zachodzą na siebie (na `1440px` czysto) |
| Settings → AI Providers | `PASS` → `FIXED` | Wszystkie 5 kart (`Google Gemini`, `Groq (Free API)`, `OpenRouter`, `Google Antigravity`, `Ollama (Lokalnie)`). **Naprawiono:** ukryto `Rotation Pool` / `Add API Key` dla bezkluczowych providerów `antigravity` i `ollama` |
| Settings → Model Catalog | `PASS` | `456` modeli, liczniki: `Gemini (12)`, `Groq (0)`, `OpenRouter (427)`, `Antigravity (17)`, `Ollama (0)`; **zero** `gemini-2.5*` i **zero** `qwen3.8-27b:free` |
| Smart Router & `openrouter-catalog` | `PASS` → `FIXED` | Usunięty martwy `qwen/qwen3.8-27b:free`, `openrouter/free` przed `antigravity`, `ollama` ostatni; `429 limit: 0` bez zbędnej rotacji kluczy (`3600s` cooldown); `openrouter-catalog` cicho ponawia bez `Authorization` przy `401`/`403` |
| Antigravity CLI (`agy`) | `PASS` → `FIXED` | Naprawiono `spawn ENAMETOOLONG` na Windows (prompt przekazywany przez `stdin`, test z `45 000` znaków = PASS) |
| Migracja przestarzałych modeli w DB | `FIXED` | Wykryto i naprawiono **10** botów w `agent_configs` (`gemini-2.5-flash` → `gemini-4-hydrogen`), **5** szablonów `workflow_templates` oraz **1** zaległy cooldown `qwen3.8-27b:free` |
| Workflows (edytor + F5) | `PASS` → `FIXED` | `Research → PDF → Quiz` wczytuje `gemini-4-hydrogen`; zapis `savedId` w `localStorage` przywraca ostatni zapisany workflow po F5 |
| Generator Artefaktów (modal + Live Preview) | `PASS` | Układ 2-kolumnowy, Live Preview (`PDF`/`DOCX` A4, `XLSX` Dashboard, `PPTX` 16:9), live temat/stopka/źródła/watermark, input `Liczba stron` (`-`/`+`/chipy `Auto/2/4/6/8/12`), `Generuj` disabled dla `< 3` znaków |
| Generator Artefaktów (pliki) | `PASS` | Fail-closed walidacja przed zapisem + weryfikacja `pypdf`. Macierz testowa: `PDF` (238 KB, 2 str., 0 overflow), `DOCX` (31 KB), `XLSX` (9 KB, `Dashboard`/`Wyniki`/`Źródła`, `=SUM`, `=AVERAGE`, wykres), `HTML` (3 KB), `MD` (617 B) |
| Media Vault | `PASS` → `FIXED` | Usunięto **5 duplikatów** i **3 pliki testowe `sample_*`**; deduplikacja po `(filename, size_bytes)`. W UI: `7` unikalnych PDF-ów, wyszukiwarka, 9 filtrów, grupowanie `Dzisiaj`/`Wczoraj`/`Starsze` |
| Zaplanowane zadania | `PASS` → `FIXED` | `GET /api/workflows/schedules/enriched` → `200 OK`; brak surowego crona `0 8 * * *` w głównym widoku (polski picker + `Zaawansowane`). Pełny CRUD na żywo: `POST` → `GET` → `PUT` → `DELETE` = PASS |
| Learning Studio / Memory / Tasks / Workspaces / Connectors | `PASS` | `/api/learning/decks`, `/api/learning/study-guides`, `/api/memory`, `/api/tasks`, `/api/workspaces`, `/api/connectors` → wszystkie `200 OK` |
| Integracje MCP (NotebookLM / Google Flow / ComfyUI) | `PASS` | `/api/integrations/media-status` i `/api/mcp/status` → `200 OK` (`notebooklm` i `googleFlow` skonfigurowane lokalnie, niepołączone; `comfyui` offline) |
| Computer Use native sidecar (`cu.mjs`) | `EXTERNAL_ISSUE` | Zewnętrzna instalacja `D:\Apps\AntigravityComputerUse\...\StorageGuard.cs` zgłasza `ENOENT` (niezależne od kodu NEXUS) |

---

## 3. Naprawione błędy i zmienione pliki (limit ≤ 300 linii)

| Plik | Linie | Zmiana |
|---|---|---|
| `shared/database/db/migrateDeprecatedModels.ts` | 48 | Naprawiono migrację `agent_configs`, `workflow_templates` i czyszczenie cooldownu `qwen3.8-27b:free` (wcześniej celowała w nieistniejącą kolumnę `agents.ai_config_json` i zamieniała na `gemini-2.5-flash`) |
| `modules/agents/starterBots.ts` | 211 | Domyślny model startowy zmieniony z `gemini-3.8-flash` na `DEFAULT_ACTIVE_GEMINI_MODEL` (`gemini-4-hydrogen`) |
| `shared/providers/antigravity.ts` | 114 | `buildAntigravityInvocation()` — przekazywanie promptu przez `stdin` zamiast `argv` (`ENAMETOOLONG`) |
| `shared/providers/groq.ts` | 198 | Nowy provider Groq (Free API, SSE, `429`, `isFree: true`) |
| `shared/providers/ollama.ts` | 251 | Nowy provider Ollama (lokalny fallback, `num_ctx: 8192`, `qwen3:4b`) |
| `shared/providers/openrouter.ts` | 187 | Cichy fallback `/models` bez `Authorization` przy `401`/`403` |
| `shared/security/keyRotation.ts` | 122 | Cooldown per `(provider, keyId, modelId)`, wykrywanie `429 limit: 0`, obsługa bezkluczowej `ollama` |
| `modules/router/routerCandidates.ts` | 219 | Usunięty `qwen/qwen3.8-27b:free`, łańcuch `Gemini → Groq → OpenRouter → Antigravity → Ollama` |
| `modules/router/providerHealthRanker.ts` | 165 | Priorytet: konkretne modele chmurowe → `openrouter/free` → `antigravity` → `ollama` |
| `modules/workflows/workflowScheduleRoutes.ts` | 119 | Odporny `try/catch` i obsługa brakujących tabel / pól `NULL` |
| `modules/artifacts/artifactContentGenerator.ts` | 258 | Generowanie treści przez Smart Router + `searchWeb` oraz walidacja fail-closed |
| `modules/artifacts/artifactService.ts` | 285 | Walidacja przed zapisem + weryfikacja `pypdf` po renderowaniu PDF |
| `modules/media/vault/mediaVaultRepo.ts` | 214 | Deduplikacja po `(LOWER(filename), size_bytes)` i `relative_path` |
| `apps/frontend/src/components/settings/ProviderCard.tsx` | 207 | Podpowiedzi dla Groq i Ollama; ukrycie `Rotation Pool` dla bezkluczowych providerów |
| `apps/frontend/src/components/composer/ArtifactGeneratorModal.tsx` | 268 | Układ 2-kolumnowy, `Live Preview`, poprawiony input stron, SSE progress bar |
| `apps/frontend/src/components/composer/ArtifactLivePreview.tsx` | 233 | Pełny podgląd na żywo (`PDF`/`DOCX`/`XLSX`/`PPTX`, styl, stopka, źródła, watermark) |
| `apps/frontend/src/components/media/MediaVaultPanel.tsx` | 237 | Wyszukiwarka, filtry, grupowanie po dacie, przycisk `Wyczyść duplikaty` |
| `apps/frontend/src/components/schedules/ScheduledTasksPanel.tsx` | 270 | Polski harmonogram bez surowego crona w głównym widoku |
| `apps/frontend/src/components/workflows/WorkflowsPanel.tsx` | 300 | Persystencja `savedId` i hydratacja nodów po F5 |

---

## 4. Wyniki weryfikacji automatycznej
- `npm run typecheck:server`: **PASS** (0 błędów)
- `npm run build`: **PASS** (`dist` zbudowany czysto)
- `tests/server/workflowSchedules.test.ts`: **PASS**
- `tests/server/artifactGenerator.test.ts`: **PASS** (w tym test fail-closed na pustym `ArtifactSpec`)
- `tests/server/workflowModelPersistence.test.ts`: **PASS**
- `tests/server/antigravityStdinAndRouter.test.ts`: **PASS** (prompt `45 000` znaków przez `stdin`)
- `tests/server/groqOllamaAndFallbackChain.test.ts`: **PASS**
- `tests/server/migrateDeprecatedModels.test.ts`: **PASS**
- `tests/server/providerRecoveryAndMalformedCall.test.ts`: **10/10 PASS**
- `tests/server/providerWorkflowReliability.test.ts`: **9/9 PASS**

---

## 5. Rzeczy ręczne dla użytkownika
1. **Groq (Free API):** wygeneruj darmowy klucz na `https://console.groq.com/keys` i wklej go w **Settings → AI Providers → Groq (Free API)**.
2. **OpenRouter:** w `Rotation Pool` klucz `Default` ma status `Invalid` — warto go usunąć (działające klucze `API_KEY_1` / `API_KEY_2` pozostawić).
3. **Ollama (lokalny fallback pod 6 GB VRAM):** klient `0.40.26` jest zainstalowany, ale serwer jest wyłączony. Jeśli chcesz uruchomić Ollama i pobrać `qwen3:4b` (~2,6 GB) — odpowiedz **TAK**.
4. **NotebookLM / Google Flow / ComfyUI:** opcjonalnie zaloguj się do Google (NotebookLM/Flow) lub uruchom lokalne ComfyUI (`127.0.0.1:8188`).
5. **Drobne poprawki responsywności (nieblokujące):** na wąskim oknie `1028px` przyciski `Proactive`/`Nowy czat` w nagłówku czatu oraz pasek `Workflows` zawijają się ciaśniej niż na `1440px` — można je dopracować w kolejnej iteracji UX.
