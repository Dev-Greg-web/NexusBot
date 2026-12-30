# NEXUS Development Roadmap

This roadmap is derived directly from verified audit findings in [NEXUS_COMPLETE_AUDIT.md](../audit/NEXUS_COMPLETE_AUDIT.md) and [NEXUS_TECHNICAL_DEBT.md](./NEXUS_TECHNICAL_DEBT.md). It prioritizes stability, security, and closing unwired gaps in existing subsystems before adding new capabilities.

No calendar dates are invented; milestones are sequenced by technical dependencies and acceptance criteria.

---

## 1. Strategic Development Areas (A–H)

| Area | Problem Solved | Already Exists | Missing / Needed | Complexity |
|---|---|---|---|---|
| **A. ORCHESTRATOR 2.0** | Plans run `rootTask` prematurely, run sequentially, and never verify/recover children | `orchestrationEngine.ts`, `agentRegistry.ts`, `botDelegation.ts`, `markVerified()`, `recoverFailedChildTask()` | Fix `rootTask` dependency (`dependsOn: allChildren`), parallel DAG execution, cycle detection, dependency output passing, real verification step, automatic recovery wiring | High |
| **B. Persistent Memory** | Shared memory relies on basic substring matching, ignores permissions, lacks revision API & contradiction handling | `sqliteMemoryRepo.ts`, `sqliteAgentMemoryRepo.ts`, `agent_memory_revisions`, `upgradeMemory.ts` | Expose `getRevisions()` API, preserve metadata in `POST/PATCH /api/memory/entries`, enforce `readMemory`/`writeMemory`, add FTS5/BM25 retrieval + staleness/TTL + contradiction flagging | Medium |
| **C. Proactive Engine** | Coordinator alerts write to unread `agent_messages`; rate limits reset on restart | `proactiveEngine.ts`, `scheduler.ts`, `cron.ts`, `proactiveCoordinator.ts` | Wire `agent_messages` delivery into runtime, trigger real recovery/follow-up tasks from coordinator, persist rate limits in SQLite, apply `schedule.timezone` | Medium |
| **D. Autonomous Development** | No dedicated repo-analysis/patch/test/verify workflow loop | `localFileService`, `localShellService`, `taskWorker` | Safe workspace scoping (separate from NEXUS's own repo root), structured diff/patch tool, test runner tool with timeout & log capture, git workflow guards | High |
| **E. Skills System** | `/summarize` and `/review` are prompt suffixes; `@web_search` and `@code_runner` are stubs | `server/skills/upgradeMemory.ts`, `server/tools/toolRunner.ts`, `src/constants/skills.ts` | Unified skill manifest/registry served from backend, versioned skills with validation, real sandboxed execution or honest UI capability badges | Medium |
| **F. Observability** | Token/cost usage emitted on SSE `done` is discarded; no unified trace timeline | `activity_events`, `computer_use_logs`, `task_runs`, `fallback_history` | Persist `usage_ledger` (tokens + computed USD cost), execution timeline linking plan → task → run → tool → delegation → message | Medium |
| **G. Computer Use Expansion** | Hardcoded model-name vision check; unverified `desktop` actions in autonomous mode | `desk-mcp` integration, `computerUseLoop.ts`, `killSwitch.ts`, `localFileService`, `localShellService` | Capability-driven vision check from catalog, structured post-action verification recipes, non-regex shell allowlist/sandbox options, Dock visual Emergency Stop banner | Medium–High |
| **H. Product Quality** | 5 concurrent SSE connections, 71fps streaming rerenders, no Error Boundary, mixed PL/EN copy | Complete React 19 UI, Tailwind 4, clean Markdown & Canvas sandboxing | Shared SSE client, memoized `ChatMessageItem`, Error Boundary, unified UI language, frontend unit/component tests | Medium |

---

## 2. Prioritized Milestones (M0–M6)

### M0 — Critical Stability & Security (Completed in Phase 2)
- **Status:** Complete & verified (`server/security/sessionAuth.ts`, `src/utils/apiClient.ts`, `server/secrets.ts`, `localFileService.ts`, `localShellService.ts`, `deskMcpClient.ts`, `computerUsePermissions.ts`).

### M1 — Core Architecture Reliability
- **Objectives:** Fix provider/router fidelity, frontend SSE exhaustion, and SQLite schema integrity.
- **Dependencies:** M0.
- **Affected Subsystems:** `server/router.ts`, `server/providers/streamers.ts`, `server/routes/chatRoute.ts`, `server/db/migrationSqlV2.ts`, `src/hooks/useBotChat.ts`, `src/utils/*`.
- **Implementation Steps:**
  1. Consolidate all 5 `EventSource('/api/stream')` connections into a single shared frontend SSE client with ref-counted subscribers.
  2. Wire `agent_configs.effort` through `RouteRequest` into Gemini/OpenRouter/Antigravity streamers.
  3. Fix `streamGemini` to honor `params.temperature` / `params.maxTokens`; stop `streamOpenRouter` from clamping `temperature <= 0.4` and injecting hardcoded penalties.
  4. Wire user-uploaded image attachments into `ChatMessage.images` in `chatRoute.ts`.
  5. Add strict `manual` mode behavior (do not silently append unrelated fallback models).
  6. Add migration `0012_schema_integrity`: missing indexes (`tasks(plan_id)`, `tasks(parent_task_id)`, `agent_messages(correlation_id)`, `computer_use_logs(agent_id, task_id)`) and missing FKs where safe.
  7. Add `taskWorker.ts` lease heartbeat renewal during active streams (every 20s for 60s leases).
- **Acceptance Criteria:** Single `/api/stream` connection in browser DevTools regardless of open panels; `effort` and `temperature` reach provider payloads; image attachments arrive as multimodal parts; zero orphaned revisions on memory delete.

### M2 — ORCHESTRATOR 2.0 & Multi-Agent Intelligence
- **Objectives:** Make ORCHESTRATOR truly parallel, dependency-aware, self-verifying, and recoverable.
- **Dependencies:** M1.
- **Affected Subsystems:** `server/runtime/orchestrationEngine.ts`, `botDelegation.ts`, `taskWorker.ts`, `sqliteTaskRepo.ts`, `sqliteAgentMessageRepo.ts`.
- **Implementation Steps:**
  1. Fix `createOrchestrationPlan()` so `rootTask` depends on all child task IDs (synthesis runs *after* children complete).
  2. Add cycle detection on `dependsOnKeys` and allow forward references via two-pass resolution.
  3. Inject completed dependency task outputs into downstream task prompts.
  4. Support bounded per-agent / global concurrency in `taskWorker.ts` (e.g., `MAX_CONCURRENT_TASKS = 3`) and `Promise.all` for independent `<delegate>` tags in `chatRoute.ts`.
  5. Wire `SqliteTaskRepository.markVerified()` into a real verification step before reporting plan completion.
  6. Wire `recoverFailedChildTask()` into `taskWorker.ts` failure handling.
  7. Consume unread `agent_messages` via `formatAsUntrustedPeerInput()` in both `chatRoute.ts` and `taskWorker.ts`.
- **Acceptance Criteria:** 3-step DAG executes independent branches concurrently, passes outputs to the synthesis node, verifies results, and recovers from a simulated child failure without deadlocking.

### M3 — Memory & Proactive Execution
- **Objectives:** Elevate memory from keyword notes to structured, permissioned, versioned knowledge and make proactive execution end-to-end.
- **Dependencies:** M1, M2.
- **Affected Subsystems:** `server/repositories/sqliteMemoryRepo.ts`, `sqliteAgentMemoryRepo.ts`, `server/routes/memoryRoutes.ts`, `server/skills/upgradeMemory.ts`, `server/runtime/proactiveEngine.ts`, `proactiveCoordinator.ts`, `scheduler.ts`.
- **Implementation Steps:**
  1. Forward `category`, `scope`, `sourceAgentId`, `relatedTaskId`, `importance`, `changedBy` in `POST`/`PATCH /api/memory/entries`.
  2. Expose `GET /api/memory/entries/:id/revisions` and UI diff view.
  3. Enforce `agent.permissions.readMemory` / `writeMemory` in routes, `chatRoute.ts`, `taskWorker.ts`, and `botDelegation.ts`.
  4. Add SQLite FTS5 virtual table + recency/importance ranking for shared memory retrieval.
  5. Add per-entry error handling and `sourceAgentId` tracking in `upgradeMemory.ts`.
  6. Persist trigger rate limits and coordinator dedupe state in SQLite; apply `schedule.timezone` in `scheduler.ts`.
  7. Wrap interpolated `event.payload` in `proactiveEngine.renderPromptTemplate()` with untrusted-data framing.
- **Acceptance Criteria:** Agent without `writeMemory` is blocked from writing; FTS5 returns ranked cross-agent memories; restart preserves trigger cooldowns; timezone-aware cron schedules fire at expected local times.

### M4 — Autonomous Development Workflows
- **Objectives:** Enable agents to safely analyze, edit, test, and verify code in target repositories.
- **Dependencies:** M2, M3.
- **Implementation Steps:**
  1. Remove `process.cwd()` (NEXUS self-repo) from default writable dirs unless explicitly opted in; default to user workspace folders.
  2. Add structured patch/diff preview & test-runner tools wired into both `chatRoute.ts` and `taskWorker.ts`.
  3. Add git status/branch safety checks (never auto-push or force-reset).
- **Acceptance Criteria:** Agent can inspect a separate test repo, propose and apply a scoped edit, run tests, and report verified output.

### M5 — Skills & Extensibility
- **Objectives:** Replace hardcoded/stub frontend lists with a real backend-served skills & tool registry.
- **Dependencies:** M1.
- **Implementation Steps:**
  1. Serve available tools & skills from `GET /api/capabilities` so `ChatComposer.tsx` reflects real backend status (and badges `@web_search` / `@code_runner` accurately until real backends exist).
  2. Align `/summarize` and `/review` token parsing (`ChatComposer` vs `chatRoute.ts`).
  3. Define declarative skill manifest format (id, version, description, required permissions, prompt/handler).
- **Acceptance Criteria:** Frontend never advertises an unimplemented tool as active; new skills register without editing frontend constants.

### M6 — Observability & Product Polish
- **Objectives:** Track real usage/cost, optimize frontend performance, add Error Boundaries and component tests.
- **Dependencies:** M1–M2.
- **Implementation Steps:**
  1. Add `usage_ledger` table persisting `provider`, `model`, `agent_id`, `task_id`, `prompt_tokens`, `completion_tokens`, `estimated_cost_usd`.
  2. Memoize `ChatMessageItem` and throttle `drainTimer` / `canvasCode` updates (e.g., 60ms batching) during streaming.
  3. Add React `ErrorBoundary` around `BotWorkspace`, `CanvasPanel`, and `SettingsModal`.
  4. Fix `BotModal.tsx` role display for `system_orchestrator`, hide **Delete Bot** for system bots in `BotDetailsPanel.tsx`, and surface `isLoadingHistory` + offline status in `Sidebar.tsx`.
  5. Add Dock Emergency Stop visual banner and configurable hotkey sync from `computer_use_settings`.
  6. Standardize UI copy to a single language (English or Polish) with optional i18n.
  7. Add Vitest + Testing Library component tests for critical frontend hooks/flows.
- **Acceptance Criteria:** Cost ledger visible in Settings/Observability; smooth streaming without 71fps full-thread rerenders; zero uncaught render crashes; Dock displays active Emergency Stop state.

---

## 3. Cross-Cutting Risks

- **Windows Security Model:** `localShellService` runs non-elevated PowerShell; regex denylists are defense-in-depth, not a sandbox. True isolation requires a dedicated workspace or container/sandbox mode.
- **HTTP/1.1 Connection Limits:** Until M1 consolidates `EventSource('/api/stream')`, opening multiple monitoring panels simultaneously risks exhausting browser per-origin connections (6).
- **Self-Modification Risk:** Running `tsx watch server/index.ts` while `process.cwd()` is in `approvedDirs` means any write to `server/*.ts` triggers live code reload. Removing `process.cwd()` from defaults is strongly recommended in M4.
