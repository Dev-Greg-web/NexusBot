# NEXUS — Provider Timeouts, Workflow Continuation & Durable Execution Report

- **Status**: `PARTIALLY FIXED`
- **Data**: 2026-12-25

## 1. Odpowiedzi diagnostyczne (kod + `data/nexus.db`)

1. **Dlaczego timeout TTFT został sklasyfikowany jako `permanent`?**
   - W `server/providers/apiRetry.ts` (`classifyNetworkError`, linia 83):
     `if (name === 'AbortError' && !/timeout|timed out/i.test(msg)) return { category: 'permanent', retryable: false, code };`
   - Gdy timer TTFT (`server/providers/timeout.ts`) wywoływał `controller.abort()`, `fetch` rzucał `AbortError` bez słowa `timeout` w treści wiadomości. W efekcie `apiRetry.ts` klasyfikował przerwanie jako `permanent` (`retryable: false`).
   - Podobnie `fetchWithRetry` przy `init.signal?.aborted` logował `errorCategory: 'permanent'`.

2. **Dlaczego nastąpiła rotacja klucza?**
   - W `server/keyRotation.ts` (`runWithKeyRotation`, linia 45):
     `status === 500 || status === 502 || status === 503 || status === 504 || /timed out/i.test(msg)`
     powodowało przełączenie na kolejny klucz API również przy awariach modelu/providera i timeoutach TTFT/stream.

3. **Czy drugi klucz rzeczywiście został wykorzystany?**
   - **Tak.** Potwierdziło się to także w testach `incompleteTagAndMaxTokens.test.ts` (przy 2 skonfigurowanych kluczach Gemini mockowane `503`/`504` generowało 4 zamiast 2 i 3 zamiast 2 wywołań `streamGemini`).

4. **Dlaczego kolejne próby nie przechodziły na rzeczywiście dostępny model?**
   - `keyRotation.ts` zużywał czas i próby na tym samym zawieszonym modelu z drugim kluczem.
   - W `data/nexus.db` powtarzała się sekwencja `gemini / gemini-3.8-flash` (TTFT timeout 60 s) → `openrouter / openrouter/free` (timeout) → `task.failed` lub pełny restart zadania w kolejce od zera (`attempt 1 → 2 → 3`).

5. **Czy `openrouter/free` jest traktowany jak konkretny model, czy alias?**
   - Jako literalny identyfikator modelu (`openrouter:openrouter/free`). W API OpenRouter jest to meta-router wybierający dynamicznie darmowy model, lecz w `router.ts` podlega standardowemu cooldownowi dla `openrouter:openrouter/free`.

6. **Czy system ponawia wywołanie z identycznym kontekstem?**
   - **Tak.** Przy pełnym retry zadania `taskWorkerExecution.ts` ponownie uruchamiał `prepareTaskMessages` i wysyłał identyczny prompt bez informacji o krokach zakończonych w poprzednim uruchomieniu.

7. **Czy kontynuacja workflow wymaga ponownego wywołania LLM, mimo że narzędzia zostały już wybrane?**
   - **Tak (celowo).** `planToolRouting` wybiera moduły narzędzi (`presentation`, `filesystem`), lecz nie generuje zwalidowanych argumentów (`outputPath`, `spec`, `slides`). Bezpieczna realizacja `presentation_create` wymaga poprawnego, zwalidowanego payloadu JSON z modelu — nie omijamy walidatora ani nie generujemy fikcyjnej treści.

8. **Czy wyniki wcześniejszych etapów są trwale zapisane?**
   - **Wcześniej tylko częściowo**: `task_runs`, `task_artifacts` i `activity_events` istniały, ale kontekst `web_search` i stany kroków nie były zapisywane jako checkpointy do odtworzenia po `retry_wait` lub restarcie serwera. Dodano `server/runtime/taskWorkflowCheckpoints.ts`.

## 2. Zmienione pliki

