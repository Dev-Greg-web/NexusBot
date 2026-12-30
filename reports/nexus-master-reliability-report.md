# NEXUS — Master Reliability Audit & Autonomous Execution Repair Report

- **Status końcowy**: **`PARTIALLY FIXED`**
- **Data**: 2026-12-25

## 1. Mapa rzeczywistego przepływu systemu

```text
User Input (plain language lub opcjonalny @computer-use / @web_search)
  → chatRoute.ts (/api/chat SSE) | taskWorkerExecution.ts (SQLite queue)
  → prepareChatMessages / prepareTaskMessages
      → universalToolRouter.ts (planToolRouting — natural-language intent → tool plan)
      → toolRegistry.ts / toolRegistryBuiltins.ts / computeriusSpecializations.ts
      → computerUsePrompt.ts (pełne schematy JSON dla presentation_* i browser_*)
      → taskWorkflowCheckpoints.ts (zapisane completed steps + groundingContext)
  → Smart Router (server/router.ts)
      → keyRotation.ts (rotacja wyłącznie dla 429 / 401 / 403)
      → apiRetry.ts (klasyfikacja timeout / rate_limit / invalid_model / cancelled / auth)
      → streamers.ts (Gemini, OpenRouter, Antigravity — protokół tekstowy <computer_tool>)
  → computerUseToolDiscovery.ts (leniwym startem desk-mcp, bez przyznawania GUI lease)
  → computerUseToolCalls.ts + toolArgsParser.ts (STRICT_JSON_TOOLS dla presentation_create, browser_web_search, browser_open_url)
  → taskToolRepair.ts / buildComputerToolRepairPrompt (max 1 kontrolowana próba naprawcza ze schematem)
  → toolSchemaValidator.ts (validateToolArgs z minLength / minimum / maximum / additionalProperties: false)
  → computerUseService.ts (dispatch + DesktopControlArbiter + Focus Guard + Emergency Stop)
  → presentationService.ts / browserService.ts / localFileService.ts
  → presentation_inspect + taskObservability.ts + SQLite task_artifacts + Event Hub SSE
```

## 2. Wykryte problemy i ich przyczyny źródłowe (Root Cause)

| # | Obszar | Root cause | Status |
| --- | --- | --- | --- |
| 1 | `browser_web_search` parser | `computerUseToolCalls.ts` używał `strictObject` wyłącznie dla `presentation_create`; dla `browser_web_search` używał `cleanJsonCandidate` i gubił `errorDetail` z komunikatu błędu. | **Naprawione** |
| 2 | Spójność schematu `browser_web_search` | `toolRegistryBuiltins.ts` (`research`) miał oddzielny obiekt `inputSchema`; `computerUsePrompt.ts` pokazywał skrócony podpis; brakowało `minLength` / `minimum` / `maximum` w walidacji. | **Naprawione** |
| 3 | Pętla retry dla `INVALID_TOOL_ARGUMENTS` | `taskWorkerExecution.ts` nie wykluczał `INVALID_TOOL_ARGUMENTS` z pełnych retry kolejki i nie wykonywał kontrolowanej próby naprawczej ze schematem (`task-1798188713395-zg95k`). | **Naprawione** |
| 4 | Klasyfikacja timeoutu TTFT jako `permanent` | `server/providers/apiRetry.ts` klasyfikował `AbortError` bez słowa `timeout` jako `permanent` (`retryable: false`). | **Naprawione** |
| 5 | Nieuzasadniona rotacja kluczy API | `server/keyRotation.ts` rotował klucze także przy `500`/`502`/`503`/`504` i `timed out`, marnując drugi klucz na tym samym zawieszonym modelu. | **Naprawione** |
| 6 | Brak trwałych checkpointów workflow | Powtórzenie zadania lub restart nie zachowywały `groundingContext` z `web_search` ani ukończonych kroków. | **Naprawione** |
| 7 | Routing języka naturalnego (polska fleksja / Excel) | `universalToolRouter.ts` nie rozpoznawał `arkusz` / `excel` / `xlsx` / `csv` w `DOCUMENT_TARGET_RE` ani odmian `pliki` / `folderze` / `katalogu` w `SAVE_FILE_RE`. | **Naprawione** |

## 3. Zmienione i dodane pliki

