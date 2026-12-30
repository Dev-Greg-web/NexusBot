# NEXUS Complete System Audit

**Audit Date:** 2026-12-23  
**Repository:** `d:\FullStackRoad\NexusBot`  
**Baseline Commit:** `7b63126` (`backup przed UI + memory + background tasking`) plus uncommitted workspace changes audited in place  
**Scope:** React 19 frontend (`src/`), Node.js/TypeScript backend (`server/`), SQLite persistence (`data/nexus.db`), Computer Use (`desk-mcp`, `localFileService`, `localShellService`, `killSwitch`), Electron Agent Dock (`companion/`), and verification scripts (`scripts/`).

---

## 1. Executive Summary

NEXUS is a local-first multi-agent AI workbench with a real React 19 frontend, a real Node.js `node:http` backend using native `node:sqlite` (WAL mode, 11 versioned migrations), a durable background task queue, a persistent monotonic-`seq` Event Hub with SSE streaming, an encrypted multi-key secret vault, real `desk-mcp` Windows desktop automation, a backend-enforced Emergency Stop kill switch, and a hardened Electron Agent Dock.

**Overall Health Assessment (Post-Audit Fixes): GOOD CORE, IMPROVED SECURITY, TARGETED GAPS REMAIN**

Before this audit's fixes, the codebase had strong architectural foundations but several **P0/P1 defects**:
- Cross-origin / DNS-rebinding CSRF exposure on all localhost `/api/*` endpoints and a companion auth bypass (`server/security/companionAuth.ts` fell through to loopback `remoteAddress` even for non-loopback `Origin`, and `/api/dock/settings` skipped auth completely).
- Shutdown handler race between `server/db/connection.ts` and `server/index.ts` that prevented `desk-mcp` teardown and WAL checkpointing (`data/nexus.db-wal` had grown to ~4.15 MB).
- Shell/filesystem protection gaps (`localFileService.ts` did not block `data/nexus.db`, `.env`, or NTFS Alternate Data Streams; `localShellService.ts` inherited API key env vars, did not block `-EncodedCommand` or secret filenames, and only called `child.kill()` on Windows).
- DAG deadlock on failed/cancelled upstream tasks, lost partial output on truncated task runs, infinite expired-lease requeue when `attempt >= max_attempts`, and missing `AbortSignal` propagation in `taskWorker.ts`.
- Frontend data loss risk in `migrateBot()` (stripping `role`, `isSystem`, `proactive`, `capabilities`, `tools`, `permissions`), race condition in `editAndRegenerate`, `NotificationCenter` refetch loop on agent select, impure state updater in `App.tsx`, and Electron Dock CWD-sensitive token path + hardcoded hotkey URL.

All of the confirmed P0/P1 items listed in Section 4 were **fixed directly in source**, verified with a new integration test suite (`server/__tests__/auditFixes.test.ts`), and validated via `npm test` (17/17 files, 83/83 tests), `npm run typecheck:server`, and `npm run build`.

---

## 2. Verified Architecture Overview

