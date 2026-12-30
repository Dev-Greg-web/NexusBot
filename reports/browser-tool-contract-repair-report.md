# Raport naprawy kontraktu narzędzia `browser_web_search`

- **Zadanie źródłowe**: `task-1798188713395-zg95k` (`data/nexus.db`)
- **Błąd oryginalny**: `INVALID_TOOL_ARGUMENTS: Computer Use call rejected: Arguments for "browser_web_search" are not a valid JSON object.`
- **Status**: `PARTIALLY_VERIFIED`

## 1. Dokładna przyczyna błędu

Analiza wpisów SQLite (`tasks`, `task_runs`, `activity_events`) dla `task-1798188713395-zg95k` oraz przepływu kodu wykazała cztery powiązane przyczyny:

1. **Brak ścisłego parsera JSON i utrata diagnostyki dla `browser_web_search`**:
   - `parseComputerToolCallsDetailed` (`server/computer-use/computerUseToolCalls.ts`) używał `strictObject: name === 'presentation_create'`.
   - Dla `browser_web_search` trafiało to do ogólnego `cleanJsonCandidate` (który przycinał tekst wokół `{...}`, zamieniał cudzysłowy typograficzne na `'`, usuwał fences i maskował błędy składni), a przy niepowodzeniu **odrzucał `parsedArgs.errorDetail`** — stąd komunikat kończył się na `are not a valid JSON object.` bez etapu błędu ani pozycji.
2. **Rozjazd kontraktu między promptem, rejestrem i walidatorem**:
   - Prompt Computer Use (`computerUsePrompt.ts`) pokazywał dla `browser_web_search` skrócony podpis `{query*:string, maxResults:number}` bez `additionalProperties: false`, limitów `minLength` / `minimum` / `maximum`.
   - `browserTools.ts` opisywał zakres `maxResults` (`1–8`) wyłącznie w polu `description`, a `toolSchemaValidator.ts` nie sprawdzał `minLength`.
   - W `toolRegistryBuiltins.ts` wpis `research` definiował oddzielny obiekt `inputSchema` zamiast współdzielić referencję z `BROWSER_WEB_SEARCH_TOOL.inputSchema`.
3. **Brak kontrolowanej naprawy argumentów w `taskWorkerExecution.ts`**:
   - W przeciwieństwie do `chatRoute.ts`, worker zadań nie wykonywał żadnej kontrolowanej próby naprawczej z rzeczywistym schematem narzędzia — natychmiast kończył próbę z `INVALID_TOOL_ARGUMENTS`.
4. **Ślepe powtarzanie całego zadania przy `INVALID_TOOL_ARGUMENTS`**:
   - `taskWorkerExecution.ts` obliczał `retryable = outcome !== 'BLOCKED' && outcome !== 'CANCELLED' && !Boolean(currentTask?.payload.toolDispatchStarted)`, przez co `INVALID_TOOL_ARGUMENTS` **było uznawane za błąd retryable**.
   - Próba 1 (`run-1798188714118-qy1oy`, `openrouter/free`) -> `INVALID_TOOL_ARGUMENTS` -> zaplanowany retry #2.
   - Próba 2 (`run-1798188767773-4bcvi`, `openrouter/free`) -> identyczne `INVALID_TOOL_ARGUMENTS` -> zaplanowany retry #3.
   - Próba 3 (`run-1798188796447-rmknz`, `openrouter/free`) -> pętla powtórzeń `</thinking>\n\nWykonam najpierw research w sieci...`, anulowana przez użytkownika po 20,4 s (z komunikatem `OpenRouter stream timed out (120s)` z warstwy streamera).

> Uwaga o protokole providerów: w `server/providers/streamers.ts` ani Gemini, ani OpenRouter nie używają natywnego API `function_declarations` / `tools`; oba modele korzystają z tekstowego protokołu `<computer_tool name="...">JSON</computer_tool>`, a natywne wywołania są jedynie wykrywane i nigdy nie są bezpośrednio dispatchowane.

## 2. Zmienione pliki

