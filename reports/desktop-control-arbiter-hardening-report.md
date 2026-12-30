# NEXUS — Desktop Control Arbiter Hardening Report

## 1. Wynik audytu i przyczyna źródłowa

1. **Poprzednia przyczyna fałszywego `USER_TAKEOVER`**:
   `readWindowsLastInputAt()` (Win32 `GetLastInputInfo` przez PowerShell) było już wcześniej usunięte z `server/computer-use/desktopControlArbiter.ts`, ale dokumentacja `ARCHITECTURE.md` wciąż opisywała stary mechanizm timestampu.
2. **Wykryte rzeczywiste luki w obecnej implementacji**:
   - `acquire()` nie sprawdzał `this.owner === 'STOPPED'` ani `killSwitch.isStopped()`, więc wywołanie `run()` mogło nadpisać stan `STOPPED` na `AI`.
   - Brakowało jawnego modelu źródeł aktywności (`human_input`, `nexus_automation`, `external_process`, `idle`, `desk_mcp_disconnected`).
   - Brakowało okresowego heartbeatu podczas długotrwałej operacji w `run()` (lease 15 s mógł wygasnąć w trakcie działania narzędzia) oraz timera automatycznego wygaszania osieroconych lease'ów.
   - Blok `catch` w `run()` wywoływał `release()` także wtedy, gdy `acquire()` rzucił błąd przed przyznaniem lease'a (np. `USER_CONTROL_ACTIVE` nadpisywał `owner = 'USER'` na `'PAUSED'`).
   - `deskMcpManager.ts` w `onClose` nie anulował operacji in-flight (`cancelAllInFlight()`) i nie ustawiał jawnego stanu `desk_mcp_disconnected` w arbitrze; `start()` nie sygnalizował ponownego połączenia.
   - W trakcie poprawki wykryto też subtelny błąd w `verifyWindow()`: wywołanie `clearLease()` natychmiast czyściło właśnie zapisane `expectedWindow` — naprawione przez parametr `preserveWindow`.