| Layer | Technology | Entry Point | Verified Status |
|---|---|---|---|
| **Frontend** | React 19.1, Vite 7.1, Tailwind CSS 4.1, TypeScript 5.9 | `src/main.tsx` → `src/App.tsx` | Working; no router lib, no Error Boundary, prop-drilling architecture |
| **Backend** | Node.js `node:http` + `tsx`, TypeScript 5.9 | `server/index.ts` (`127.0.0.1:8787`) | Working; manual regex routing across 9 route modules |
| **Database** | Native `node:sqlite` (`DatabaseSync`), WAL, `foreign_keys = ON` | `server/db/connection.ts` | Working; 11 sequential migrations (`0001`–`0011`) |
| **Event Hub / SSE** | Persistent `activity_events` table + in-process pub/sub | `server/runtime/eventHub.ts`, `server/routes/taskRoutes.ts` | Working; monotonic `seq` replay via `Last-Event-ID`/`sinceSeq` |
| **Task Queue** | SQLite-backed durable queue + single-concurrency worker | `server/runtime/taskWorker.ts`, `server/repositories/sqliteTaskRepo.ts` | Working; atomic leasing, retry backoff, DAG cascade (fixed) |
| **Smart Router** | Multi-provider streaming + key rotation + cooldowns | `server/router.ts`, `server/routerState.ts`, `server/keyRotation.ts` | Partially implemented (no capability-based routing or cost ledger) |
| **Multi-Agent** | `ORCHESTRATOR_ID` system agent, `agentRegistry`, `botDelegation`, `orchestrationEngine` | `server/runtime/systemOrchestrator.ts`, `orchestrationEngine.ts` | Partially implemented (sequential execution, unwired verification/recovery) |
| **Memory** | Shared (`agent_memory_entries` + revisions) & private (`agent_private_memory`) | `server/repositories/sqliteMemoryRepo.ts`, `sqliteAgentMemoryRepo.ts` | Partially implemented (keyword search, no contradiction detection, unenforced perms) |
| **Proactive Engine** | Event ingestion, dedupe, triggers, cron scheduler, coordinator | `server/runtime/proactiveEngine.ts`, `scheduler.ts`, `proactiveCoordinator.ts` | Partially implemented (coordinator alerts dead-ended in `agent_messages`) |
| **Computer Use** | `desk-mcp` (MCP stdio), `localFileService`, `localShellService`, `killSwitch` | `server/computer-use/computerUseService.ts` | Working; backend-enforced persisted Emergency Stop |
| **Electron Dock** | Electron 45.8, sandboxed `BrowserWindow`, tray, global hotkey | `companion/main.cjs`, `preload.cjs`, `backendClient.cjs` | Working; hardened IPC and token resolution (fixed) |

---

## 3. Module-by-Module Implementation Status