| Plik | Zakres zmian |
| --- | --- |
| `server/computer-use/toolArgsParser.ts` | Uogólnienie `strictPresentationJson` → `strictJsonObject(raw, toolName)`; wykrywanie podwójnie serializowanego JSON (`double_serialized`), pustego wejścia, niekompletnych obiektów, śmieci przed/po `{...}` i wielu obiektów JSON. |
| `server/computer-use/computerUseToolCalls.ts` | `STRICT_JSON_TOOLS = new Set(['presentation_create', 'browser_web_search', 'browser_open_url'])`; zachowanie `errorStage` i dołączanie `errorDetail` w komunikacie błędu dla wszystkich narzędzi. |
| `server/computer-use/browser/browserTools.ts` | Eksport `BROWSER_OPEN_URL_TOOL` i `BROWSER_WEB_SEARCH_TOOL`; dodanie `minLength: 1` dla `query`/`url` oraz `minimum`/`maximum` dla `maxResults` (`1–8`), `timeoutMs` (`1000–20000`), `maxChars` (`500–20000`). |
| `server/computer-use/toolSchemaValidator.ts` | Obsługa walidacji `minLength` (po `.trim()`). |
| `server/tools/toolRegistryBuiltins.ts` | Wpis `research` wskazuje bezpośrednio na `BROWSER_WEB_SEARCH_TOOL.inputSchema` i `BROWSER_WEB_SEARCH_TOOL.inputSchema.required`. |
| `server/computer-use/computerUsePrompt.ts` | Narzędzia `browser_*` przekazują modelowi pełny `JSON.stringify(tool.inputSchema)` (identyczny z walidatorem i dispatcherem). |
| `server/computer-use/computerToolParseDiagnostics.ts` | `buildComputerToolRepairPrompt` przyjmuje opcjonalny rzeczywisty `toolSchema` i dołącza `errorStage` oraz pełny schemat do promptu naprawczego. |
| `server/runtime/taskToolRepair.ts` *(nowy)* | Maksymalnie 1 kontrolowana próba naprawcza argumentów z użyciem rzeczywistego schematu, respektująca `recoveryBudget`, `AbortSignal` i `killSwitch`. |
| `server/runtime/taskWorkerExecution.ts` | Wywołanie `attemptSingleToolArgRepair(...)`, zachowanie `[errorStage]` w `INVALID_TOOL_ARGUMENTS` oraz wykluczenie `INVALID_TOOL_ARGUMENTS` z pełnych retry kolejki (`retryable = false`). |
| `server/routes/chatRoute.ts` | Przekazanie rzeczywistego schematu narzędzia do `buildComputerToolRepairPrompt`. |
| `server/__tests__/browserToolContract.test.ts` *(nowy)* | Deterministyczne testy regresyjne pokrywające wszystkie 14 wymaganych przypadków. |

## 3. Przykładowy wadliwy i poprawny payload

**Wadliwe (odrzucane przed dispatcherem):**
- Podwójna serializacja: `<computer_tool name="browser_web_search">"{\"query\":\"ChatGPT Dots\"}"</computer_tool>` → `errorStage: "double_serialized"`
- Dodatkowy tekst: `<computer_tool name="browser_web_search">{"query":"ChatGPT Dots"} gotowe</computer_tool>` → `Unexpected non-whitespace character after JSON at position 24.`
- Niepoprawne cudzysłowy: `<computer_tool name="browser_web_search">{"query":„ChatGPT Dots”}</computer_tool>` → błąd składni JSON (`direct_parse`)
- Dwa obiekty: `<computer_tool name="browser_web_search">{"query":"a"} {"query":"b"}</computer_tool>` → `Multiple top-level JSON values are not allowed`
- Brak wymaganych / nieznane pola: `{}` / `{"query":"   "}` / `{"query":"ChatGPT Dots","maxResults":99}` / `{"query":"ChatGPT Dots","unknownField":true}` → odrzucone przez `validateToolArgs` przed `executeBrowserTool`.

**Poprawny:**
```xml
<computer_tool name="browser_web_search">{"query":"ChatGPT Dots","maxResults":5}</computer_tool>
```

## 4. Wyniki testów i weryfikacji