## 2. Zmienione / dodane pliki

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/computer-use/computerUseTypes.ts` | 226 | Dodano `DesktopActivitySource`, `DesktopActivityKind`, `DesktopActivityEvent`. |
| `server/computer-use/desktopControlArbiter.ts` | 323 | Jawny model źródeł aktywności (`reportActivity`), `handleDeskMcpDisconnect` / `handleDeskMcpConnected`, `heartbeat` + timer wygaszania lease'a (`unref()`), `recoverAfterError`, priorytet `Emergency Stop` (`killSwitch` + `STOPPED`) w `acquire()`/`heartbeat()`/`reportActivity()`/`recoverAfterError()`, brak nadpisywania `USER` po błędzie `acquire()`, zachowanie `expectedWindow` w `verifyWindow`. *(Uwaga: 323 linie — nieznacznie ponad konwencję 300 linii.)* |
| `server/computer-use/deskMcpManager.ts` | 277 | W `onClose` dodano `cancelAllInFlight()` + `handleDeskMcpDisconnect(...)`; w `start()` po połączeniu `handleDeskMcpConnected()`; w `stop()` `handleDeskMcpDisconnect(...)`. |
| `server/__tests__/desktopControlArbiterHardening.test.ts` | — | Nowy pakiet 9 testów regresyjnych. |
| `ARCHITECTURE.md` | — | Usunięto nieaktualny opis `GetLastInputInfo` i zaktualizowano opis `DesktopControlArbiter`. |

## 3. Model własności i przejść

- **`nexus_automation` / `injected: true`**: aktualizuje `lastActivitySource = 'nexus_automation'`, nigdy nie wywołuje `USER_TAKEOVER` i nie zrywa lease'a AI.
- **`human_input` (zweryfikowane nie-injected wejście człowieka lub jawny tryb `user_control`)**: zrywa lease, ustawia `owner = 'USER'`, `yielded = true`, `requiresFocusValidation = true`, `reason = 'USER_TAKEOVER: ...'`.
- **`external_process` (np. zmiana okna przez inny proces)**: ustawia `owner = 'PAUSED'` i zrywa lease bez fałszywego `USER_TAKEOVER`.
- **`desk_mcp_disconnected`**: ustawia `deskMcpConnected = false`, zrywa lease i blokuje nowe wywołania (`DESK_MCP_DISCONNECTED`); po `handleDeskMcpConnected()` wymagane są ponowna obserwacja (`RESUME_REQUIRES_OBSERVATION`) oraz walidacja okna (`RESUME_REQUIRES_FOCUS_VALIDATION`).
- **`idle` / wygaśnięcie lease'a**: automatyczny timer czyści osierocony lease i przełącza `owner` na `'IDLE'`.
- **`STOPPED` (Emergency Stop / `killSwitch`)**: najwyższy priorytet — blokuje `acquire`, `heartbeat`, `reportActivity`, `setMode` i `recoverAfterError`.

## 4. Wyniki testów i weryfikacji

### Pełny przebieg (`npx vitest run --testTimeout=15000`, `npm run typecheck:server`, `npm run build`)
- `npm run typecheck:server`: **PASS** (exit `0`)
- `npm run build`: **PASS** (exit `0`, zbudowano w `2.61s`)
- Pierwszy pełny przebieg Vitest (49 plików, 344 testy): 46/49 plików PASS, 3 błędy:
  1. `desktopControlArbiter.test.ts` — błąd `clearLease()` w `verifyWindow()` (naprawione);
  2. `presentationJsonSerialization.test.ts` — timeout 30000 ms pod równoległym obciążeniem CPU;
  3. `workflowContinuation.test.ts` — timeout 15000 ms pod równoległym obciążeniem CPU.

### Ponowny przebieg po poprawce `verifyWindow()`
- `npx vitest run server/__tests__/desktopControlArbiter.test.ts server/__tests__/desktopControlArbiterHardening.test.ts server/__tests__/desktopFocusGuard.test.ts server/__tests__/presentationJsonSerialization.test.ts server/__tests__/workflowContinuation.test.ts --testTimeout=30000`: **5/5 plików, 36/36 testów PASS** (exit `0`).
- `npm run typecheck:server`: **PASS** (exit `0`).
- `npm run build`: **PASS** (exit `0`).

### Pokrycie nowych testów (`desktopControlArbiterHardening.test.ts`)
- automatyczne kliknięcie NEXUS (`computer_click` + `injected: true`) — brak `USER_TAKEOVER`;
- automatyczne wpisywanie tekstu (`computer_type` + `injected: true`) — brak `USER_TAKEOVER`;
- rzeczywista aktywność człowieka (`source: 'human_input'`) — `USER_TAKEOVER` i blokada AI;
- ruch myszy (`mouse_move`) i naciśnięcie klawisza (`key_press`) — rozróżnienie `injected` vs fizyczne;
- aktywność innego procesu (`external_process`) — `PAUSED` bez fałszywego `USER_TAKEOVER`;
- równoczesne workflow — `GUI_BUSY` bez naruszenia lease'a właściciela;
- utrata i odzyskanie połączenia Desk-MCP — `DESK_MCP_DISCONNECTED` + wymóg obserwacji i walidacji fokusu;
- automatyczne wygasanie osieroconego lease'a przez timer;
- odnawianie długiego lease'a przez okresowy heartbeat i odrzucanie nieaktualnego `leaseId`;
- Emergency Stop (najwyższy priorytet, również przez globalny `killSwitch`);
- odzyskiwanie po błędzie i brak nadpisywania `owner === 'USER'` po błędzie `USER_CONTROL_ACTIVE`.

## 5. Ograniczenia Windows (jawne)

- **Windows `GetLastInputInfo` nie rozróżnia źródła wejścia.** Timestamp zwracany przez `GetLastInputInfo` aktualizuje się identycznie przy fizycznym ruchu myszy/klawiaturze człowieka oraz przy syntetycznym wejściu wstrzykniętym przez `SendInput` / `desk-mcp`. Z tego powodu NEXUS **nie** używa już zmiany timestampu jako dowodu `USER_TAKEOVER`.
- W obecnej architekturze (Node.js + `desk-mcp` po stdio bez natywnego hooka C++/C# w pętli komunikatów Windows) nie ma wiarygodnej automatycznej detekcji fizycznego wejścia człowieka przez OS. Rozróżnienie opiera się na:
  1. jawnych zdarzeniach sterowania użytkownika (`user_control` w Dock/UI),
  2. oznaczonych zdarzeniach `reportActivity({ source, injected })`,
  3. wykrywaniu zmiany aktywnego okna (`computer_active_window` / `desktopFocusGuard.ts`).
- Pełna sprzętowa detekcja źródła wejścia wymagałaby osobnego natywnego procesu Windows (np. `WH_MOUSE_LL` / `WH_KEYBOARD_LL` sprawdzającego flagi `LLMHF_INJECTED` / `LLKHF_INJECTED` lub Raw Input zidentyfikowanego urządzenia).

## 6. Status LIVE E2E

- **LIVE E2E: NIE WYKONANO (nie deklarowane jako PASS).** Weryfikacja została przeprowadzona testami jednostkowymi i integracyjnymi w Vitest.
