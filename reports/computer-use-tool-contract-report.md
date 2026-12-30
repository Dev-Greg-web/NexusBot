# NEXUS — Computer Use Tool Contract Repair Report

## 1. Potwierdzona przyczyna błędu (`run-1798159302156-556ev`)

- **Błąd w `data/nexus.db` (`task-1798159301566-1ynir` / `run-1798159302156-556ev`):**
  `INVALID_TOOL_ARGUMENTS: Computer Use call rejected: Unknown Computer Use tool "computer_type".`
- **Czy `computer_type` powinno istnieć?** **Tak.** `computer_type` jest jednym z **46 kanonicznych narzędzi `desk-mcp`** (potwierdzone sondą `DeskMcpClient.listTools()` na `node_modules/desk-mcp/server.mjs`). Schemat: `{ text: string (required), inputMode?: "unicode" | "paste", delayMs?: integer (0..500) }`.
- **Dlaczego runtime je odrzucił:**
  1. W momencie wykonania zadania `desk-mcp` nie był uruchomiony (`running: false`, `connected: false`), więc `deskMcpManager.getDiscoveredTools()` zwracało `[]`.
  2. `computerUseService.listTools()` zwracało wyłącznie narzędzia lokalne + aktualnie odkryte narzędzia `desk-mcp` — bez żadnego narzędzia `computer_*`.
  3. `computerUseLoop.ts` budował `knownNames` z `computerUseService.listTools()` i przekazywał go do `parseComputerToolCallsDetailed(lastText, knownNames)`. Nazwa `computer_type` została odrzucona **przed** dotarciem do `computerUseService.executeTool(...)`, mimo że `executeToolAuthorized(...)` już posiadał leniwe uruchamianie `desk-mcp` (`deskMcpManager.start()`).
  4. `computerUsePrompt.ts` w stanie rozłączonym instrukcyjnie sugerował modelowi wywołanie `computer_screenshot` lub `computer_windows`, które również zostałyby odrzucone przez tę samą bramkę.
- **Dodatkowe rozbieżności wykryte podczas diagnozy:**
  - `computerUseService.ts` → `executeToolAuthorized()` sprawdzał tylko `LOCAL_FS_TOOLS`, `GIT_SAFE_TOOLS`, `BROWSER_TOOLS` i `PRESENTATION_TOOLS`, pomijając `DOCUMENT_TOOLS`, `AUDIO_TOOLS`, `NOTEBOOKLM_TOOLS`, `GEMINI_TOOLS` i `VIDEO_EDITING_TOOLS`, mimo że `listTools()` je ogłaszał i dispatcher miał dla nich gałęzie wykonania.
  - `computerUseService.ts` → `getStatus()` pomijał `DOCUMENT_TOOLS`, `BROWSER_TOOLS`, `AUDIO_TOOLS` i `CODE_RUNNER_TOOLS` w `toolCount` / `localFsToolCount` / `localShellToolCount`.
  - `computerUseToolCalls.ts` → błąd `Unknown Computer Use tool "<name>".` nie zawierał listy dostępnych operacji.

## 2. Kanoniczny rejestr narzędzi (jedno źródło prawdy)

- **`desk-mcp` (source: `desk_mcp`, 46 narzędzi odkrywanych dynamicznie z `deskMcpManager.getDiscoveredTools()`):**
  `computer_screenshot`, `computer_screeninfo`, `computer_permissions`, `computer_click`, `computer_move`, `computer_mouse_move`, `computer_drag`, `computer_scroll`, `computer_type`, `computer_key`, `computer_windows`, `computer_focus`, `computer_wait_window`, `computer_close_window`, `computer_launch`, `computer_read_screen`, `computer_element_at`, `computer_clipboard_get`, `computer_clipboard_set`, `computer_selftest`, `computer_bench`, `computer_desktop`, `computer_batch`, `computer_ocr`, `computer_find`, `computer_invoke`, `computer_set_value`, `computer_select`, `computer_read_table`, `computer_polyline`, `computer_select_text`, `computer_verify_state`, `computer_window_set_frame`, `computer_active_window`, `computer_key_down`, `computer_key_up`, `computer_wait`, `computer_wait_element`, `computer_mouse_button`, `computer_cursor`, `computer_browser_start`, `computer_browser_list`, `computer_browser_tree`, `computer_browser_descendants`, `computer_browser_click`, `computer_browser_eval`.
- **Narzędzia lokalne (`ComputerUseService.getLocalNonShellTools()`):**
  `LOCAL_FS_TOOLS`, `DOCUMENT_TOOLS`, `BROWSER_TOOLS`, `AUDIO_TOOLS`, `GIT_SAFE_TOOLS`, `PRESENTATION_TOOLS`, `NOTEBOOKLM_TOOLS`, `GEMINI_TOOLS`, `VIDEO_EDITING_TOOLS`.
- **Narzędzia powłoki (`ComputerUseService.getShellTools(settings)`):**
  `terminalEnabled ? [...LOCAL_SHELL_TOOLS, ...CODE_RUNNER_TOOLS] : [CODE_RUNNER_TOOLS[0]]`.
