# Pełny audyt E2E i bezpieczeństwa NEXUS Cloud (`https://nexos-app.onrender.com`)

**Data audytu:** 2026-12-30  
**Środowisko:** Render Free (512 MB RAM) + Neon PostgreSQL + Backblaze B2 / S3  
**Tryb:** **TYLKO AUDYT I RAPORT** (zero zmian w kodzie repozytorium i ustawieniach produkcji; hasła, tokeny i ciasteczka pominięte w raporcie).

---

## 1. Podsumowanie wykonawcze

| Kategoria | Wynik |
| --- | :---: |
| **`PASS`** | **19** |
| **`FAIL` (P0/P1)** | **8** |
| **`PARTIAL` (P2 / UX / ograniczenia)** | **9** |
| **`SECURITY_RISK`** | **3** (niski–średni poziom: nagłówki, `HEAD /`, 18 wywołań przed logowaniem) |
| **`CLOUD_UNSUPPORTED` (zgodnie z oczekiwaniem)** | **5** (`ollama`, `antigravity`, `desk-mcp`, `pick-folder`, lokalny głos/CDP) |

**Werdykt gotowości produkcji:** **NIE (NO-GO dla pełnej produkcji)** — podstawowe uwierzytelnianie, Neon PostgreSQL (`2 ms`), zero wycieków sekretów, 11 botów z `aiConfig` oraz `@code_runner` (Python 3.11.2 + Node v24.24.0) **działają**, ale **3 blokery P0** uniemożliwiają codzienną pracę w chmurze:
1. **`spawn python ENOENT`** blokuje generator artefaktów **PDF / DOCX / XLSX / PPTX** (wywołuje `python` zamiast `python3`).
2. **Storage R2 / Backblaze B2 zwraca `UnknownError`** (`GET /api/health/deep` → **`HTTP 503`**), a wygenerowany HTML ląduje w efemerycznym `/tmp/nexus-artifacts/`.
3. **Brak trwałości czatu po `F5`** — wiadomości z czatu nie zapisują się / nie odczytują się z Neon PostgreSQL po odświeżeniu strony.

---

## 2. Tabela wszystkich błędów (P0 → P1 → P2 → Bezpieczeństwo)

