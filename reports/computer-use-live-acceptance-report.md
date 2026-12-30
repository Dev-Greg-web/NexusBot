# NEXUS — Post-Fix Live Computer Use Acceptance Report

## 1. Wyniki per etap

| Etap | Status | Dowód |
| --- | --- | --- |
| `DISCOVERY_PASS` | **PASS** | `desk-mcp` przed `task-1798160314119-d45is`: `installed: true, running: false, connected: false, lifecycleState: "STOPPED", toolCount: 42, deskMcpToolCount: 0`. Po odpowiedzi modelu w `task-1798160314119-d45is` (`01:00:33.869Z` → `01:00:36.237Z`): `parseComputerToolCallsWithDiscovery` automatycznie uruchomiło `desk-mcp` → `running: true, connected: true, lifecycleState: "CONNECTED", toolCount: 88, deskMcpToolCount: 46, localFsToolCount: 39, localShellToolCount: 3`. |
| `MODEL_SCHEMA_PASS` | **PASS** | W zadaniu `task-1798160470208-i7u3h` (z już podłączonym `desk-mcp` i 88 narzędziami) model `openrouter/openrouter/free` otrzymał pełny schemat `computer_type` (`text*:string, inputMode?:enum("unicode"|"paste"), delayMs?:integer(0..500)`) i wygenerował kanoniczne wywołanie `computer_type` z dokładnie `{"text":"NEXUS E2E handoff approved"}`. |
| `PARSER_PASS` | **PASS** | W `task-1798160470208-i7u3h` walidator zaakceptował `computer_type` bez błędu `Unknown Computer Use tool` i przekazał wywołanie do dispatchera (`cu-9e0ed078-ed4c-477b-9566-f1eb93736795`, `args_json: {"text":"NEXUS E2E handoff approved"}`). Wcześniej, w `task-1798160314119-d45is`, wyhalucynowana nazwa `computer_use` została jawnie odrzucona z diagnostyczną listą wszystkich 88 narzędzi. |
| `PERMISSION_UI_PASS` | **NOT RUN** | Zatrzymane wcześniej przez **Focus Guard** (`FOCUS_PREFLIGHT_FAILED: Active window observation did not include a usable window title. No GUI action was dispatched.`), ponieważ sesja Windows była zablokowana (`LockApp`, `pid: 14900`, `title: ""`). |
| `MANUAL_APPROVAL_PASS` | **NOT RUN** | Brak wyświetlenia prośby o zgodę (ekran zablokowany); nie symulowano akceptacji użytkownika. |
| `GUI_ACTION_PASS` | **NOT RUN** | Brak wysłania jakiegokolwiek wejścia GUI (`computer_type` → `status: "blocked"`, `verified: 0`). |
| `CONTROL_RETURN_PASS` | **NOT RUN** | Lease GUI nie został nigdy przyznany (`desktopControl.owner: "IDLE"`, `leaseId: null`). Zadanie `task-1798160470208-i7u3h` zostało czysto anulowane (`status: "cancelled"`). |

## 2. Rejestr narzędzi przed i po discovery

- **Przed discovery (`42` narzędzia, `desk_mcp = 0`):**
  `audio_tts_speak`, `browser_open_url`, `browser_web_search`, `code_run`, `code_runner_status`, `davinci_build_timeline`, `davinci_import_media`, `davinci_probe_environment`, `davinci_project_action`, `davinci_render_export`, `doc_create`, `doc_edit`, `doc_read`, `fs_copy`, `fs_delete`, `fs_edit_file`, `fs_list_dir`, `fs_mkdir`, `fs_move`, `fs_patch_preview`, `fs_read_file`, `fs_search`, `fs_write_file`, `gemini_analyze_files`, `gemini_inspect_session`, `gemini_open_web`, `gemini_verify_report`, `git_branch`, `git_commit`, `git_diff`, `git_log`, `git_status`, `notebooklm_open`, `notebooklm_prepare_sources`, `notebooklm_verify_output`, `presentation_create`, `presentation_inspect`, `presentation_render_previews`, `shell_exec`, `video_plan_edit`, `video_probe_media`, `video_verify_export`.