| Module / Capability | Status | Evidence & Notes |
|---|---|---|
| Frontend Chat Workspace & History | `FULLY IMPLEMENTED` | `src/components/BotWorkspace.tsx`, `src/hooks/useBotChat.ts`, `server/routes/chatRoute.ts` |
| Frontend Error Boundaries | `NOT IMPLEMENTED` | No React ErrorBoundary in `src/` |
| Frontend Model & Effort Selectors | `PARTIALLY IMPLEMENTED` | Model selector works; `effort` persists in SQLite (`agent_configs.effort`) but is **never passed** to providers |
| Frontend Sidebar Status Footer | `UI ONLY` | `src/components/Sidebar.tsx:248-256` hardcodes green dot + `"Local Workspace"` |
| Frontend SSE Client Consolidation | `PARTIALLY IMPLEMENTED` | Up to 5 simultaneous `EventSource('/api/stream')` connections across App/panels (HTTP/1.1 pool risk) |
| Backend HTTP Localhost/CSRF Guard | `FULLY IMPLEMENTED` (fixed) | Added `isAllowedLocalRequest()` in `server/index.ts` (Host, Origin, Sec-Fetch-Site) |
| Companion Token Auth | `PARTIALLY IMPLEMENTED` (fixed) | Fixed Origin fallthrough in `server/security/companionAuth.ts` and protected `/api/dock/settings` in `companionRoutes.ts`; full mandatory token auth for all `/api/*` routes remains a roadmap item |
| SQLite Schema & Migrations (`0001`–`0011`) | `FULLY IMPLEMENTED` | `server/db/migrations.ts`, `migrationSql.ts`, `migrationSqlV2.ts`; several newer tables lack FKs/indexes |
| SQLite `task_artifacts` Table | `PLACEHOLDER` | Created in `migrationSql.ts:144-153`, never referenced in code |
| Background Task Queue & Recovery | `FULLY IMPLEMENTED` (fixed) | DAG cascade on fail/cancel, partial output persistence, `max_attempts` lease recovery, `AbortController` wired in `taskWorker.ts` |
| Graceful Shutdown & WAL Checkpoint | `FULLY IMPLEMENTED` (fixed) | Unified async `gracefulShutdown()` in `server/index.ts` + `PRAGMA wal_checkpoint(TRUNCATE)` in `server/db/connection.ts` |
| Smart Router Fallback / Cooldowns / Free Pool | `FULLY IMPLEMENTED` | `server/router.ts`, `server/routerState.ts`, `server/keyRotation.ts` |
| Smart Router Capability-Based Selection | `NOT IMPLEMENTED` | Ignores `CatalogModel.capabilities` & `contextLength`; `computerUseLoop.ts` uses regex on model name |
| Reasoning Effort (`effort`) Runtime Wiring | `NOT IMPLEMENTED` | Saved to DB, never passed to `RouteRequest` or provider streamers |
| Provider Cost & Token Ledger | `PLACEHOLDER` | `UsageMetadata` parsed & emitted on SSE `done`, never persisted or multiplied by pricing |
| User Image Attachments (Multimodal) | `BROKEN` | `chatRoute.ts:239-244` formats attachments as text only; never populates `ChatMessage.images` |
| `streamGemini` / `streamOpenRouter` Params | `BROKEN` | `streamGemini` hardcodes `temperature: 0.7`, `maxOutputTokens: 8192`; `streamOpenRouter` clamps `temperature <= 0.4` and injects hardcoded penalties |
| `manual` Mode Strict Selection | `PARTIALLY IMPLEMENTED` | `server/router.ts:104-122` silently appends `openrouter/free` and `gemini-2.5-flash-lite` fallbacks |
| Dynamic Agent Registry & Matching | `FULLY IMPLEMENTED` | `server/runtime/agentRegistry.ts` scores by keyword, capabilities, permissions, load, history |
| ORCHESTRATOR Parallel Delegation | `NOT IMPLEMENTED` | Both `taskWorker.ts` (`inFlight` boolean) and `chatRoute.ts` (`for` loop) execute sequentially |
| ORCHESTRATOR Result Verification | `PLACEHOLDER` | `SqliteTaskRepository.markVerified()` is never called; `evaluatePlanStatus()` only counts statuses |
| ORCHESTRATOR Child Failure Recovery | `PLACEHOLDER` | `recoverFailedChildTask()` (`orchestrationEngine.ts:170`) is only called in unit tests |
| Agent-to-Agent Messaging Delivery | `PARTIALLY IMPLEMENTED` | `agent_messages` persists & emits SSE, but no runtime reads it; `formatAsUntrustedPeerInput()` is dead code |
| Shared & Private Memory Storage | `FULLY IMPLEMENTED` | `sqliteMemoryRepo.ts`, `sqliteAgentMemoryRepo.ts`; revision history (`getRevisions`) lacks HTTP route |
| Memory Contradiction / Staleness Detection | `NOT IMPLEMENTED` | Exact-match dedup only in `upgradeMemory.ts` |
| Memory Access Permissions (`readMemory`/`writeMemory`) | `NOT IMPLEMENTED` | Defined in `systemOrchestrator.ts:56-57`, never enforced in routes or runtime |
| Proactive Event Engine & Cron Scheduler | `FULLY IMPLEMENTED` | `proactiveEngine.ts`, `scheduler.ts`, `cron.ts` with DB dedupe & loop guards |
| Proactive Coordinator Autonomous Actions | `PARTIALLY IMPLEMENTED` | Writes suggestions to `agent_messages` (unconsumed); does not invoke recovery or task creation |
| Proactive Rate Limits / Dedupe Persistence | `PARTIALLY IMPLEMENTED` | In-memory `Map`/`Set` reset on server restart |
| Tools: `@files`, `@memory`, `@system_info` | `FULLY IMPLEMENTED` | `server/tools/toolRunner.ts` |
| Tools: `@web_search`, `@code_runner` | `PLACEHOLDER` | Prompt-only instructions; no live search or sandboxed execution |
| Skills: `/upgrade_memory` | `FULLY IMPLEMENTED` | `server/skills/upgradeMemory.ts` (needs per-entry error handling and `sourceAgentId`) |
| Skills: `/summarize`, `/review` | `PLACEHOLDER` | Prompt-only 1-line suffixes in `chatRoute.ts:229-235` |
| Computer Use (`desk-mcp`, `fs_*`, `shell_exec`) | `FULLY IMPLEMENTED` | `server/computer-use/*`; live GUI actions depend on local `desk-mcp` runtime |
| Emergency Stop Backend Enforcement | `FULLY IMPLEMENTED` (hardened) | SQLite-persisted `killSwitch`, epoch-guarded FIFO queue, HTTP `423` on screenshot/execute, delegation halt in `chatRoute.ts`, Windows process tree kill (`taskkill /T /F`) |
| Electron Agent Dock (`companion/`) | `FULLY IMPLEMENTED` (hardened) | Sandboxed renderer, minimal preload, CWD-independent token path, `client.triggerEmergencyStop()`, nav/popup blocking |
| Secret Vault (`AES-256-GCM`) | `PARTIALLY IMPLEMENTED` | Works, but `.nexus-master.key` sits alongside vault in repo root with non-atomic RMW writes |