| Priorytet | Obszar | Kod / Błąd (dokładny) | Reprodukcja | Prawdopodobny plik w repo | Proponowana poprawka |
| --- | --- | --- | --- | --- | --- |
| **P0** | Generator artefaktów (`PDF`/`DOCX`/`XLSX`/`PPTX`) | **`spawn python ENOENT`** | Modal `+ → Generuj artefakt → PDF` (`POST /api/artifacts/generate`) | `Dockerfile`, `modules/artifacts/artifactService.ts:87,231`, `modules/documents/documentService.ts:45,144`, `modules/presentations/presentationEngineRunner.ts:135`, `modules/computer-use/specializationsSnapshot.ts:29`, `modules/media/audio/audioService.ts:31,91`, `modules/tasks/taskVerifierExtras.ts:53` | Wspólny helper `resolvePythonCmd()` (`'python3'` na Linux / `'python'` na Win) **oraz** `python-is-python3` w `Dockerfile` + jawne `pillow` w `pip3 install`. |
| **P0** | Storage (Backblaze B2 / S3) | **`HTTP 503`**, `storage: { provider: "r2", ok: false, error: "UnknownError" }` | `GET /api/health/deep` | `shared/storage/objectStorage.ts:163` + ENV na Renderze | Dodać `forcePathStyle: Boolean(config.endpoint)` dla endpointów innych niż Cloudflare R2 i zweryfikować `S3_ENDPOINT`, `S3_REGION`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` na Renderze; logować dokładny `$metadata`/`Code` w `headBucket()`. |
| **P0** | Trwałość czatu (Neon PostgreSQL) | Po `F5` czat pusty (`messages: []`, `threads: []`) | Wyślij wiadomość (`Groq GPT Oss 120B` → `"2 + 2 = 4."`) → `F5` | Trasa `POST /api/chat` / zapis wiadomości w `apps/backend/routes/chatRoutes*` | Podpiąć zapis wiadomości i wątków czatu pod `PgMessageRepository`, gdy `isCloudPostgresActive()`. |
| **P1** | UI **Pulpit** (Computer Use) | `TypeError: Cannot read properties of undefined (reading 'emergencyHotkey')` (`ErrorBoundary:Computer Use`) | Kliknij zakładkę **Pulpit** | `apps/frontend/src/components/computer-use/ComputerUsePanel.tsx:187` | Dodać optional chaining `status?.settings?.emergencyHotkey` oraz czysty ekran `unavailable_in_cloud` gdy `typeof status !== 'object'`. |
| **P1** | Auto-router w trybie cloud | Zawieszenie streamu (`Analizowanie… (3 kroki)` > 47 s na JS i > 22 s na Python) | Wysłanie `@code_runner` bez bloku kodu ` ``` ` w trybie cloud | `modules/tools/universalToolRouter.ts` / capability guard | W trybie cloud nigdy nie wybierać `computer_use` (`desk-mcp`). |
| **P1** | Smart Router / martwe modele | `404` na `openrouter/meta-llama/llama-3.3-70b-instruct:free`, `429 limit: 0` na `gemini/gemini-4-carbon` | Zwykły czat na domyślnym modelu i `Groq GPT Oss 120B` | Rejestr fallbacków Smart Routera / konfiguracja domyślna | Usunąć martwe modele z listy fallbacków i poprawić szybkie omijanie `limit: 0`. |
| **P1** | `doc_create` schema mismatch | `Schema validation failed for "doc_create": Unknown parameter "includeFooter"` + zawieszenie > 24 s | Prompt PDF z czatu bez użycia modalu | `modules/documents/` / `toolRegistryBuiltins.ts` | Zsynchronizować prompt/schemat `doc_create` oraz dodać limit czasu/kroku na naprawę błędnego wywołania narzędzia. |
| **P1** | Workflow Continuation po `@code_runner` | Po `[verified]` (`QA_JS_21` / `QA_PY_42`) uruchamia `Workflow Continuation (1/2)` i wisi > 22 s | `@code_runner` z poprawnym blokiem ` ```js ` / ` ```python ` | `modules/chat/` / continuation guard | Traktować zweryfikowany wynik `code_runner` jako stan końcowy bez wymuszania pętli continuation. |
| **P2** | Karta błędu modelu | Nieaktualny przycisk **`"Switch to Gemini 2.5 Flash"`** | Karta błędu po `429` | Komponent karty błędu czatu (`apps/frontend/src/components/chat/`) | Zastąpić przyciskiem wskazującym aktywny model (`DEFAULT_ACTIVE_GEMINI_MODEL` / `openrouter/free`). |
| **P2** | `HEAD /` | **`HTTP 401 Unauthorized`** (`application/json`) | `curl -I https://nexos-app.onrender.com/` | `apps/backend/staticAssets.ts` | Obsłużyć `HEAD` razem z `GET` w `tryServeStaticFrontend`. |
| **P2** | UX przed logowaniem | **18 nieautoryzowanych żądań** (`401`/`403`) przed zalogowaniem (w tym `PUT /api/agents/nexus-orchestrator` i `EventSource /api/stream`) | Otwórz `https://nexos-app.onrender.com/` bez ciasteczka | `apps/frontend/src/App.tsx` + hooki bootstrapu | Bramkować start hooków API/SSE do momentu potwierdzenia sesji (`authReady`). |
| **P2** | Nagłówki HTTP (Security) | Brak `X-Frame-Options`, `Content-Security-Policy`, `Referrer-Policy`, `Strict-Transport-Security`; brak `X-Content-Type-Options: nosniff` na `/api/*` | `curl -i /api/health` i `GET /` | `apps/backend/index.ts` | Dodać domyślne security headers dla każdej odpowiedzi HTTP i SSE. |
| **P2** | `/api/workflows` | `0` zapisanych workflowów (UI pokazuje 4 niezapisane nody na canvasie) | `GET /api/workflows` | `shared/database/cloud/pgStarterSeed.ts` | Zweryfikować, czy najnowszy commit `fa3f4c9` wdrożył się na Renderze (na produkcji nie ma jeszcze `starter-workflow`). |
| **P2** | Artefakt HTML | Zapis do `/tmp/nexus-artifacts/...html` zamiast do Media Vault (B2/S3) | Modal `+ → Generuj artefakt → HTML` | `modules/artifacts/artifactService.ts` | Po naprawie B2/S3 zapisać artefakt do `ObjectStorage` i zarejestrować rekord w tabeli `media_items` (Postgres). |
| **P2** | Responsywność Canvas (`1028×908`) | Nakładanie się przycisków (`NEXUS` na bannerze; `Preview` na `Export`) | Otwórz `Podgląd na żywo (Canvas)` na oknie `1028×908` | `apps/frontend/src/components/canvas/CanvasPanel.tsx` / nagłówek | Dodać `flex-wrap` / `min-w-0` / ukrywanie etykiet tekstowych na mniejszych szerokościach. |
| **P2** | Hint `@code_runner` | Puste miejsce po `Dołącz blok  lub \`\`\`js ... \`\`\`` | `@code_runner` bez bloku kodu | `modules/tools/toolRunner.ts:230` | Poprawić escapowanie backticków w podpowiedzi dla Pythona. |
| **P2** | `/api/health/deep` | Brak pola `schemaVersion` w odpowiedzi `postgres` | `GET /api/health/deep` | `apps/backend/index.ts` | Dołączyć `schemaVersion` z `getPgSchemaVersion()`. |

