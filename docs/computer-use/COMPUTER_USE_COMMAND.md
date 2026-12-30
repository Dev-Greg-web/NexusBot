# NEXUS `@computer-use` Command Guide

This document describes the **actual implemented behavior** of the explicit `@computer-use` command in NEXUS (`D:\FullStackRoad\NexusBot`).

---

## 1. Syntax

Start a message (or a standalone line outside quotes/code blocks) with `@computer-use` followed by a natural-language task:

```text
@computer-use Open Notepad and write "Hello from NEXUS". Save the file in my approved Projects directory as hello.txt.
```

Multiline instructions are preserved:

```text
@computer-use
Inspect the active window.
Take a screenshot and summarize what is visible.
```

The chat composer (`src/components/composer/ChatComposer.tsx`) provides `@computer-use` autocomplete via `CommandAutocomplete` and displays it as a tool badge.

---

## 2. Command Parsing Rules

Implemented in `server/computer-use/computerUseCommand.ts` (`parseComputerUseCommand`):

- Recognizes `@computer-use` at the start of a message or line (case-insensitive, word boundary).
- Preserves the full natural-language remainder (including multiline content).
- **Ignores non-executable spans:** fenced code blocks (```` ```...``` ````), inline code (`` `...` ``), and quoted strings (`"..."`, `'...'`). Documentation or quoted examples never trigger desktop automation.
- **Empty invocation:** returns an explicit error (`Please provide a task after @computer-use...`) without invoking the LLM or `desk-mcp`.

---

## 3. Execution Pipeline

1. **Detection:** `server/routes/chatRoute.ts` calls `parseComputerUseCommand(lastUserText)`.
2. **Emergency Stop Gate:** If `killSwitch.isStopped()` is true, returns an error immediately and records a `tool_error` step.
3. **Agent Permission Gate:** Checks `agentHasAnyComputerPermission(agent)`. Agents without explicit authorization cannot run Computer Use.
4. **MCP Connection:** If `desk-mcp` is installed and not yet connected, calls `computerUseService.start()`.
5. **Real Tool Discovery:** Injects ONLY the real tools currently returned by `computerUseService.listTools()`.
6. **Observe → Plan → Act → Verify Loop:** `server/computer-use/computerUseLoop.ts` parses both block (`<computer_tool name="...">{...}</computer_tool>`) and self-closing (`<computer_tool name="..." args='...' />`) tool calls, checks `killSwitch.assertAuthorized()` before every call, and runs `computerUseService.executeTool(...)`.
7. **Post-Action Evidence & Audit:** Actions are logged to `computer_use_logs` in SQLite and emitted as `computer.action` SSE events (including `computer_screenshot`).

---

## 4. Real Discovered Capabilities

Verified live against the installed `desk-mcp` (`node_modules/desk-mcp/server.mjs`): **46 MCP tools discovered** over stdio MCP.

- **Observation:** `computer_screenshot`, `computer_ocr`, `computer_screeninfo`, `computer_windows`, `computer_active_window`, `computer_read_screen`, `computer_find`, `computer_element_at`, `computer_read_table`, `computer_verify_state`, `computer_wait_window`, `computer_wait_element`, `computer_wait`, `computer_cursor`, `computer_permissions`, browser inspection tools.
- **Mouse:** `computer_click`, `computer_move`, `computer_mouse_move`, `computer_mouse_button`, `computer_drag`, `computer_polyline`, `computer_scroll`, `computer_invoke`, `computer_select`, `computer_select_text`, `computer_browser_click`.
- **Keyboard:** `computer_type`, `computer_key`, `computer_key_down`, `computer_key_up`, `computer_clipboard_set`, `computer_set_value`.
- **Window / App / Browser:** `computer_focus`, `computer_window_set_frame`, `computer_close_window`, `computer_launch`, `computer_desktop`, `computer_batch`, `computer_browser_start`, `computer_browser_eval`, `computer_selftest`, `computer_bench`.
- **Local Filesystem Tools (`localFileService.ts`):** `fs_list_dir`, `fs_read_file`, `fs_write_file`, `fs_edit_file`, `fs_search`, `fs_patch_preview`, `fs_copy`, `fs_move`, `fs_mkdir`, `fs_delete`.
- **Safe Git Tools (`gitSafeService.ts`):** `git_status`, `git_diff`, `git_log`, `git_branch`, `git_commit` (approval-gated; never pushes or resets).
- **Guarded Shell Tool (`localShellService.ts`):** `shell_exec` (sanitized env, approved cwd required, blocks `-EncodedCommand`, secret files, and `.env*`).

---

## 5. Permission Modes & Security Boundaries

- **`observe_only`:** Read/screenshot/inspection only. All mutating tools (including mutating `computer_batch` steps) are denied.
- **`ask_before_action`:** Mutating actions require explicit user approval.
- **`full_autonomous`:** Executes ordinary authorized tasks automatically while still enforcing:
  - Backend-persisted **Emergency Stop** kill switch.
  - Per-agent permissions (including recursive inspection of `computer_batch` sub-steps).
  - Consequential/sensitive action confirmation gates.
  - Filesystem boundaries: `getDefaultApprovedDirs()` excludes the NEXUS source repo; `allowAllUserDirs` is restricted to `os.homedir()` and still blocks the NEXUS repo, UNC paths, device namespace paths (`\\?\`), NTFS Alternate Data Streams, and drive-agnostic OS system directories.
  - Hard-blocked UAC/elevation/security-tampering commands.

---

## 6. ORCHESTRATOR Integration

`nexus-orchestrator` (`role: 'system_orchestrator'`) receives `buildOrchestratorPrompt()` and `buildComputerUsePromptBlock()` so it can coordinate planning, delegate preparation/verification to specialist agents, and invoke Computer Use directly when authorized. Background autonomous tasks executed by `taskWorker.ts` also run `runComputerUseLoop()` when the assigned agent holds Computer Use permissions and Emergency Stop is not active.

---

## 7. Emergency Stop Behavior

Emergency Stop is persisted in SQLite (`computer_use_settings.emergency_stopped`) and enforced in the backend (`server/computer-use/killSwitch.ts`):

- Activation (UI button, `Ctrl+Shift+F12`, Electron Dock hotkey, or `POST /api/computer-use/emergency-stop`) immediately aborts active runs, drains queued actions, kills the `desk-mcp` process tree, and locks HTTP screenshot/execute routes with HTTP `423`.
- Nothing (including `full_autonomous` or `userApproved: true`) can bypass Emergency Stop until explicitly reset.

---

## 8. Limitations

- Interactive GUI actions require an unlocked Windows desktop session (locked sessions, UAC/Secure Desktop, and exclusive fullscreen games block input/capture).
- `desk-mcp` spawning and live 46-tool discovery were verified in this environment; interactive Notepad typing/saving was not executed automatically in a headless run.
