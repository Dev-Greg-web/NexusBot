# NEXUS — Desk-MCP Connection Recovery & Runtime State Consistency Report

## 1. Potwierdzona przyczyna źródłowa

1. **Dlaczego Desk-MCP był `installed: true, running: false, connected: false, deskMcpToolCount: 0`**:
   `server/index.ts` nie uruchamia `desk-mcp` automatycznie przy starcie backendu — proces uruchamia się dopiero po wywołaniu `POST /api/computer-use/start` (lub kliknięciu `Start` w UI). Sam plik `node_modules/desk-mcp/server.mjs` był obecny i sprawny.
2. **Niespójność `desktopControl.deskMcpConnected: true` przy `connected: false`**:
   W `server/computer-use/desktopControlArbiter.ts` pole było zainicjalizowane na sztywno jako `private deskMcpConnected = true;`, tworząc fałszywe drugie źródło prawdy zanim doszło do jakiegokolwiek handshake'u.
3. **Brak jawnego 9-stanowego lifecycle i kontrolowanego auto-reconnect**:
   `deskMcpManager.ts` nie miał jawnego typu `DeskMcpLifecycleState`, nie czyścił `discoveredTools` po rozłączeniu/błędzie, nie wywoływał `handleDeskMcpDisconnect()` przy nieudanym handshake'u i nie miał ograniczonego auto-reconnect (max 2 próby).
4. **Timeout `GET /api/providers/status` (> 3 s)**:
   `buildProvidersStatus()` w `server/index.ts` wywoływało `await getAntigravityStatus()`, które uruchamiało `execFileAsync('agy', ['models'], { timeout: 6000 })` **synchronicznie na każde żądanie HTTP**. Ponadto komunikaty dla Gemini/OpenRouter nie odróżniały klucza skonfigurowanego w vaulcie od faktycznie sprawdzonej dostępności API.