---

## 3. Osobna sekcja: `spawn python ENOENT`

**Przyczyna źródłowa:**  
W `Dockerfile` (Debian `node:24-slim`) instalowany jest pakiet `python3` oraz `python3-pip`, **bez** `python-is-python3` (brak symlinku `/usr/bin/python`). W efekcie każde sztywne wywołanie `'python'` kończy się błędem `spawn python ENOENT` na Linuxie.

- **Co działa:** `@code_runner` (`modules/skills/codeRunner.ts:122`) używa `probeInterpreter(['python', 'py', 'python3'])` → wykrywa **`Python 3.11.2`** i wykonuje kod poprawnie (`QA_PY_42`, `260 ms`, `exit=0`).
- **Co pada przez hardcoded `'python'`:**
  1. `modules/artifacts/artifactService.ts:87, 231` → generowanie **`PDF`**, **`DOCX`**, **`XLSX`** (potwierdzone na żywo w modalu PDF: **`spawn python ENOENT`**).
  2. `modules/documents/documentService.ts:45, 144` → probe i obsługa dokumentów (`DOCX`/`PDF`/`XLSX`).
  3. `modules/presentations/presentationEngineRunner.ts:135` → generator **`PPTX`**.
  4. `modules/computer-use/specializationsSnapshot.ts:29` → probe dostępności `PPTX`.
  5. `modules/media/audio/audioService.ts:31, 91` → `edge_tts` probe i synteza.
  6. `modules/tasks/taskVerifierExtras.ts:53` → weryfikacja artefaktów.

**Rekomendowana naprawa (2 kroki):**
1. W `Dockerfile` dodać `python-is-python3` do `apt-get install` oraz jawnie dodać `pillow` do `pip3 install`.
2. W kodzie TS zastąpić hardcoded `'python'` wspólnym helperem `getPythonBin()` (`process.platform === 'win32' ? 'python' : 'python3'`).

---

## 4. Osobna sekcja: Bezpieczeństwo (OWASP + Cloud)

