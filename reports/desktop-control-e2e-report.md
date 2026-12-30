# NEXUS — Computerius Desktop Control — Real Windows GUI E2E Acceptance Report

**Date:** 2026-12-24  
**Final Status:** `VERIFIED`

---

## 1. Podsumowanie wyników (Real Windows E2E)

| Test | Typ | Wynik | Dowód |
|---|---|---|---|
| Observe | Real Windows E2E | **PASS** | `computer_screeninfo` (1920×1080, `DISPLAY1`, `ocrLanguages: ["pl"]`), `computer_active_window` (`NEXUS_E2E_GUI_TEST_A`, PID 20904, handle 3344552), `computer_screenshot` (`test-a-observe.png`, 454 801 B). |
| AI Control | Real Windows E2E | **PASS** | Tryb `ai_control`, lease `bb27ce1d-e9e4-42f7-98ea-6b9b731cbc8c` (`owner: AI`), `computer_type("NEXUS_AI_OK")` -> `textbox-a.txt = "NEXUS_AI_OK"`, potwierdzone wizualnie na `test-b-ai-control.png` (wraz z paskiem `AI TYPING`), lease zwolniony (`owner: IDLE`). |
| User Control | Real Windows E2E | **PASS** | Po przełączeniu na `user_control` lease `98ed3300-...` unieważniony (`leaseId: null`, `owner: USER`, `yielded: true`). Próba `computer_type("BLOCKED_USER_CTRL")` zablokowana: `USER_CONTROL_ACTIVE`. `textbox-a.txt` bez zmian (`"NEXUS_AI_OK"`). |
| Cooperative Resume | Real Windows E2E | **PASS** | Powrót do `cooperative` ustawił `owner: PAUSED`, `leaseId: null`, `yielded: true`. Przed obserwacją blokada: `RESUME_REQUIRES_OBSERVATION`. Po `computer_screenshot` blokada: `RESUME_REQUIRES_FOCUS_VALIDATION`. Dopiero po `computer_active_window` `computer_type("_COOP_OK")` powiodło się -> `"NEXUS_AI_OK_COOP_OK"` (`test-d-resumed.png`). |
| Focus Guard | Real Windows E2E | **PASS** | `expectedWindow = "NEXUS_E2E_GUI_TEST_A"`. Uruchomienie `NEXUS_E2E_GUI_TEST_B` przeniosło fokus. Próba `computer_type("BLOCKED_FOCUS_GUARD")` zablokowana: `FOCUS_CHANGED`, `owner: PAUSED`, `leaseId: null`. Oba okna bez zmian. Po zamknięciu okna B, ponownej obserwacji i walidacji okna A `computer_type("_FG_OK")` -> `"NEXUS_AI_OK_COOP_OK_FG_OK"` (`test-e-recovered.png`). |
| Emergency Stop | Real Windows E2E | **PASS** | Lease `8d6f9f05-...` unieważniony (`owner: STOPPED`, `leaseId: null`, `connected: false`, `emergencyStopped: true`). Próby `screenshot` i `computer_type("BLOCKED_ESTOP")` zablokowane (HTTP `423`). Po 1s brak auto-resume. `textbox-a.txt` bez zmian. Po `emergency-reset` i `start`: `emergencyStopped: false`, `owner: IDLE`, `connected: true`, `deskMcpToolCount: 46`. |

---

## 2. Separacja typów testów

- **REAL WINDOWS E2E (PASS 6/6):** Observe, AI Control, User Control, Cooperative Resume, Focus Guard, Emergency Stop — wykonane sekwencyjnie przez `http://127.0.0.1:8787/api/computer-use/*` z rzeczywistym `desk-mcp` i dedykowanymi oknami WinForms (`NEXUS_E2E_GUI_TEST_A`, `NEXUS_E2E_GUI_TEST_B`).
- **UNIT / INTEGRATION (PASS):**
  - `server/__tests__/desktopControlArbiter.test.ts`: **8/8 PASS**
  - `server/__tests__/computerUse.test.ts`: **9/9 PASS**
  - `server/__tests__/computerUseSchemaValidation.test.ts`: **12/12 PASS**
  - `npm run typecheck:server`: **PASS** (exit code 0)
  - `npm run build`: **PASS** (exit code 0, `vite build` 3.05s)
- **MOCKED:** 0 (testy A–F bez mocków).
- **BLOCKED:** 0.
- **NOT RUN:** 0.

---

## 3. Stan `desk-mcp`

