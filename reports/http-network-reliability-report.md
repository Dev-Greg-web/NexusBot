# NEXUS — HTTP & Network Reliability Hardening Report

## 1. Potwierdzone przyczyny źródłowe

1. `server/providers/apiRetry.ts` (wcześniej 47 linii) ponawiał wyłącznie HTTP `429` ze stałym opóźnieniem — nie obsługiwał `500/502/503/504/529`, `ECONNRESET`, błędów DNS (`ENOTFOUND`, `EAI_AGAIN`), `fetch failed`, `Retry-After` w formacie HTTP-date, exponential backoff z jitterem, łącznego deadline'u zadania, bramkowania idempotentności ani logów diagnostycznych.
2. `server/providers/gemini.ts`, `server/providers/openrouter.ts`, `server/providers/streamers.ts` (`streamGemini`), `server/tools/webSearch.ts`, `server/computer-use/gemini/geminiService.ts` oraz `server/computer-use/browser/browserService.ts` wykonywały bezpośrednie `fetch(...)` i niechronione `res.json()`, przez co chwilowe błędy sieciowe (`fetch failed`, `ECONNRESET`), puste odpowiedzi lub nieprawidłowy JSON kończyły się twardym błędem bez kontrolowanego recovery.

## 2. Zmienione / dodane pliki (wszystkie ≤ 278 linii)

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/providers/apiRetry.ts` | 265 | Jednolity moduł niezawodności HTTP: `NetworkErrorCategory`, `HttpReliabilityError`, `classifyNetworkError`, `parseRetryAfterMs` (sekundy i HTTP-date), `computeBackoffMs` (exponential backoff + jitter), `fetchWithRetry` (timeout per próba, łączny `deadlineMs`, bramka idempotentności — brak retry dla `POST`/`PUT`/`PATCH`/`DELETE` bez jawnego `idempotent: true`, obsługa `429`/`500`/`502`/`503`/`504`/`529`, `ECONNRESET`, DNS, `AbortSignal`, bezpieczny odczyt `headers?.get?.()`), `safeParseJsonResponse` (puste body / invalid JSON + fallback na `res.json()` dla lekkich mocków), redagowane logi `[http-reliability]`. |
| `server/providers/gemini.ts` | 85 | `fetchWithRetry` + `safeParseJsonResponse` w `testGeminiConnection` i `fetchGeminiModels`. |
| `server/providers/openrouter.ts` | 130 | `fetchWithRetry` + `safeParseJsonResponse` w `testOpenRouterConnection` i `fetchOpenRouterModels`. |
| `server/providers/streamers.ts` | 278 | `streamGemini` i `streamOpenRouter` używają jednolitego `fetchWithRetry` (`idempotent: true`, `maxRetries: 1`, tagi `module`/`provider`). |
| `server/tools/webSearch.ts` | 65 | `fetchWithRetry` z przekazanym `fetcher` dla zapytań Bing (`12s`) i pobierania stron źródłowych (`8s`), bez zmiany sygnatury `searchWeb(query, fetcher)`. |
| `server/computer-use/gemini/geminiService.ts` | 243 | `fetchWithRetry` (`45s`) + `safeParseJsonResponse` dla `gemini_analyze_files`. |
| `server/computer-use/browser/browserService.ts` | 260 | `fetchWithRetry` w `browserOpenUrl` (zachowuje obsługę redirectów SSRF i limit `timeoutMs`). |
| `server/__tests__/httpNetworkReliability.test.ts` | — | 9 testów jednostkowych i integracyjnych (timeout/deadline, `ECONNRESET`, DNS `EAI_AGAIN`, `429`/`503`/`504`, `Retry-After` sekundy i HTTP-date, brak retry dla nieidempotentnego `POST`, brak retry dla `400`/`401`/`403`/`404`, `AbortSignal`, `safeParseJsonResponse`, recovery `searchWeb` i log `[http-reliability]`). |
| `ARCHITECTURE.md` | — | Zaktualizowano wpis `server/providers/apiRetry.ts`. |

## 3. Klasyfikacja błędów i zasady retry

- **`transient`** (`429`, `500`, `502`, `503`, `504`, `529`, `TimeoutError`, `ETIMEDOUT`): retry dozwolony dla żądań idempotentnych z exponential backoff + jitter i poszanowaniem `Retry-After`.
- **`transport`** (`ECONNRESET`, `ECONNREFUSED`, `EPIPE`, `ENOTFOUND`, `EAI_AGAIN`, `UND_ERR_SOCKET`, `fetch failed`): retry dozwolony dla żądań idempotentnych w ramach `maxRetries` i `deadlineMs`.
- **`auth`** (`401`, `403`): brak auto-retry.
- **`permanent`** (`400`, `402`, `404`, `422`, anulowanie zewnętrznym `AbortSignal`): brak auto-retry.
- **`config`** (`ERR_INVALID_URL`, brak klucza): brak auto-retry.
- **`provider`** (pozostałe błędy HTTP, puste body, nieprawidłowy JSON): brak auto-retry; jawny błąd `HttpReliabilityError`.
- **Operacje nieidempotentne**: domyślnie `POST`/`PUT`/`PATCH`/`DELETE` nie mają retry (`effectiveMaxRetries = 0`), chyba że wywołujący jawnie ustawi `idempotent: true`.

## 4. Diagnostyka bez sekretów

Log `[http-reliability]` zapisuje wyłącznie:
`module`, `provider`, `startedAt`, `durationMs`, `attempts`, `errorCategory`, `status`.
Klucze API, tokeny i nagłówki `Authorization` / `x-goog-api-key` nigdy nie są logowane.

## 5. Wyniki testów i weryfikacji

1. Pełny przebieg po migracji (`npx vitest run --testTimeout=60000`):
   - **49/51 plików, 354/359 testów PASS**.
   - 5 niepowodzeń: 4 testy w `openrouterFree.test.ts` (mock `Response` bez `.text()` i `.headers`) oraz 1 asercja daty w `httpNetworkReliability.test.ts` (zaokrąglenie sekund w `toUTCString()`).
2. Po poprawkach kompatybilności w `apiRetry.ts` i asercji w `httpNetworkReliability.test.ts`:
   - `npx vitest run server/__tests__/httpNetworkReliability.test.ts server/__tests__/openrouterFree.test.ts`: **2/2 plików, 14/14 testów PASS** (exit `0`).
   - `npm run typecheck:server`: **PASS** (exit `0`).
   - `npm run build`: **PASS** (exit `0`, zbudowano w `2.60s`).

## 6. Pozostałe ograniczenia

- Kontrolowane testy wykorzystują mocki `fetch`; rzeczywiste zachowanie sieciowe wobec zewnętrznych hostów (np. Bing rate-limit, chwilowe przerwy ISP) nie było testowane jako LIVE E2E.
- `apiRetry.ts` nie powtarza już otwartego strumienia SSE po rozpoczęciu przesyłania chunków (obsługa po starcie strumienia pozostaje w `router.ts` / `providerRecovery.ts`, aby uniknąć duplikacji tokenów).
- W `httpNetworkReliability` nie powtarzano pełnego przebiegu wszystkich 51 plików po ostatniej dwuliniowej poprawce kompatybilności mocków (potwierdzono 2 bezpośrednio dotknięte pliki + `typecheck:server` + `build`).
