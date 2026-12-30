# NEXUS — Desk-MCP Execution, Cancellation & Resource Lifecycle Report

## 1. Wynik audytu i przyczyny źródłowe

1. **Brak jawnej maszyny stanów operacji**: wcześniej wywołania Desk-MCP nie miały spójnego modelu stanów (`CREATED`, `VALIDATED`, `DISPATCHED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELLED`, `UNKNOWN`). Timeout lub rozłączenie w trakcie wywołania mutującego nie blokowało ślepego ponowienia bez weryfikacji rzeczywistych skutków.
2. **Brak ochrony procesu przejętego przez użytkownika**: `AppLifecycleManager` chronił procesy otwarte przed zadaniem oraz inne zadania, sprawdzał niezapisane zmiany w Office i dialogi blokujące oraz unikał globalnego `taskkill`, ale nie posiadał jawnego znacznika `userTakenOver` dla instancji uruchomionej przez NEXUS i następnie przejętej przez użytkownika.
3. **Konflikty i weryfikacja plików w `localFileService.ts`**: `fs_write_file` nadpisywał istniejący plik bez zgody, nie wspierał strategii konfliktu (`error` / `rename` / `overwrite`), a po zapisie weryfikował wyłącznie `existsSync`/`statSync` bez ponownego otwarcia i porównania zawartości.

## 2. Zmienione / dodane pliki

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/computer-use/operationLifecycle.ts` | 226 | Nowy moduł: 8-stanowa maszyna `OperationLifecycleTracker` (`CREATED` → `VALIDATED` → `DISPATCHED` → `RUNNING` → `SUCCEEDED` / `FAILED` / `CANCELLED` / `UNKNOWN`), blokada podwójnego dispatchu (`DUPLICATE_DISPATCH`), blokada ślepego retry dla `UNKNOWN` (`UNKNOWN_OUTCOME_RETRY_BLOCKED`), `confirmUnknownOutcome`, `cancelTaskPending`, obsługa `partial: true`, odmowa niezweryfikowanego `SUCCEEDED` (`verified: false` → `UNKNOWN`), najwyższy priorytet `Emergency Stop`. |
| `server/computer-use/computerUseTypes.ts` | 228 | Dodano opcjonalne pola `operationId` i `operationState` do `ComputerToolResult`. |
| `server/computer-use/deskMcpManager.ts` | 287 | Integracja `operationLifecycle` w `callTool()`: przejścia `CREATED` → `VALIDATED` → `DISPATCHED` → `RUNNING` → `SUCCEEDED` / `FAILED` / `UNKNOWN` / `CANCELLED`, identyfikator `operationId` w logach `[computer-tool-args]`. |
| `server/computer-use/appLifecycleManager.ts` | — | Dodano `userTakenOver?: boolean` w `TrackedAppRecord`, metodę `markProcessTakenOverByUser(pid, reason?)` oraz ochronę w `cleanupTaskApps()`, aby proces przejęty przez użytkownika nigdy nie został zamknięty. |
| `server/computer-use/localFileService.ts` | — | `fs_write_file` odmawia nadpisania domyślnie (`FILE_CONFLICT`), obsługuje `overwrite: true` i `onConflict: 'rename'` (`stem (1).ext`), a po zapisie weryfikuje istnienie, rozmiar w bajtach i ponowny odczyt treści. |
| `server/__tests__/deskMcpExecutionLifecycle.test.ts` | — | 6 testów regresyjnych obejmujących wszystkie wymagane scenariusze cyklu życia. |
| `ARCHITECTURE.md` | — | Zaktualizowano wpisy `desktopControlArbiter.ts` i `operationLifecycle.ts`. |

## 3. Model stanów operacji

- **`CREATED`** → utworzony rekord z `operationId` i deterministycznym `fingerprint`.
- **`VALIDATED`** → przeszedł bramkę `Emergency Stop`, blokadę `DUPLICATE_DISPATCH` i blokadę `UNKNOWN_OUTCOME_RETRY_BLOCKED`.
- **`DISPATCHED`** → wysłany do wykonania (`verified: false`; samo `DISPATCHED` nigdy nie oznacza sukcesu).
- **`RUNNING`** → aktywnie wykonywany wewnątrz arbitra/adaptera.
- **`SUCCEEDED`** → zakończony z potwierdzeniem rezultatu (`verified: true`); próba ustawienia `SUCCEEDED` przy `verified: false` przekierowuje do `UNKNOWN`.
- **`FAILED`** → zakończony błędem (z opcjonalną flagą `partial: true` dla częściowego wykonania).
- **`CANCELLED`** → anulowany przed wysłaniem lub bez niepewnego efektu ubocznego; `cancelTaskPending(taskId)` zatrzymuje kolejne oczekujące operacje.
- **`UNKNOWN`** → utrata połączenia Desk-MCP, timeout lub anulowanie w trakcie mutującego `RUNNING`; blokuje ślepy retry do czasu jawnego `confirmUnknownOutcome`.

## 4. Zarządzanie procesami Windows i plikami

- Brak globalnego `taskkill` dla wszystkich instancji programu.
- Procesy otwarte przed zadaniem oraz procesy przejęte przez użytkownika (`userTakenOver`) nigdy nie są zamykane.
- Dla instancji uruchomionych przez NEXUS wykonywane jest grzeczne zamknięcie z kontrolą niezapisanych zmian Office i dialogów blokujących, a następnie weryfikacja rzeczywistego stanu PID (`isProcessAlive`). Gdy proces nie zamknie się poprawnie, raport zwraca `verifiedClosed: false` i status inny niż `'closed'`.
- `fs_write_file` domyślnie blokuje konflikt (`FILE_CONFLICT`), wspiera `onConflict: 'rename'` i `overwrite: true`, oraz po zapisie sprawdza rozmiar i pełny odczyt treści.

## 5. Wyniki testów i weryfikacji

Polecenie: `npx vitest run --testTimeout=60000`, `npm run typecheck:server`, `npm run build`

- **Vitest (pełny pakiet)**: **52/52 plików, 365/365 testów PASS** (exit `0`, czas `28.37s`).
  - `deskMcpExecutionLifecycle.test.ts`: **6/6 PASS** (`CREATED → VALIDATED → DISPATCHED → RUNNING → SUCCEEDED`, odmowa niezweryfikowanego `SUCCEEDED`, blokada podwójnego dispatchu, `UNKNOWN` + `confirmUnknownOutcome`, `FAILED` z `partial`, cancellation w `RUNNING` + `cancelTaskPending`, Emergency Stop, PowerPoint otwarty przez NEXUS vs użytkownika vs przejęty przez użytkownika, nieudane zamknięcie procesu, konflikt pliku + `rename` + `overwrite`, odzyskiwanie po utracie Desk-MCP).
- **`npm run typecheck:server`**: **PASS** (exit `0`).
- **`npm run build`**: **PASS** (exit `0`, zbudowano w `2.58s`).

## 6. Ograniczenia

- `OperationLifecycleTracker` przechowuje historię operacji w pamięci procesu (nie jest persystowany w SQLite po restarcie backendu).
- Sygnał `AbortSignal` dla `desk-mcp` kończy oczekiwanie po stronie Node.js, ale nie jest w stanie przerwać już rozpoczętej komendy wewnątrz serwera MCP — dlatego anulowanie/rozłączenie mutującej operacji w trakcie `RUNNING` jest uczciwie oznaczane jako `UNKNOWN`.
- Pełny test zamykania rzeczywistych procesów Microsoft PowerPoint/Word na żywym pulpicie Windows (LIVE E2E) nie był wykonywany (nie deklarowane jako PASS).