## 2. Zmienione / dodane pliki

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/computer-use/computerUseTypes.ts` | 240 | Dodano `DeskMcpLifecycleState` (`NOT_INSTALLED`, `INSTALLED`, `STOPPED`, `STARTING`, `CONNECTING`, `CONNECTED`, `DISCONNECTING`, `DISCONNECTED`, `FAILED`) oraz `lifecycleState?` w `ComputerUseStatusSnapshot`. |
| `server/computer-use/desktopControlArbiter.ts` | 299 | Zmieniono stan początkowy na `deskMcpConnected = false`; `true` ustawiane wyłącznie po potwierdzonym handshake'u (`handleDeskMcpConnected()`). |
| `server/computer-use/deskMcpManager.ts` | 354 | Dodano 9-stanowy lifecycle, `getLifecycleState()`, `isConnected()` wymagające `client.isConnected() && lifecycleState === 'CONNECTED'`, czyszczenie `discoveredTools` przy stop/disconnect/error, kontrolowany auto-reconnect (`MAX_AUTO_RECONNECT_ATTEMPTS = 2`, zatrzymywany przy ręcznym `stop()` i Emergency Stop), wstrzykiwanie `client` dla testów oraz blokadę `callTool()` przy `DISCONNECTED`. *(Uwaga: 354 linie — ponad konwencję 300 linii.)* |
| `server/computer-use/computerUseService.ts` | — | Dodano `lifecycleState` do `getStatus()` i `emitStatusEvent()` w `finally` metody `start()`. |
| `server/providers/antigravity.ts` | 89 | Dodano cache TTL `30s`, deduplikację `inFlightStatus` i obniżono timeout sondy `agy` z `6000ms` do `2500ms`. |
| `server/index.ts` | 269 | Doprecyzowano komunikaty `buildProvidersStatus()` (klucz skonfigurowany ≠ zweryfikowana osiągalność API na żywo). |
| `src/utils/computerUseApi.ts` | — | Dodano `DeskMcpLifecycleState` i `lifecycleState?` do `ComputerUseStatus`. |
| `src/components/computer-use/ComputerUsePanel.tsx` | — | Wyświetlanie `lifecycleState` (`STARTING`/`CONNECTING`/`Failed`/`Disconnected`/`MCP Connected`), paska `lastError` oraz przycisku `Reconnect` także w stanie rozłączonym/błędnym. |
| `server/__tests__/deskMcpConnectionRecovery.test.ts` | — | 6 testów regresyjnych lifecycle/recovery/arbiter. |
| `server/__tests__/desktopControlArbiter.test.ts`, `desktopControlArbiterHardening.test.ts` | — | Jawne wywołanie `arbiter.handleDeskMcpConnected()` w helperach testowych po zmianie domyślnego stanu na `false`. |

## 3. Wyniki testów automatycznych

1. **Pełny przebieg Vitest** (`npx vitest run --testTimeout=60000`):
   - **57/58 plików, 392/393 testów PASS** (`deskMcpConnectionRecovery.test.ts`: 6/6 PASS).
   - 1 błąd czasowy: `presentationJsonSerialization.test.ts` przekroczył swój lokalny timeout `30000ms` pod obciążeniem 58 równoległych plików.
2. **Osobny przebieg `presentationJsonSerialization.test.ts`** (`--testTimeout=60000`):
   - **1/1 pliku, 8/8 testów PASS** (`17.2s`).
3. **`npm run typecheck:server`**: **PASS** (exit `0`).
4. **`npm run build`**: **PASS** (exit `0`, zbudowano w `4.00s`).

*(Różnica w liczbie testów względem wcześniejszych raportów wynika z dodania kolejnych plików testowych w repozytorium: obecnie 58 plików / 393 testy.)*

## 4. Rzeczywisty test LIVE VERIFICATION (`desk-mcp`)

Uruchomiono bezpośrednio przeciwko rzeczywistemu `node_modules/desk-mcp/server.mjs` (z `node --experimental-transform-types`, bez mocków):

| Etap | `installed` | `running` | `connected` | `lifecycleState` | `deskMcpToolCount` | `arbiter.deskMcpConnected` | Czas |
| --- | :---: | :---: | :---: | --- | ---: | :---: | ---: |
| `BEFORE` | `true` | `false` | `false` | `STOPPED` | `0` | **`false`** | — |
| `AFTER_START` | `true` | **`true`** | **`true`** | **`CONNECTED`** | **`46`** | **`true`** | `2235 ms` |
| `AFTER_STOP` | `true` | `false` | `false` | `STOPPED` | `0` | **`false`** | — |
| `AFTER_RECONNECT` | `true` | **`true`** | **`true`** | **`CONNECTED`** | **`46`** | **`true`** | `2002 ms` |

Przykładowe odkryte narzędzia (z 46): `computer_screenshot`, `computer_screeninfo`, `computer_permissions`, `computer_click`, `computer_move`.

**Status LIVE VERIFICATION (Desk-MCP start / handshake / stop / reconnect / arbiter sync): PASS.**

## 5. Status providerów

- `/api/providers/status` nie blokuje uruchamiania `desk-mcp`.
- Sonda `agy models` ma teraz `timeout: 2500ms`, cache `30s` i deduplikację `inFlightStatus`.
- Komunikaty dla Gemini i OpenRouter jawnie informują, że obecność klucza w vaulcie nie oznacza sprawdzonej osiągalności API w ramach odczytu statusu.

## 6. Ograniczenia i dalszy krok

- `deskMcpManager.ts` liczy `354` linie (nieznacznie ponad konwencję `300` linii).
- Przy próbie uruchomienia sondy przez `node --experimental-strip-types` wykryto, że `desktopControlArbiter.ts` używa parameter property (`private readonly readSettings`), które wymaga `--experimental-transform-types` lub `tsx`.
- Pełny **Full Autonomous Windows E2E** (2 × 30 slajdów PPTX + Research + Visual QA) nie był uruchamiany w ramach tego zadania zgodnie z poleceniem. Desk-MCP jest teraz gotowy i zweryfikowany jako **CONNECTED (46 narzędzi)**.
