# NEXUS — Full Autonomous Windows E2E Acceptance Test Report

## Status końcowy: **BLOCKED**

> **Test LIVE E2E został zatrzymany na warunku wstępnym #3 (Desk-MCP rozłączony).**
> Zgodnie z zasadą: *"Jeśli Desk-MCP jest rozłączony, nie udawaj wykonania testu. Zatrzymaj LIVE E2E i oznacz BLOCKED."*
> Nie uruchomiono mocków ani nie deklarowano sukcesu `COMPLETED`.

## 1. Metadane testu

- **Data i czas**: `2026-12-24 13:36 CET` (`2026-12-24T12:56:20Z` w odpowiedzi backendu)
- **System**: Windows (`http://127.0.0.1:8787`)
- **Dokładne polecenie testowe**:
  > `@computer-use`
  > "Przygotuj profesjonalną prezentację PowerPoint na temat ChatGPT Dots, zawierającą 30 slajdów. Zbadaj temat w internecie, wykorzystaj wiarygodne źródła, przygotuj dwa warianty prezentacji: ze źródłami i bez źródeł. Zapisz oba pliki w wybranym katalogu. Sprawdź wizualnie każdy slajd i popraw wykryte błędy."

## 2. Weryfikacja warunków wstępnych

| # | Warunek | Wynik | Dowód (live probe) |
| --- | --- | --- | --- |
| 1 | `ARCHITECTURE.md` przeczytane | **PASS** | Zaktualizowane po wszystkich 5 etapach hardeningu. |
| 2 | Backend (`127.0.0.1:8787/api/health`) | **PASS** | `{"ok":true,"db":{"ok":true,"schemaVersion":13,"journalMode":"wal"},"worker":{"running":true},"scheduler":{"running":true}}`. |
| 3 | **Połączenie Desk-MCP** | **BLOCKED** | `installed: true`, `running: false`, `connected: false`, `deskMcpToolCount: 0`; specjalizacja `desktop-control`: `capabilityState: "CONFIGURED"`, `status: "unavailable"`, `"desk-mcp installed (start to connect)."`. |
| 4 | Providerzy AI (`/api/providers/status`) | **NOT VERIFIED** | `/api/providers` → `404`; `/api/providers/status` przekroczyło timeout `3s`. Specjalizacja `gemini` w `/api/computer-use/status` zgłasza `authenticated: true` (klucz skonfigurowany), ale nie zweryfikowano żywego połączenia z API. |
| 5 | Desktop Control Arbiter | **PASS** | `owner: "IDLE"`, `emergencyStopped: false`, `desktopControlMode: "cooperative"`, `mode: "full_autonomous"`, `yielded: false`. *(Uwaga: w snapshotcie pola `desktopControl.deskMcpConnected: true` utrzymuje się domyślna wartość początkowa dopóki `deskMcpManager.stop()`/`onClose` nie zostanie wywołane — dodatkowa obserwacja do odnotowania.)* |
| 6 | Native Presentation Tool | **PASS** | `capabilityState: "READY"`, `python-pptx`, `Pillow`, `matplotlib`, `pywin32` (`win32com.client`) dostępne (`python_deps=OK`, `pywin32=OK`). |
| 7 | Local Filesystem Tool | **PASS** | `capabilityState: "READY"`, `localFsToolCount: 33`, `approvedDirs: ["C:\\Users\\Asus\\Desktop", "C:\\Users\\Asus\\Documents", "C:\\Users\\Asus\\Downloads", "D:\\FullStackRoad\\NexusBot"]`. |
| 8 | Visual QA | **NOT VERIFIED** | Zależności Python/COM obecne, ale test renderowania 60 slajdów nie został uruchomiony z powodu `BLOCKED` na warunku wstępnym #3. |
| 9 | Testy automatyczne i build | **PASS** | Ostatnie potwierdzone wyniki z tej sesji: `npx vitest run` (52/53 plików + ponowny przebieg 2/2 = **15/15 PASS**), `npm run typecheck:server` (**PASS**, exit `0`), `npm run build` (**PASS**, exit `0`). |

## 3. Rzeczywisty przebieg testu LIVE E2E