- **Jawne aliasy (`COMPUTER_TOOL_ALIASES` w `computerUseToolCalls.ts`):**
  - `presentationcreate` → `presentation_create`
  - `presentationinspect` → `presentation_inspect`
  - `presentationrender_previews` → `presentation_render_previews`
  - `presentationrenderpreviews` → `presentation_render_previews`
  - `fsread_file` → `fs_read_file`

## 3. Zmienione pliki

- [computerUseToolCalls.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUseToolCalls.ts)
  - Wyeksportowano `COMPUTER_TOOL_ALIASES` (`Object.freeze`).
  - Komunikat błędu nieznanego narzędzia zawiera listę dostępnych narzędzi: `Unknown Computer Use tool "<name>". Available tools: ...`.
- [computerUsePrompt.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUsePrompt.ts)
  - Usunięto sugestię wywołania `computer_screenshot` / `computer_windows`, gdy `desk-mcp` nie jest połączony; prompt rozróżnia stan `installed` (odkrywane na żądanie) vs `not installed`.
- [computerUseService.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUseService.ts)
  - Dodano wspólne metody `getLocalNonShellTools()` i `getShellTools(settings)` używane przez `listTools()`, `getStatus()` oraz `executeToolAuthorized()`.
- [computerUseLoop.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUseLoop.ts)
  - Gdy parser zgłosi `Unknown Computer Use tool `, a `desk-mcp` jest zainstalowany, niepołączony i nie trwa Emergency Stop, pętla uruchamia `deskMcpManager.start()` (samo odkrycie narzędzi, bez lease GUI i bez mutacji okna), odświeża `listTools()` i ponawia parsowanie przeciwko rzeczywistemu rejestrowi `desk-mcp`.
