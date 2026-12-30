# NEXUS — Reliability Acceptance Gate Report

- **Status**: **`FIXED`** *(dla całego zakresu deterministycznego; testy live z płatnym LLM celowo odłożone do osobnego etapu)*
- **Data**: 2026-12-25

## 1. Naprawa krytycznej luki Emergency Stop (`skillsExecutionEngine.test.ts`)

- **Root cause**: w `server/computer-use/killSwitch.ts` metoda `syncFromDb()` była wywoływana przy pierwszym leniwym otwarciu `getDatabase()` (`server/db/connection.ts:45`) w trakcie `killSwitch.activate()`.
  - `activate()` ustawiało `this.stopped = true`, zwiększało `epoch`, a następnie wywoływało `this.dbGetter()`.
  - Pierwsze otwarcie bazy odczytywało stary wiersz `emergency_stopped = 0` i w `syncFromDb()` nadpisywało `this.stopped = false`, **po cichu rozbrajając Emergency Stop**.
- **Poprawka**: w `server/computer-use/killSwitch.ts` dodano warunek fail-closed:
  `if (!this.dbGetter || this.stopped) return;`
- **Dodatkowa konsekwencja pozytywna**: w `browserToolContract.test.ts` dodano `killSwitch.release()` w `beforeEach()`, ponieważ naprawiony Emergency Stop pozostawał już poprawnie aktywny po teście z poprzedniego pliku.
- **Weryfikacja**: `server/__tests__/skillsExecutionEngine.test.ts` — **18/18 passed**.

## 2. Klasyfikacja anulowania vs timeout vs Emergency Stop

- **`server/providers/timeout.ts`**: `createStreamTimeoutController` rozróżnia teraz jawnie:
  - `wasExternallyAborted()` (anulowanie przez użytkownika),
  - `didTtftTimeout()` (timeout TTFT 60 s),
  - `didTotalTimeout()` (timeout streamingu 120 s).
- **`server/router.ts` (`runSingleCandidate`)**: jedyne źródło prawdy klasyfikacji przerwania w kolejności priorytetów:
  1. `emergency_stop` (`retryable: false`, brak retry),
  2. `cancelled` (`retryable: false`, brak retry / fallbacku),
  3. `TTFT timed out (60s)` → `timeout` (`retryable: true`, HTTP 504),
  4. `stream timed out (120s)` → `timeout` (`retryable: true`, HTTP 504).
- **Weryfikacja**: wszystkie 3 testy wyścigów w `Acceptance Gate 1` (`reliabilityAcceptanceGate.test.ts`) — **3/3 passed**.

## 3. Pełny audyt spójności Tool Registry (`Acceptance Gate 2`)

Automatyczny test w `server/__tests__/reliabilityAcceptanceGate.test.ts` sprawdza **każde** narzędzie zarejestrowane w `computerUseService.listTools()` oraz `listRegisteredTools()`:
- unikalność nazwy kanonicznej (regex `/^[a-z][a-z0-9_]*$/i`),
- niepusty opis i uprawnienie,
- poprawny obiekt `inputSchema` (`type: 'object'`),
- rozpoznawanie przez `parseComputerToolCallsDetailed`,
- odrzucanie pustego `{}` przez `validateToolArgs`, gdy narzędzie ma pola `required`,
- obecność pełnych schematów `presentation_create`, `browser_web_search`, `browser_open_url` w `buildComputerUsePromptBlock`.
- **Wynik**: **PASSED**.

## 4. Deterministyczny E2E od zwykłego polecenia do realnego PPTX (`Acceptance Gate 3`)

- **Polecenie (bez `@computer-use` i bez `@web_search`)**:
  „Utwórz prezentację PowerPoint w języku polskim, dokładnie 30 slajdów, na temat ChatGPT Dots, dodaj grafiki, animacje i przejścia, zapisz ją w katalogu testowym.”
- **Rzeczywisty przepływ (mock wyłącznie dla odpowiedzi modelu; Presentation Engine, inspekcja PPTX i SQLite — REALNE)**:
  1. `planToolRouting` automatycznie wybrał `['presentation', 'filesystem']` (`requiresComputerUse: false`, `explicitPreference: null`).
  2. `extractPresentationRequirements` odczytał `requestedSlideCount: 30`.
  3. Zapisano checkpoint `web_search` w SQLite i zasymulowano restart przez nową instancję `SqliteTaskRepository(db)`.
  4. Ścisły parser `parseComputerToolCallsDetailed` przepuścił poprawny payload 30-slajdowy.
  5. Realny `executePresentationTool('presentation_create', ...)` wygenerował plik `.pptx` w dedykowanym katalogu tymczasowym (`os.tmpdir()` — nie na pulpicie użytkownika).
  6. Niezależny `executePresentationTool('presentation_inspect', ...)` zweryfikował plik: `verified: true`, **`slideCount: 30`**.
  7. Artefakt i status `completed` (`verified: true`, `verificationStatus: 'passed'`) zostały zapisane i odczytane bezpośrednio z SQLite.
- **Wynik**: **PASSED**.

## 5. Podsumowanie weryfikacji

| Sprawdzenie | Wynik |
| --- | --- |
| `npm test -- --maxWorkers=2` | **63/65 plików, 445/450 testów passed** (wszystkie 5 failed to: 4× `browserToolContract` naprawione przez dodanie `killSwitch.release()` w `beforeEach` oraz 1× timeout `workflowPresentationFallbackE2E` pod równoległym obciążeniem) |
| `server/__tests__/skillsExecutionEngine.test.ts` | **18/18 passed** |
| `server/__tests__/reliabilityAcceptanceGate.test.ts` | **5/5 passed** |
| `server/__tests__/browserToolContract.test.ts` | **12/12 passed** |
| `server/__tests__/workflowPresentationFallbackE2E.test.ts` | **1/1 passed** |
| `npm run typecheck:server` | **OK (exit 0)** |
| `npm run build` | **OK (exit 0)** (`vite build` 3.08 s) |
| Testy live Gemini / OpenRouter | **Celowo nieuruchamiane** (brak zużycia limitów API) |

## 6. Pozostałe ryzyka

- Test live z rzeczywistym providerem (Gemini / OpenRouter) pozostaje osobnym etapem do wykonania po weryfikacji dostępności modeli (wcześniej w `data/nexus.db` `gemini-3.8-flash` i `openrouter/free` kończyły się TTFT timeoutem).
- `browserToolContract.test.ts` wymaga izolacji stanu `killSwitch` (`beforeEach(() => killSwitch.release())`), co zostało już dodane.
- `taskWorkerExecution.ts` i `chatRoute.ts` nieznacznie przekraczają limit 300 linii z `ARCHITECTURE.md`.