| Plik | Opis zmiany |
| --- | --- |
| `server/providers/apiRetry.ts` | Dodano kategorie `timeout`, `rate_limit`, `invalid_model`, `cancelled`; `AbortError` bez `timeout` → `cancelled` (nie `permanent`); `404` → `invalid_model`; `429` → `rate_limit`; `504` / `ETIMEDOUT` / `TimeoutError` → `timeout` (`retryable: true`). |
| `server/keyRotation.ts` | Usunięto rotację kluczy przy `500`/`502`/`503`/`504` i `timed out`; rotacja dotyczy wyłącznie błędów specyficznych dla klucza (`429`, `401`, `403`). |
| `server/router.ts` | Dodano logowanie `[router-attempt]` z licznikiem prób per `provider/model` i łączną liczbą prób (`modelAttempt`, `totalAttempt`). |
| `server/runtime/taskObservability.ts` | Ulepszone `failureCode(...)` — jawne kody `INVALID_TOOL_ARGUMENTS`, `HTTP_429`, `HTTP_404_INVALID_MODEL`, `AUTH_ERROR`, `HTTP_PROVIDER_ERROR`, `PROVIDER_TIMEOUT`. |
| `server/runtime/taskWorkflowCheckpoints.ts` *(nowy)* | Trwałe checkpointy kroków (`pending` / `running` / `completed` / `failed` / `retryable`), `completedToolKeys` oraz `groundingContext` w `tasks.payload_json` (SQLite). |
| `server/runtime/taskWorkerContext.ts` | Odczyt checkpointów i wstrzykiwanie `## SAVED WORKFLOW CHECKPOINTS` do kontekstu (bez powtarzania zakończonego `web_search`). |
| `server/runtime/taskWorkerExecution.ts` | Zapisywanie checkpointów `running` / `completed` / `failed` podczas wykonywania narzędzi. |
| `server/__tests__/providerWorkflowReliability.test.ts` *(nowy)* | Deterministyczne testy regresyjne pokrywające przypadki 1–12. |

## 3. Wyniki testów

- **`server/__tests__/providerWorkflowReliability.test.ts`** — **9/9 passed** (przypadki 1–12).
- **`server/__tests__/incompleteTagAndMaxTokens.test.ts`** — **28/28 passed** (2 wcześniejsze błędy zniknęły natychmiast po naprawie `keyRotation.ts`!).
- **`server/__tests__/browserToolContract.test.ts`** — **12/12 passed**.
- **`server/__tests__/presentationEngineHardening.test.ts`** — **6/6 passed** (zbudowano i zweryfikowano realne pliki PPTX: 10 slajdów oraz 30 slajdów bez źródeł).
- **`npm run typecheck:server`** — **OK (exit 0)**.
- **`npm run build`** — **OK (exit 0)** (`vite build` 2.66 s).
- **Liczba rzeczywistych wywołań LLM API w testach**: **0** (testy deterministyczne z mockami).

## 4. Test rzeczywisty (live)

- **LLM live (Gemini / OpenRouter)**: **`NOT RUN / BLOCKED`** — w historii `data/nexus.db` `gemini-3.8-flash` i `openrouter/free` wielokrotnie kończyły się TTFT timeoutem (60 s); zgodnie z zasadą nie uruchamiano nieograniczonych ani kosztownych wywołań live.
- **Native Presentation Engine (lokalny realny PPTX)**: **PASSED** (`presentationEngineHardening.test.ts` zbudował i zweryfikował realne pliki `.pptx` 10- i 30-slajdowe).

## 5. Pozostałe ograniczenia

- Przejście od wyboru narzędzi (`presentation`, `filesystem`) do `presentation_create` w pełnym przepływie E2E nadal zależy od dostępności rzeczywistego modelu LLM zdolnego zwrócić poprawny JSON specyfikacji w limicie TTFT (60 s) / stream (120 s).
- `openrouter/free` jako meta-alias może nadal kierować żądania do wolnych lub przeciążonych modeli po stronie OpenRouter.
- Z powodu braku rzeczywistego wywołania live z dostępnym providerem status końcowy to **`PARTIALLY FIXED`**.

## 6. Status końcowy

**`PARTIALLY FIXED`**
