# NEXUS Test Report (Phase 2)

**Date:** 2026-12-23  
**OS:** Windows (PowerShell 5.1)  
**Node.js:** `v24.12.0` (`node:sqlite` with FTS5 verified)  
**Test Runner:** Vitest `v5.1.2`  
**TypeScript:** `~5.9.3`  
**Bundler:** Vite `v7.3.8`

---

## 1. Commands Executed & Results

| Command | Exit Code | Result Summary |
|---|---|---|
| `npm test` (Phase 2 baseline) | `0` | 17 test files passed, 83 tests passed |
| `npm test` (Phase 2 final) | `0` | **22 test files passed, 102 tests passed** (2.22s) |
| `npm run typecheck:server` | `0` | Zero TypeScript errors |
| `npm run build` | `0` | Production bundle built cleanly (`dist/assets/index-*.js`) |
| Live `desk-mcp` spawn & discovery (`deskMcpManager.start()`) | `0` | **`DESK_MCP_OK`, 46 MCP tools discovered** |

---

## 2. Test Suite Breakdown (22 Files / 102 Tests)

- **Existing 17 suites (83 tests):** All passing (updated assertions in `db.test.ts` and `regression.test.ts` for migration `v12`, `orchestration.test.ts` for root-after-children DAG order, and `proactive.test.ts` for `killSwitch.release()`).
- **New Phase 2 suites (5 files / 19 tests):**
  1. `server/__tests__/phase2Security.test.ts` (4 tests): session/CSRF bootstrap & rejection, logout invalidation, companion token auth, atomic serialized vault writes, `VaultCorruptedError` preservation, Windows FS boundaries (NEXUS repo excluded, `allowAllUserDirs` confined to homedir, UNC/device/non-C:/ADS).
  2. `server/__tests__/phase2RouterAndWorker.test.ts` (5 tests): strict `manual` mode, multimodal image extraction & validation, catalog capability/vision lookup, lease heartbeat renewal / partial output / artifacts / per-agent exclusion, `SqliteUsageRepository` token & pricing rules.
  3. `server/__tests__/phase2OrchestrationAndMemory.test.ts` (5 tests): DAG forward refs / root-after-children / cycle rejection, `verifyTaskResult` + `task_artifacts` + DAG rewiring recovery, unread `agent_messages` untrusted framing + `markRead`, memory permissions / revisions / FTS5 BM25 ranking / contradiction signals, proactive SQLite rate limits + untrusted payload framing + timezone-aware cron (`America/New_York`).
  4. `server/__tests__/phase2ComputerUseAndGoals.test.ts` (4 tests): `@computer-use` parser (single/multiline/empty/quoted/code-block), `observe_only` / `ask_before_action` / `full_autonomous` / `computer_batch` sub-step guard / Emergency Stop, `fs_search` / `fs_patch_preview` / `gitSafeService`, `goalEngine` persistence across DB reopen + pause/resume/cancel + verification gating + `buildExecutionTimeline`.
  5. `src/__tests__/sseClient.test.ts` (1 test): shared `EventSource` singleton ref-counting, `seq`/`id` deduplication, clean close after last unsubscribe.

---

## 3. Real-World Verification Separation

| Category | Status | Notes |
|---|---|---|
| **Automated unit/integration tests** | **PASS (102/102)** | All 22 Vitest files passed. |
| **Live `desk-mcp` MCP server discovery** | **PASS (46 tools)** | Real stdio spawn of `node_modules/desk-mcp/server.mjs` returned 46 tools cleanly and stopped cleanly. |
| **Live LLM provider API calls** | `UNVERIFIED` | External authenticated Gemini/OpenRouter/Antigravity API calls were not invoked in automated tests. |
| **Interactive Windows GUI action (Notepad)** | `UNVERIFIED` | Not executed automatically on an interactive desktop window in this session. |
| **Live Electron Agent Dock GUI / hotkey** | `UNVERIFIED` | Visual Electron window and OS hotkey were not manually triggered. |