- **Po discovery (`88` narzędzi, `desk_mcp = 46`):**
  Wszystkie powyższe **+** 46 narzędzi `desk-mcp`:
  `computer_active_window`, `computer_batch`, `computer_bench`, `computer_browser_click`, `computer_browser_descendants`, `computer_browser_eval`, `computer_browser_list`, `computer_browser_start`, `computer_browser_tree`, `computer_click`, `computer_clipboard_get`, `computer_clipboard_set`, `computer_close_window`, `computer_cursor`, `computer_desktop`, `computer_drag`, `computer_element_at`, `computer_find`, `computer_focus`, `computer_invoke`, `computer_key`, `computer_key_down`, `computer_key_up`, `computer_launch`, `computer_mouse_button`, `computer_mouse_move`, `computer_move`, `computer_ocr`, `computer_permissions`, `computer_polyline`, `computer_read_screen`, `computer_read_table`, `computer_screeninfo`, `computer_screenshot`, `computer_scroll`, `computer_select`, `computer_select_text`, `computer_selftest`, `computer_set_value`, `computer_type`, `computer_verify_state`, `computer_wait`, `computer_wait_element`, `computer_wait_window`, `computer_window_set_frame`, `computer_windows`.
- **Odkryty schemat `computer_type`:**
  ```json
  {
    "type": "object",
    "properties": {
      "text": { "type": "string" },
      "inputMode": { "type": "string", "enum": ["unicode", "paste"], "default": "unicode" },
      "delayMs": { "type": "integer", "minimum": 0, "maximum": 500, "default": 0 }
    },
    "required": ["text"]
  }
  ```

## 3. Dowody z uruchomionych zadań

### Zadanie 1: `task-1798160314119-d45is` (`run-1798160315612-hmo9j`) — cold discovery
- `00:58:36.782Z`: `gemini/gemini-3.8-flash` start → `00:59:36.795Z`: `TTFT timed out (60s)`.
- `00:59:36.810Z`: fallback `openrouter/openrouter/free` → `01:00:33.869Z`: completed.
- `01:00:33.869Z` → `01:00:36.237Z`: `parseComputerToolCallsWithDiscovery` uruchomiło `desk-mcp` (`CONNECTED`, `88` narzędzi), po czym jawnie odrzuciło wyhalucynowane `computer_use` z listą 88 narzędzi.

### Zadanie 2: `task-1798160470208-i7u3h` — pełny schemat `computer_type`
- `01:02:36.781Z`: `task.tool_started` → `computer_type` (`args: {"text":"NEXUS E2E handoff approved"}`).
- `01:02:37.215Z`: `cu-9e0ed078-ed4c-477b-9566-f1eb93736795` → `status: "blocked"`, `FOCUS_PREFLIGHT_FAILED: Active window observation did not include a usable window title. No GUI action was dispatched.`
- `01:02:40.814Z`: `cu-10e49ca6-9323-4c61-a763-3cd73eecd8fa` (`computer_active_window`) → `{"pid": 14900, "process": "LockApp", "title": "", "handle": 20840476}`.
- `01:03:04.905Z`: `cu-8b5a892f-4b70-440c-91da-4c9ca7b407dc` (`computer_windows`, `filter: "Notepad"`) zwróciło `*D:\Full Stack Road\OOPKnowunity.txt - Notepad++` (istniejąca praca użytkownika — nie była aktywowana).
- `01:03:10.530Z`: `cu-d7c85205-67be-43fd-b84c-0169fe725401` (`computer_launch`) → również zablokowane przez Focus Guard (`FOCUS_PREFLIGHT_FAILED`).
- `01:03:26.953Z`: zadanie `task-1798160470208-i7u3h` czysto anulowane.

## 4. Podsumowanie

Naprawa `computerUseToolDiscovery.ts` jest **potwierdzona na żywym backendzie** (`DISCOVERY_PASS`, `MODEL_SCHEMA_PASS`, `PARSER_PASS`), a **Focus Guard** prawidłowo zablokował wszelkie mutacje GUI na zablokowanym ekranie (`LockApp`). Etapy `PERMISSION_UI_PASS`, `MANUAL_APPROVAL_PASS`, `GUI_ACTION_PASS` i `CONTROL_RETURN_PASS` pozostają **NOT RUN** do momentu odblokowania ekranu Windows, ustawienia pustego okna Notatnika (`Bez tytułu — Notatnik`) jako aktywnego i ręcznego zatwierdzenia zgody w UI.