- [computerUseToolContract.test.ts](file:///d:/FullStackRoad/NexusBot/server/__tests__/computerUseToolContract.test.ts)
  - Dodano 11 testów (pokrywających punkty 1–12 wymagań).

## 4. Testy i weryfikacja

- **Testy Computer Use (7 plików, 63/63 PASS):**
  - `computerUseToolContract.test.ts` (11/11)
  - `computerUseToolCalls.test.ts` (14/14)
  - `computerUse.test.ts` (9/9)
  - `desktopControlArbiter.test.ts` (10/10)
  - `desktopControlArbiterHardening.test.ts` (8/8)
  - `desktopFocusGuard.test.ts` (5/5)
  - `deskMcpExecutionLifecycle.test.ts` (6/6)
- **`npm run typecheck:server`:** PASS (0 błędów).
- **`npm run build`:** PASS (`vite build` ukończony w 2.72s).

## 5. Stan pełnego zestawu testów (`npm test`)

- Wynik równoległego `npm test`: **52 pliki PASS, 9 plików FAIL** (`406 passed, 12 failed`).
- Przyczyna większości porażek w równoległym uruchomieniu: domyślny `testTimeout: 5000ms` pod obciążeniem 61 równoległych workerów (`computerUseToolContract.test.ts` przeszedł 11/11 w izolacji).
- **Weryfikacja sekwencyjna 3 wskazanych plików (`--no-file-parallelism`):**
  - `computeriusSpecializations.test.ts`: **9/9 PASS** (problem obciążenia/timeoutu w trybie równoległym).
  - `workflowPresentationFallbackE2E.test.ts`: **1/1 PASS** (problem obciążenia/timeoutu w trybie równoległym).
  - `skillsExecutionEngine.test.ts`: **17/18 PASS, 1 FAIL** (linia 249: po `killSwitch.activate('test stop')` wywołanie `runCodeSafely(...)` zwróciło `ok: true` zamiast `ok: false` / `status: 'blocked'`). Jest to niezależna regresja w `server/skills/codeRunner.ts` (poza zakresem kontraktu Computer Use; nie modyfikowano).
- Pozostałe timeouty z równoległego `npm test`: `computerUseBrowserDispatch.test.ts`, `incompleteTagAndMaxTokens.test.ts`, `providerRecoveryAndMalformedCall.test.ts`, `regression.test.ts`, `workflowContinuation.test.ts`.

## 6. Rzeczywisty Windows E2E

- **Status: NOT RUN**
- **Dokładna przyczyna:**
  - `desk-mcp` jest zainstalowany i działa na poziomie odkrywania narzędzi (`node_modules/desk-mcp/server.mjs`, 46 narzędzi).
  - Lokalny backend (`http://127.0.0.1:8787/api/health`) odpowiadał (`installed: true, running: false, connected: false, toolCount: 42`), ale działała instancja sprzed zmian.
  - W tej sesji nie ma dedykowanego pustego okna testowego Notepad ani interaktywnej akceptacji użytkownika w panelu handoff — nie przejmowano aktywnego okna użytkownika i nie symulowano zgody.

## 7. Nierozwiązane problemy

1. Niezależny błąd w `skillsExecutionEngine.test.ts` (linia 249): `runCodeSafely()` nie zablokowało uruchomienia przy aktywnym `killSwitch`.
2. Pełny `npm test` w trybie równoległym przekracza 5000ms na kilku testach integracyjnych/E2E (do weryfikacji zwiększenie timeoutu w konfiguracji Vitest lub `--no-file-parallelism`).
## 8. Dodatkowa regresja — `task-1798160005801-4s21i` (Exact Live Failure)

### Potwierdzona przyczyna
- `task-1798160005801-4s21i` (`run-1798160006342-eybt3`) zakończył się w **6 ms** (`00:54:38.075Z` → `00:54:38.081Z`) po zakończeniu odpowiedzi modelu — `deskMcpManager.start()` **nie zostało wywołane**, ponieważ [taskWorkerExecution.ts](file:///d:/FullStackRoad/NexusBot/server/runtime/taskWorkerExecution.ts) (oraz [chatRoute.ts](file:///d:/FullStackRoad/NexusBot/server/routes/chatRoute.ts)) wywoływało `parseComputerToolCallsDetailed(...)` bezpośrednio **przed** wejściem do `runComputerUseLoop(...)`.
- W próbach 2 i 3 (`run-1798160083871-tp8g5`, `run-1798160104971-48ejw`) model fallback (`openrouter / openrouter/free`) dodatkowo wyhalucynował nazwę `computer_use` zamiast `computer_type`.

### Odpowiedzi diagnostyczne (1–7)
1. **Nazwy przekazane modelowi:** `computerUseService.listTools()` przefiltrowane uprawnieniami agenta — gdy `desk-mcp` był w stanie `STOPPED`, **0** narzędzi `computer_*` (tylko 39 lokalnych + 3 powłoki = 42 narzędzia).
2. **Nazwy otrzymane przez walidator:** `knownTools` w `taskWorkerExecution.ts:151` — identyczne 42 nazwy, **0** narzędzi `computer_*`.
3. **Nazwy widziane przez dispatcher:** `executeToolAuthorized()` nigdy nie został osiągnięty (odrzucenie nastąpiło wcześniej w `taskWorkerExecution.ts`).
4. **Narzędzia zwrócone przez rejestr Computer Use:** `/api/computer-use/status` potwierdziło `installed: true, running: false, connected: false, lifecycleState: "STOPPED", toolCount: 42, deskMcpToolCount: 0, localFsToolCount: 39, localShellToolCount: 3`.
5. **Czy lista narzędzi została pomylona z rejestrem narzędzi specjalistycznych:** **Nie.** `computerUseService.listTools()` jest jedynym rejestrem; wyglądał jak lista narzędzi specjalistycznych wyłącznie dlatego, że `deskMcpManager.getDiscoveredTools()` zwracało `[]`.
6. **Czy nazwy narzędzi są nadpisywane podczas fallbacku Gemini → OpenRouter:** **Nie.** `router.ts` nie zmienia `messages` ani nazw narzędzi; natomiast fallback `openrouter/free` na próbach 2–3 sam wygenerował błędną nazwę `computer_use`.
7. **Czy kontrakt zmienia się między próbą 1 a retry:** **Nie.** Na wszystkich 3 próbach `desk-mcp` pozostawał `STOPPED`, więc `knownTools` zawierało identyczny zestaw 42 nazw.

### Naprawa (wspólne źródło prawdy dla wszystkich 3 entrypointów)
- Dodano [computerUseToolDiscovery.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUseToolDiscovery.ts) (`parseComputerToolCallsWithDiscovery`) — nie dodaje aliasu dla `computer_type`; przy `Unknown Computer Use tool ` i zainstalowanym, niepołączonym `desk-mcp` uruchamia `deskMcpManager.start()` (wyłącznie discovery schematów, bez lease GUI i bez mutacji okna) i ponawia parsowanie przeciwko rzeczywistemu rejestrowi `desk-mcp`.
- Podpięto `parseComputerToolCallsWithDiscovery` w **wszystkich 3 miejscach**:
  - [computerUseLoop.ts](file:///d:/FullStackRoad/NexusBot/server/computer-use/computerUseLoop.ts)
  - [taskWorkerExecution.ts](file:///d:/FullStackRoad/NexusBot/server/runtime/taskWorkerExecution.ts)
  - [chatRoute.ts](file:///d:/FullStackRoad/NexusBot/server/routes/chatRoute.ts)
- Dodano test #13 w [computerUseToolContract.test.ts](file:///d:/FullStackRoad/NexusBot/server/__tests__/computerUseToolContract.test.ts) weryfikujący zgodność 4 warstw (prompt, registry, validator, dispatcher) dla dokładnego payloadu `{"text":"NEXUS E2E handoff approved"}` oraz jawne odrzucenie `computer_use`.

### Weryfikacja i live Windows E2E
- **Testy Computer Use (7 plików):** `64/64 PASS`.
- **`npm run typecheck:server`:** PASS.
- **`npm run build`:** PASS (`2.72s`).
- **Live Windows E2E (dokładny tekst `NEXUS E2E handoff approved`):** **NOT RUN** — wymaga pustego okna testowego Notepad oraz jawnej, ręcznej zgody użytkownika w UI handoff; nie przejmowano aktywnego okna użytkownika i nie symulowano zgody.