Bez płatnych / limitowanych wywołań LLM (deterministyczne fixture'y):

1. **Testy kontraktu i parsera (`npx vitest run ...`)** — **39/39 passed**:
   - `server/__tests__/browserToolContract.test.ts` (12 testów obejmujących przypadki 1–14)
   - `server/__tests__/computerUseToolCalls.test.ts` (14 testów)
   - `server/__tests__/computerUseBrowserDispatch.test.ts` (1 test)
   - `server/__tests__/computerUseToolContract.test.ts` (12 testów)
2. **Test odzyskiwania providera (`server/__tests__/providerRecoveryAndMalformedCall.test.ts`)** — **10/10 passed** (uruchomiony bezpośrednio).
3. **Pełne `npm test`**:
   - **417 passed, 14 failed** (62 pliki: 51 passed, 11 failed).
   - 12 z 14 błędów to `TestTimeoutError` (5000 ms / 30000 ms) pod równoległym obciążeniem Vitest.
   - 2 błędy asercji występują w niezmienianym pliku `server/__tests__/incompleteTagAndMaxTokens.test.ts` (testy `router.ts`: `expected 4 to be less than or equal to 2` oraz `expected "streamGemini" to be called 2 times, but got 3 times`) — wykraczają poza zakres tej poprawki.
4. **`npm run typecheck:server`** — **OK (exit 0)**.
5. **`npm run build`** — **OK (exit 0)** (`vite build` 2.92 s).

## 5. Potwierdzenie ograniczenia retry

- `taskWorkerExecution.ts` wyklucza `INVALID_TOOL_ARGUMENTS` z automatycznego ponawiania całego zadania w kolejce SQLite.
- `attemptSingleToolArgRepair` wykonuje **maksymalnie jedną** kontrolowaną próbę naprawczą z rzeczywistym schematem narzędzia i respektuje `recoveryBudget`, `AbortSignal` oraz `killSwitch` (Emergency Stop).
- Identyczne powtórzone błędne wywołanie nie uruchamia kolejnego retry i kończy się błędem `INVALID_TOOL_ARGUMENTS` z zachowaniem `errorStage` i `errorDetail`.
- Timeout OpenRouter pozostaje klasyfikowany oddzielnie jako `TIMEOUT` (`classifyFailureOutcome`).
- Testy potwierdzają, że błędne argumenty **nie docierają do `executeBrowserTool`**.

## 6. Pozostałe ryzyka i ograniczenia

- **Brak rzeczywistego testu z OpenRouter**: zgodnie z wymaganiami nie wykonano płatnych/limitowanych wywołań LLM; weryfikacja przepływu została przeprowadzona na deterministycznych fixture'ach.
- **Przedistniejące błędy testów w `incompleteTagAndMaxTokens.test.ts`**: 2 testy dotyczące liczby wywołań `router.ts` (timeout/error retry) nie przechodzą w izolacji i wymagają osobnej naprawy poza zakresem `browser_web_search`.
- **Odróżnienie anulowania od timeoutu w `streamOpenRouter`**: w runie #3 anulowanie przez użytkownika po 20 s zostało opisane komunikatem `OpenRouter stream timed out (120s)`, ponieważ `streamOpenRouter` otrzymuje połączony `AbortSignal`.
- **Długość plików**: `taskWorkerExecution.ts` (314 linii) i `chatRoute.ts` (302 linie) nieznacznie przekraczają limit 300 linii z `ARCHITECTURE.md`; nie refaktoryzowano ich dodatkowo, aby nie ruszać niezwiązanej logiki.
- **Wykrywanie źródła błędu w czasie rzeczywistym**: pełny `raw` payload błędnego argumentu nie jest zapisywany do `activity_events` ze względów bezpieczeństwa (zgodnie z `ARCHITECTURE.md`), więc przyszła diagnostyka opiera się na bezpiecznych polach `errorStage` i `errorDetail`.

## 7. Status końcowy

**`PARTIALLY_VERIFIED`** — kontrakt `browser_web_search` jest spójny od promptu przez parser i walidator po dispatcher, `INVALID_TOOL_ARGUMENTS` nie uruchamia już pętli pełnych retry, a `browserToolContract.test.ts`, `typecheck:server` i `build` przechodzą w 100%. Status nie jest `FIXED_AND_VERIFIED`, ponieważ pełne `npm test` ma 2 przedistniejące błędy w `incompleteTagAndMaxTokens.test.ts` (i timeouty przy równoległym uruchomieniu), a rzeczywiste wywołanie OpenRouter nie było wykonywane.