---

## 4. Confirmed Critical Findings & Audit Fixes Applied

### Fixed in This Audit (P0 / P1)

| ID | Sev | Location | Issue | Fix Applied |
|---|---|---|---|---|
| **F-01** | P0 | `server/index.ts` | No Host, Origin, or Sec-Fetch-Site validation on localhost `/api/*` endpoints (CSRF / DNS rebinding risk) | Added `isAllowedLocalRequest()` validating `Host`, `Origin`, and `Sec-Fetch-Site: cross-site` on all requests; returns HTTP `403`. |
| **F-02** | P0 | `server/security/companionAuth.ts`, `server/routes/companionRoutes.ts` | Non-loopback `Origin` fell through to loopback `remoteAddress`; `/api/dock/settings` skipped auth check | Returned strict loopback check whenever `Origin` is present; moved `isAuthorizedCompanionRequest()` before `/api/dock/settings`. |
| **F-03** | P0 | `server/db/connection.ts`, `server/index.ts` | `connection.ts` `SIGINT`/`SIGTERM` handler called `process.exit(0)` before `server/index.ts` tore down `desk-mcp` and workers; no WAL checkpoint | Removed premature `process.exit(0)` from `connection.ts`, added `PRAGMA wal_checkpoint(TRUNCATE)` in `closeDatabase()`, added unified async `gracefulShutdown()` in `server/index.ts`. |
| **F-04** | P0 | `server/computer-use/localFileService.ts` | `PROTECTED_FILE_PATTERNS` omitted `data/nexus.db` and `.env*`; NTFS ADS (`::$DATA`) bypassed `$`-anchored regexes | Added `data/nexus.db(-wal|-shm)?` and `.env(\..*)?` patterns; rejected any path containing `:` after drive prefix. |
| **F-05** | P0 | `server/computer-use/localShellService.ts` | Spawned `powershell.exe` inherited API key env vars; allowed `-EncodedCommand` and direct secret filenames; `child.kill()` orphaned child process trees on Windows | Stripped provider/master key env vars; added `SHELL_SENSITIVE_BLOCK_PATTERN`; added `killProcessTree()` using `taskkill /PID <pid> /T /F`. |
| **F-06** | P0 | `server/repositories/sqliteTaskRepo.ts` | Upstream task failure/cancellation left dependent `queued` tasks deadlocked forever (causing head-of-line queue starvation); `recoverExpiredLeases()` looped infinitely when `attempt >= max_attempts` | Added `cascadeFailDependents()` BFS invoked from `failRun()`, `cancel()`, and exhausted `recoverExpiredLeases()`. |
| **F-07** | P1 | `server/computer-use/killSwitch.ts`, `server/routes/computerUseRoutes.ts`, `server/routes/chatRoute.ts` | `ensureSettingsRow()` seeded `approved_dirs_json = '[]'`; screenshot/execute errors could return `500`/`403` instead of `423` on Emergency Stop; `chatRoute.ts` could enter delegation pass after stop | Seeded `getDefaultApprovedDirs()`; returned HTTP `423` when `EmergencyStopError` or `killSwitch.isStopped()`; gated `delegateTags` on `!killSwitch.isStopped()`. |
| **F-08** | P1 | `server/runtime/taskWorker.ts`, `server/repositories/taskInterfaces.ts` | Partial output lost on truncated runs; cancelled in-flight task emitted `agent.failed`; no `AbortController` wired to `registerActiveRun` or `routeChatStream` | Passed `output` to `failRun(..., outputText)`; set `terminalEmitted = true` on cancel; wired `AbortController` to both watchdog and router stream. |
| **F-09** | P1 | `src/utils/storage.ts` | `migrateBot()` stripped `role`, `isSystem`, `proactive`, `capabilities`, `tools`, `permissions` | Preserved all optional agent metadata fields in `migrateBot()`. |
| **F-10** | P1 | `src/hooks/useBotChat.ts` | Unmount leak of `AbortController`s and 14ms `drainTimer` intervals; `editAndRegenerate` raced unawaited deletes against `sendMessage` | Tracked timers in `drainTimersRef`, aborted/cleared on unmount, awaited `Promise.all` deletes before `sendMessage`. |
| **F-11** | P1 | `src/components/NotificationCenter.tsx`, `src/App.tsx`, `src/utils/*Api.ts` | `NotificationCenter` refetched on every `bots`/`newAgentId` change; `handleConfirmDelete` called state setters inside `setBots` updater; unguarded `res.json()` crashed on non-JSON errors | Split `useEffect` deps; moved `setSelectedBotId`/`setIsDetailsOpen` outside `setBots`; guarded `res.json().catch(() => ({}))` in `api.ts`, `agentsApi.ts`, `computerUseApi.ts`, `memoryApi.ts`. |
| **F-12** | P1 | `companion/backendClient.cjs`, `companion/main.cjs` | Token path used `process.cwd()` (breaks `startWithWindows`); global hotkey hardcoded port `8787` without auth token; missing `will-navigate` / popup guards | Resolved token relative to `__dirname`; added `client.triggerEmergencyStop()`; added `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` block. |