- **Faza 1 (Warunki wstępne)**: wykonano sondowanie na żywo (`http://127.0.0.1:8787/api/health`, `/api/computer-use/status`, `/api/providers/status`, Python `pptx/PIL/matplotlib/win32com.client`, `Get-Process POWERPNT`).
- **Zatrzymanie**: na warunku #3 wykryto, że `desk-mcp` jest zainstalowany, ale **nie uruchomiony i nie połączony** (`running: false`, `connected: false`, `deskMcpToolCount: 0`).
- **Fazy 2–7**: nie zostały uruchomione.

## 4. Status kryteriów zaliczenia (LIVE E2E)

| # | Kryterium | Status |
| --- | --- | --- |
| 1 | Rzeczywiste uruchomienie przez `@computer-use` | **BLOCKED** |
| 2 | Rzeczywiste wykonanie Research (`@web_search` dla ChatGPT Dots) | **BLOCKED** |
| 3 | Powstanie 30-slajdowej prezentacji **ze źródłami** | **BLOCKED** |
| 4 | Powstanie 30-slajdowej prezentacji **bez źródeł** | **BLOCKED** |
| 5 | Oba PPTX zapisane i otwieralne | **BLOCKED** |
| 6 | Kontrola wizualna wszystkich 60 slajdów | **BLOCKED** |
| 7 | Brak krytycznych błędów | **NOT VERIFIED** |
| 8 | Poprawne zamknięcie zarządzanych aplikacji | **NOT VERIFIED** |
| 9 | Zwolnienie kontroli pulpitu | **PASS** (`owner: "IDLE"`, brak aktywnego lease'a) |
| 10 | Rzeczywisty status `COMPLETED` | **BLOCKED** |

## 5. Szczegóły środowiskowe

- **Moduły sprawdzone**: backend proxy, SQLite WAL, `computer-use/status`, `desktopControlArbiter`, `presentation` (zależności Python), `filesystem`, `providers`.
- **Moduły uruchomione w ramach E2E**: **żadne** (zatrzymano przed wysłaniem promptu).
- **Wyniki Research**: **BRAK** (`BLOCKED`).
- **Lokalizacje plików PPTX**: **BRAK** (`BLOCKED` — nie wygenerowano).
- **Liczba slajdów**: `0 / 60` (`BLOCKED`).
- **Wyniki Visual QA**: **NOT VERIFIED** (`BLOCKED`).
- **Stan procesów Windows (`POWERPNT`)**: brak uruchomionych instancji podczas sondowania.
- **Stan Desk-MCP**: `installed: true`, `running: false`, `connected: false`, `deskMcpToolCount: 0`.

## 6. Testy automatyczne vs LIVE E2E

| Rodzaj testu | Status | Uwagi |
| --- | --- | --- |
| Testy automatyczne (Vitest) | **PASS** | 53 pliki / 372 testy (ostatnie poprawki zweryfikowane przez `typecheck:server` i `build` z exit `0`). |
| `npm run typecheck:server` | **PASS** | exit `0`. |
| `npm run build` | **PASS** | exit `0`. |
| **LIVE E2E na Windows** | **BLOCKED** | Zatrzymano z powodu rozłączonego `desk-mcp` i niezweryfikowanego `/api/providers/status`. |

## 7. Jak odblokować LIVE E2E

1. Uruchomić i połączyć `desk-mcp` w UI NEXUS-a (lub przez `POST http://127.0.0.1:8787/api/computer-use/start`) i potwierdzić `connected: true` oraz `deskMcpToolCount > 0`.
2. Sprawdzić dostępność providerów przez `GET http://127.0.0.1:8787/api/providers/status` (z większym timeoutem niż 3 s lub po sprawdzeniu połączenia sieciowego).
3. Zweryfikować i opcjonalnie ustawić domyślny stan `desktopControlArbiter.deskMcpConnected` na `false` przy starcie backendu, dopóki `deskMcpManager` nie nawiąże pierwszego połączenia.
4. Ponownie uruchomić powyższe polecenie `@computer-use` przez rzeczywisty interfejs NEXUS-a, a następnie ocenić oba pliki PPTX i wszystkie 60 podglądów PNG.