| Test | Wynik | Szczegóły |
| --- | :---: | --- |
| Publiczny `GET /api/health` | **PASS** | `200 OK`, `107–137 ms`, `mode: "cloud"`, `worker.running: true`, `scheduler.running: true`. |
| Ochrona 14 tras `/api/*` bez autoryzacji | **PASS** | Wszystkie **14/14** zwróciły **`401 Unauthorized`** (`/api/agents`, `/api/media`, `/api/workflows`, `/api/missions`, `/api/providers/status`, `/api/memory`, `/api/health/deep`, `POST /api/artifacts/generate`, `/api/workflows/schedules/enriched`, `POST /api/system/pick-folder`, `/api/models`, `/api/live/status`, `/api/computer-use/status`, `/api/stream`). |
| Błędne hasło `POST /api/auth/login` | **PASS** | `401 Unauthorized`, ogólny komunikat `{"ok":false,"error":"Invalid credentials."}`. |
| CORS (`Origin: https://evil.example`) | **PASS** | `403 Forbidden` (`Cross-origin request blocked by NEXUS_ALLOWED_ORIGINS.`). |
| Wycieki sekretów (15 endpointów API) | **PASS** | `leaked: false` dla `gsk_`, `AIza`, `sk-or-`, `DATABASE_URL`, `postgresql://`, `R2_SECRET` oraz hasła admina. |
| XSS (`dangerouslySetInnerHTML`) | **PASS** | **0** użyć w całym frontendzie (`MarkdownRenderer.tsx` buduje czyste węzły React). |
| `<iframe sandbox>` | **PASS** | `CanvasPanel.tsx:217`: `sandbox="allow-scripts"`; `MediaPreviewModal.tsx:252`: `sandbox="allow-scripts allow-forms allow-modals"` (brak niebezpiecznej pary `allow-scripts` + `allow-same-origin`). |
| Path Traversal (bez auth) | **PASS** | `/api/media/..%2F..%2Fetc%2Fpasswd` → **`401`**; `/../../etc/passwd` → SPA `index.html` (`200`, brak `/etc/passwd`). |
| `HEAD /` | **SECURITY_RISK (P2)** | Zwraca `401 Unauthorized` zamiast `200 OK`. |
| Nagłówki HTTP | **SECURITY_RISK (P2)** | `GET /` ma `x-content-type-options: nosniff`, brak `X-Frame-Options`, `CSP`, `Referrer-Policy`, `HSTS`; `/api/*` bez `nosniff`. |
| Ruch przed logowaniem | **SECURITY_RISK (P2)** | 18 żądań przed logowaniem (w tym `PUT /api/agents/nexus-orchestrator`). |
| Aktywny probe SSRF / traversal (auth POST) | **PARTIAL** | Ograniczenie narzędzia `webview_browser` (blokuje arbitralny `fetch` / `page.evaluate`); do zweryfikowania testem integracyjnym backendu. |

---

## 5. Macierz wyników E2E (obszary 1–9)