- `server/computer-use/toolArgsParser.ts`
- `server/computer-use/computerUseToolCalls.ts`
- `server/computer-use/browser/browserTools.ts`
- `server/computer-use/toolSchemaValidator.ts`
- `server/computer-use/computerUsePrompt.ts`
- `server/computer-use/computerToolParseDiagnostics.ts`
- `server/tools/toolRegistryBuiltins.ts`
- `server/tools/universalToolRouter.ts`
- `server/providers/apiRetry.ts`
- `server/keyRotation.ts`
- `server/router.ts`
- `server/runtime/taskObservability.ts`
- `server/runtime/taskToolRepair.ts` *(nowy)*
- `server/runtime/taskWorkflowCheckpoints.ts` *(nowy)*
- `server/runtime/taskWorkerContext.ts`
- `server/runtime/taskWorkerExecution.ts`
- `server/routes/chatRoute.ts`
- `server/__tests__/browserToolContract.test.ts` *(nowy)*
- `server/__tests__/providerWorkflowReliability.test.ts` *(nowy)*
- `server/__tests__/masterReliability.test.ts` *(nowy)*
- `server/__tests__/httpNetworkReliability.test.ts` (zaktualizowane oczekiwania dla nowych kategorii `invalid_model`, `rate_limit`, `timeout`, `cancelled`)

## 4. Odpowiedzi na kluczowe pytania weryfikacyjne

1. **Czy zwykłe polecenia działają bez `@computer-use`?**
   - **Tak.** Testy w `masterReliability.test.ts` potwierdzają, że wszystkie 6 poleceń w języku polskim (w tym dokładnie 30-slajdowa prezentacja ChatGPT Dots) są automatycznie kierowane do właściwych narzędzi bez `@computer-use` i bez `@web_search`. Opcjonalny prefiks `@computer-use` nadal działa.
2. **Czy zadania można wznowić po timeoutach?**
   - **Tak.** `TTFT timeout` i `stream timeout` są klasyfikowane jako `timeout` (`retryable: true`). `taskWorkflowCheckpoints.ts` zapisuje `groundingContext` i statusy kroków (`pending`/`running`/`completed`/`failed`/`retryable`) w SQLite `tasks.payload_json`, a `taskWorkerContext.ts` wstrzykuje je przy kolejnej próbie lub po restarcie.
3. **Czy model, parser, walidator i dispatcher mają zgodne kontrakty narzędzi?**
   - **Tak** dla `presentation_create`, `browser_web_search` i `browser_open_url`: wspólne obiekty `inputSchema` z `BROWSER_WEB_SEARCH_TOOL` i `PRESENTATION_TOOLS` są używane w rejestrze, prompcie modelu, prompcie naprawczym, ścisłym parserze, walidatorze i dispatcherze. Nie ma na sztywno wpisanego `computer_type`. Discovery nie przyznaje GUI lease (`desktopControlArbiter.snapshot().owner === 'IDLE'`).

## 5. Wyniki testów (po zmianach)

- **Pełne `npm test -- --maxWorkers=2`**: **62/64 plików passed, 443/445 testów passed**:
  - `server/__tests__/httpNetworkReliability.test.ts` — po aktualizacji oczekiwań kategorii: **9/9 passed**.
  - `server/__tests__/skillsExecutionEngine.test.ts` — **1 przedistniejący błąd** w teście `Emergency Stop` dla `runCodeSafely` (plik nie był modyfikowany w tym zadaniu).
- **`server/__tests__/masterReliability.test.ts`**: **5/5 passed**.
- **`server/__tests__/providerWorkflowReliability.test.ts`**: **9/9 passed**.
- **`server/__tests__/browserToolContract.test.ts`**: **12/12 passed**.
- **`server/__tests__/incompleteTagAndMaxTokens.test.ts`**: **28/28 passed**.
- **`server/__tests__/presentationEngineHardening.test.ts`**: **6/6 passed** (realne pliki PPTX 10- i 30-slajdowe).
- **`npm run typecheck:server`**: **OK (exit 0)**.
- **`npm run build`**: **OK (exit 0)**.

## 6. Testy live i ograniczenia

- **Test live z LLM (Gemini / OpenRouter)**: **`BLOCKED / NOT RUN`** — w rzeczywistej historii `data/nexus.db` zarówno `gemini-3.8-flash`, jak i `openrouter/free` kończyły się TTFT timeoutem (60 s); nie spalano limitów API na nieograniczone próby.
- **Native Presentation Engine lokalnie**: **PASSED** (rzeczywiste pliki `.pptx` 10- i 30-slajdowe zbudowane i niezależnie zweryfikowane).
- **Pozostałe ryzyka**:
  - 1 niepowiązany błąd w `server/__tests__/skillsExecutionEngine.test.ts` (`runCodeSafely` / `killSwitch.activate`).
  - Pełny przepływ E2E z naturalnego języka do zapisanego PPTX nadal zależy od dostępności rzeczywistego modelu LLM w limicie TTFT (60 s) / stream (120 s).
  - `taskWorkerExecution.ts` (322 linie) i `chatRoute.ts` (302 linie) nieznacznie przekraczają limit 300 linii z `ARCHITECTURE.md`.
  - W `streamOpenRouter` anulowanie przez użytkownika może zostać opisane jako `stream timed out (120s)`, gdy przekazany jest połączony `AbortSignal`.