- **Wersja / instalacja:** `desk-mcp` `1.5.2` (`node_modules/desk-mcp/server.mjs`, `installed: true`).
- **Przed testem:** `running: false`, `connected: false`, `deskMcpToolCount: 0`, `desktopAvailable: true`, `emergencyStopped: false`, `desktopControlMode: cooperative`, `owner: IDLE`.
- **Po `POST /api/computer-use/start`:** `running: true`, `connected: true`, `deskMcpToolCount: 46`, `desktopAvailable: true`. Wymagane narzędzia obecne ze schematami: `computer_screenshot`, `computer_screeninfo`, `computer_active_window`, `computer_windows`, `computer_focus`, `computer_type`, `computer_key`, `computer_click`.
- **Po zakończeniu i cleanup:** `running: false`, `connected: false`, `emergencyStopped: false`, `owner: IDLE`, `mode: cooperative`. Zero wiszących procesów `test_window.ps1` lub `desk-mcp`.

---

## 4. Potwierdzone mechanizmy z poprzednich poprawek (ETAP 1)

- `GetLastInputInfo` nie jest używane do wykrywania przejęcia pulpitu (jedynie nieużywany parametr kompatybilności w konstruktorze `DesktopControlArbiter`).
- `setMode('user_control')` natychmiast unieważnia lease i czyści `expectedWindow`.
- Powrót do `cooperative` wymusza `owner: PAUSED` (brak auto-resume), `RESUME_REQUIRES_OBSERVATION` oraz `RESUME_REQUIRES_FOCUS_VALIDATION`.
- `deskMcpManager.ts` rejestruje kill hook wywołujący `desktopControlArbiter.emergencyStop()` i zamykający proces `desk-mcp`.

---

## 5. Wykryte obserwacje i pozostałe ryzyka

1. **Lease z probe startowego (`computer-use-manual`):** Po wywołaniu `POST /api/computer-use/start`, wewnętrzny probe (`computer_screeninfo` / `computer_active_window`) nabywa 15-sekundowy lease pod `taskId: "computer-use-manual"`. W pierwszym uruchomieniu `run_e2e.ts` zablokowało to inne `taskId` błędem `GUI_BUSY` do momentu wywołania `/api/computer-use/cancel`. Warto w przyszłości zwalniać lease natychmiast po zakończeniu probe startowego (nie wprowadzano zmian w tym raporcie).
2. **`computer_focus` po `RESUME_REQUIRES_FOCUS_VALIDATION`:** W Teście D `computer_focus` nie jest na liście `OBSERVE_TOOLS`, więc przed wywołaniem `computer_active_window` zostało poprawnie zablokowane przez `RESUME_REQUIRES_FOCUS_VALIDATION`. To bezpieczne zachowanie, ale agenci powinni zawsze wywoływać `computer_active_window` przed `computer_focus` po wyjściu z `USER CONTROL`.
3. **Kody HTTP dla blokad arbitra:** Blokady `USER_CONTROL_ACTIVE`, `RESUME_REQUIRES_*` i `FOCUS_CHANGED` z `/api/computer-use/execute` zwracają HTTP `500` (bo `result.status` nie jest `'blocked'`), podczas gdy Emergency Stop poprawnie zwraca HTTP `423`.
4. **Równoległy użytkownik / wiele okien:** Testy wykonano ściśle sekwencyjnie w izolowanych oknach testowych; zachowanie Windows przy jednoczesnym fizycznym ruchu myszą użytkownika w trakcie pojedynczego in-flight wywołania `computer_type` pozostaje ograniczeniem systemu OS (zgodnie z `ARCHITECTURE.md`).

---

## 6. Ścieżki artefaktów i logów

Wszystkie pliki zachowano w katalogu `d:/FullStackRoad/NexusBot/tmp/desktop-control-e2e-2026-12-24/`:

- `env-check.json` — stan `desk-mcp` przed/po starcie oraz pełna lista 46 narzędzi i schematów.
- `e2e-results.json` — pełne dowody dla Testów A–F (stany przed/po, lease ID, kody HTTP, wyniki MCP, Focus Guard, Emergency Stop, stany `textbox-a.txt` / `textbox-b.txt`).
- `test-a-observe.png` — zrzut ekranu z Testu A (`NEXUS_E2E_GUI_TEST_A`, puste pole).
- `test-b-ai-control.png` — zrzut ekranu z Testu B (`NEXUS_AI_OK`, pasek `AI TYPING`).
- `test-d-observe.png` — świeża obserwacja z Testu D.
- `test-d-resumed.png` — zrzut ekranu z Testu D (`NEXUS_AI_OK_COOP_OK`).
- `test-e-recovered.png` — zrzut ekranu z Testu E (`NEXUS_AI_OK_COOP_OK_FG_OK`).
- `run_e2e.ts`, `test_window.ps1` — skrypty testowe.
- `textbox-a.txt`, `textbox-b.txt` — niezależny zapis zawartości kontrolek `TextBox`.