| # | Obszar | Status | Obserwacje i metryki |
| --- | --- | :---: | --- |
| **1** | Start, Login, `F5`, Neon Bootstrap | **PASS** | Login `200`, `POST /api/auth/session` `200`, `F5` utrzymuje sesję (`463 ms`), `0` błędów `401/403/404/500` po zalogowaniu. `11` botów z pełnym `aiConfig` (`workflow-architect` ukryty w rosterze czatu). `0` zapisanych workflowów. |
| **2** | Providerzy AI & Smart Router | **PARTIAL** | `gemini` (5 kluczy ENV, `jkTA`), `groq` (1 klucz ENV, `AZC2`), `openrouter` (4 klucze ENV, `59d9`) → `connected`. `ollama` i `antigravity` → `not_connected` (czytelny komunikat cloud). **`446` modeli**, **`0` przestarzałych** (`gemini-2.5-*`, `llama-3.3-70b-versatile`, `qwen/qwen3.8-27b:free`). Problemy: `404` fallback na `llama-3.3-70b-instruct:free`, `limit: 0` na `gemini-4-carbon`, stary przycisk `"Switch to Gemini 2.5 Flash"`. |
| **3** | Czat i narzędzia | **FAIL** | Odpowiedź działa (`Groq GPT Oss 120B` → `"2 + 2 = 4."`), ale **nie zapisuje się po `F5`**. `@code_runner` z blokiem kodu: JS **`QA_JS_21` (`439 ms`, `exit=0`)** i Python **`QA_PY_42` (`260 ms`, `exit=0`)** działają, ale wpadają w `Workflow Continuation (1/2)`. Bez bloku kodu auto-router zawiesza się na `desk-mcp` w cloud. |
| **4** | Generator Artefaktów i Canvas | **FAIL** | Modal `PDF` → **`spawn python ENOENT`**. Prompt `PDF` z czatu → błąd schematu `doc_create` (`includeFooter`). **`HTML` (modal)** → **`PASS`** (`5468 B`, `graphite_lime`, `openai/gpt-oss-120b`, zapis `/tmp/nexus-artifacts/`). **`Canvas Live Preview`** działa, ale ma kolizję w nagłówku przy `1028×908`. |
| **5** | Media Vault + Storage (B2 / S3) | **FAIL** | UI renderuje się czysto (`0 plików`), ale `/api/health/deep` zwraca **`503`**, `storage.ok = false`, `error = "UnknownError"`. |
| **6** | Workflows | **PARTIAL** | Widok renderuje się bez błędów (`200 OK`, 4 startowe nody na canvasie), ale `GET /api/workflows` zwraca `0` zapisanych rekordów. |
| **7** | Tryb `PERSISTENT` | **PASS (API/UI smoke)** | `GET /api/missions` → `200 OK` (`96 ms`), widok `Mission Control` działa bez błędów (`0 zadań`). |
| **8** | Pozostałe moduły & desktop guards | **PARTIAL** | `Zaplanowane` (`200`, zero HTTP 500), `Nauka` (`200`), `Pulse` (`200`, `shadow`), `Ustawienia` (`200`, obecny przycisk **`Importuj .env`**). **Błąd:** kliknięcie **Pulpit** uruchamia `ErrorBoundary:Computer Use` (`emergencyHotkey`). `GET /api/computer-use/status` poprawnie zwraca `unavailable_in_cloud`. |
| **9** | Wydajność (Render Free 512 MB) | **PASS** | `/api/health`: `93 ms`, `/api/providers/status`: `78 ms`, `/api/media`: `80 ms`, `/api/activity/snapshot`: `80 ms`, `/api/live/status`: `82 ms`, `/api/usage/summary`: `82 ms`, `/api/workflows`: `83 ms`, `/api/workflows/node-catalog`: `84 ms`, `/api/memory`: `86 ms`, `/api/computer-use/status`: `90 ms`, `/api/missions`: `96 ms`, `/api/agents`: `97 ms`, `/api/workflows/schedules/enriched`: `104 ms`, `/api/models`: `186 ms`, `/api/health/deep`: `369 ms` (`503`), `F5`: `463 ms`, `/api/stream` (SSE): `200 OK`. |

---

## 6. Potwierdzenie sprzątania (`[CLOUD-QA]`)

- Usunięto wszystkie widoczne wiadomości czatu `[CLOUD-QA]` z UI (`remainingDeleteBtns: 0`, `remainingCloudQaInDom: false`) i utworzono czysty `Nowy czat`.
- Zweryfikowano, że `/api/agents/nexus-orchestrator/messages`, `/api/agents/nexus-orchestrator/threads`, `/api/media`, `/api/memory`, `/api/missions` oraz `/api/workflows` zawierają **`0`** wpisów z prefiksem `[CLOUD-QA]`.
- *(Efemeryczny plik HTML `/tmp/nexus-artifacts/cloud_qa_test_chmury_nexus_1798626855015.html` znajduje się w ulotnym `/tmp` kontenera Render i nie jest zapisany w Neon ani w Media Vault.)*