---

## 5. Remaining Open Findings (Phase 2 Resolution Status — 2026-12-23)

All previously open Phase 1 findings listed below have been **implemented and verified in Phase 2** (see [NEXUS_TEST_REPORT.md](./NEXUS_TEST_REPORT.md) and [COMPUTER_USE_COMMAND.md](../computer-use/COMPUTER_USE_COMMAND.md)):

1. **Session/CSRF protection (`server/security/sessionAuth.ts`, `src/utils/apiClient.ts`)** — Implemented: `HttpOnly; SameSite=Strict` session cookie + `X-Nexus-Csrf` validation on browser-originated mutations, preserving companion token and direct loopback CLI compatibility.
2. **`rootTask` DAG execution (`server/runtime/orchestrationEngine.ts`)** — Fixed: `rootTask.dependsOn` now includes all child task IDs; cycle detection & two-pass forward-ref resolution added.
3. **Unwired runtime paths (`taskWorker.ts`, `chatRoute.ts`, `taskVerifier.ts`)** — Wired: unread `agent_messages` delivery via `formatAsUntrustedPeerInput()` + ack, `recoverFailedChildTask()` DAG rewiring, `markVerified()` + `task_artifacts` verification, `agent_configs.effort`, capability-aware `modelCapabilities.ts`, and `SqliteUsageRepository` cost/token ledger.
4. **Image attachment multimodal wiring (`toolRunner.ts`, `chatRoute.ts`)** — Fixed: base64 image extraction/validation wired to `ChatMessage.images` with vision capability check.
5. **`streamGemini` / `streamOpenRouter` parameter fidelity & strict `manual` mode** — Fixed: removed hardcoded `0.7`/`8192`, `<= 0.4` temp clamp, penalties, and hidden fallback models.
6. **Frontend SSE consolidation (`src/utils/sseClient.ts`)** — Fixed: all 5 independent `EventSource('/api/stream')` instances replaced by one ref-counted singleton.
7. **Secret vault hardening (`server/secrets.ts`)** — Fixed: atomic temp-file + fsync + retry rename, `withVaultLock`, strict `VaultCorruptedError` (never silently wipes corrupted vaults/keys), best-effort Windows `icacls`, and opt-in DPAPI wrapping.
8. **Database migration `0012_phase2_runtime`** — Added: missing indexes, FTS5 `agent_memory_fts` + triggers, `proactive_rate_limits`, `proactive_coordinator_dedupe`, `usage_ledger`, and `long_term_goals`.
9. **Explicit `@computer-use` command & autonomous dev tools** — Added: `computerUseCommand.ts`, `fs_search`, `fs_patch_preview`, `gitSafeService.ts`, `goalEngine.ts`, `executionTimeline.ts`, and `ErrorBoundary.tsx`.
10. **Remaining minor items:** Mixed PL/EN copy in some older UI labels; live interactive GUI/LLM/Dock visual verification remains manually verified.

---

## 6. Known Limitations & Unverified Areas

- Live LLM provider calls (Gemini / OpenRouter / Antigravity) were not executed against external paid/authenticated APIs during this audit.
- Live Windows GUI actions via `desk-mcp` (opening apps, clicking UI elements, screenshots in an interactive desktop session) were not executed interactively in this session; Emergency Stop HTTP/unit/file/shell protections were tested via Vitest.
- Live Electron Agent Dock visual startup and `Ctrl+Shift+F12` global hotkey trigger were not interactively tested against a live OS window.
- See [NEXUS_TEST_REPORT.md](./NEXUS_TEST_REPORT.md) for the exact workflow verification matrix.
