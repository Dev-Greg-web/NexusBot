# NEXUS Technical Debt Inventory

All items below are confirmed directly in `d:\FullStackRoad\NexusBot` as of 2026-12-23. Items already resolved in this audit are noted in the final section.

---

## 1. Open Technical Debt (Prioritized)

| ID | Area | Severity | Effort | Risk if Unresolved | Evidence | Recommended Fix |
|---|---|---|---|---|---|---|
| **TD-01** | Security / Vault | **High** | Medium | Concurrent key updates can corrupt `.nexus-secrets.enc.json`; silent `{}` fallback wipes all keys; plaintext `.nexus-master.key` co-located in repo root | `server/secrets.ts:6-7, 45-53, 89, 122-126` | Atomic temp-file-rename writes, in-process mutex, throw on parse error instead of returning `{}`, optional OS ACL/DPAPI wrapper |
| **TD-02** | Frontend / Perf | **High** | Small–Med | Up to 5 simultaneous `EventSource('/api/stream')` connections exhaust browser HTTP/1.1 pool (6 per origin) and stall `fetch()`/`/api/chat` | `src/App.tsx:125`, `useActivitySync.ts:44`, `ComputerUsePanel.tsx:77`, `OrchestrationPanel.tsx:86`, `AgentMemoryTab.tsx:39` | Create single ref-counted SSE manager hook/singleton |
| **TD-03** | Multi-Agent / DAG | **High** | Medium | `createOrchestrationPlan()` enqueues `rootTask` with `priority: 10` and `dependsOn: []`, executing synthesis *before* child tasks; no cycle detection | `server/runtime/orchestrationEngine.ts:70-105` | Make `rootTask` depend on all child IDs; add topological cycle check & two-pass key resolution |
| **TD-04** | Multi-Agent / Dead Code | **High** | Medium | `agent_messages` are written but never read by any runtime; `markVerified()` and `recoverFailedChildTask()` are unused | `server/repositories/sqliteAgentMessageRepo.ts:56`, `sqliteTaskRepo.ts:103`, `orchestrationEngine.ts:170` | Wire peer inbox into prompt builder, verification step, and auto-recovery |
| **TD-05** | Router / Providers | **High** | Small–Med | `effort` never sent; `streamGemini` hardcodes temp/maxTokens; `streamOpenRouter` clamps temp `<= 0.4` & adds penalties; `manual` mode adds hidden fallbacks | `server/providers/streamers.ts:68-71, 178-181`, `server/router.ts:104-122` | Thread `effort` & user params cleanly; honor strict `manual` mode |
| **TD-06** | Router / Vision | **Medium** | Small | User-uploaded images are sent only as text descriptions, never as `ChatMessage.images`; `computerUseLoop` checks vision by regex on model name | `server/routes/chatRoute.ts:239-244`, `server/computer-use/computerUseLoop.ts:25-34` | Pass real image payloads for multimodal models; use catalog capability metadata |
| **TD-07** | Computer Use / Security | **High** | Medium | `process.cwd()` is in `getDefaultApprovedDirs()`, allowing writes to NEXUS source under `tsx watch`; `allowAllUserDirs` skips non-`c:\` drive checks | `server/computer-use/localFileService.ts:24, 116-118` | Exclude NEXUS repo root from default writable dirs; guard UNC/other drives |
| **TD-08** | Backend / Task Queue | **Medium** | Small–Med | Single `inFlight` boolean prevents parallel execution; no lease heartbeat renewal (60s lease vs 120s stream timeout); `LIMIT 25` head-of-line risk | `server/runtime/taskWorker.ts:18, 21`, `sqliteTaskRepo.ts:130-139` | Add lease heartbeat timer and configurable worker concurrency |
| **TD-09** | Backend / Memory | **Medium** | Small | `POST/PATCH /api/memory/entries` drops provenance/metadata fields; `getRevisions()` has no HTTP route; `readMemory`/`writeMemory` permissions unenforced | `server/routes/memoryRoutes.ts:71-108`, `server/repositories/sqliteMemoryRepo.ts:156` | Pass full metadata fields, expose revisions route, enforce agent memory perms |
| **TD-10** | Backend / Proactive | **Medium** | Small | `renderPromptTemplate()` interpolates untrusted `event.payload` without framing; trigger rate limits are in-memory; `schedule.timezone` ignored | `server/runtime/proactiveEngine.ts:13-37`, `server/runtime/scheduler.ts:32, 39` | Frame untrusted payload; persist rate limits in SQLite; pass `timezone` to `getNextRunAt()` |
| **TD-11** | Backend / DB Schema | **Medium** | Small | Missing FKs on `agent_memory_revisions`, `agent_private_memory`, `agent_messages`, `task_runs`, `notifications`; missing indexes on `tasks(plan_id)`, `tasks(parent_task_id)`, `agent_messages(correlation_id)`; unused `task_artifacts` table | `server/db/migrationSql.ts`, `migrationSqlV2.ts` | Add migration `0012` for missing indexes/FKs; remove or wire `task_artifacts` |
| **TD-12** | Backend / Perf | **Medium** | Small | `activityRepo.recordEvent()` runs `DELETE ... NOT IN (...)` prune on every event; `getSnapshot()` performs N+1 queries per agent | `server/repositories/activityRepo.ts:157-159, 178-264` | Prune periodically (e.g., every 50 events); batch snapshot queries |
| **TD-13** | Backend / Routing | **Low–Med** | Medium | Manual regex routing with duplicated `ReadJsonBody`/`SendJson` types, unguarded `decodeURIComponent`, duplicated `SECRET_PATTERN` across 3 repos | `server/routes/*.ts`, `sqliteMemoryRepo.ts:6`, `sqliteAgentMemoryRepo.ts:24`, `sqliteAgentMessageRepo.ts:40` | Add shared `safeDecode()`, shared `security/secretPatterns.ts`, and request validation helper |
| **TD-14** | Frontend / Perf | **Medium** | Small | 14ms `drainTimer` updates cause ~71fps full-thread rerenders; `CanvasPanel` iframe reloads on every tick during HTML stream | `src/hooks/useBotChat.ts:121-127`, `src/components/BotWorkspace.tsx:74-79, 205-216` | Memoize `ChatMessageItem`, stabilize callbacks, batch drain updates to ~50-60ms |
| **TD-15** | Frontend / UX | **Low–Med** | Small | No React Error Boundary; `BotModal` maps `system_orchestrator` to `specialist`; `BotDetailsPanel` shows Delete for system bots; `DockSettingsTab` shares one debounce timer; mixed PL/EN copy | `src/components/BotModal.tsx:59`, `BotDetailsPanel.tsx:272`, `DockSettingsTab.tsx:36` | Add ErrorBoundary, fix system bot role/delete guards, per-key debounce |
| **TD-16** | Electron Dock | **Low–Med** | Small | Unthrottled `refreshSnapshot()` on every SSE event; `DEFAULT_SETTINGS` duplicated across `main.cjs` and `activityRepo.ts`; hotkey ignores `computer_use_settings.emergencyHotkey`; no visual stop indicator | `companion/main.cjs:12-18, 129-134, 229` | Debounce/sequence-guard snapshot fetches; sync hotkey and active stop state to Dock UI |
| **TD-17** | Documentation | **Low** | Small | `ARCHITECTURE.md` claims all files `<= 300` lines and omits migrations `0009`–`0011` and `server/computer-use/*`; `NEXUS_ARCHITECTURE_1.0.md` is pre-Phase-1 | `ARCHITECTURE.md`, `docs/architecture/NEXUS_ARCHITECTURE_1.0.md` | Refresh `ARCHITECTURE.md` and mark `1.0` doc as superseded |
| **TD-18** | Testing | **Medium** | Medium | Zero frontend unit/component tests; no automated HTTP test with mocked streaming provider covering full delegation + synthesis | `src/` (no `__tests__`) | Add Vitest + React Testing Library tests for `useBotChat`, `storage`, `NotificationCenter`, and `ComputerUsePanel` |

---

## 2. Debt Resolved During Phase 1 & Phase 2

- **TD-01 (Vault):** Atomic temp-file + fsync + retry rename, `withVaultLock`, `VaultCorruptedError`, Windows `icacls`, opt-in DPAPI (`server/secrets.ts`).
- **TD-02 (SSE):** Consolidated 5 independent `EventSource` connections into shared ref-counted `src/utils/sseClient.ts`.
- **TD-03 & TD-04 (DAG & Dead Code):** Root task depends on all children, forward-ref resolution, cycle detection, bounded concurrency, `taskVerifier.ts`, `recoverFailedChildTask()` DAG rewiring, unread `agent_messages` delivery & ack.
- **TD-05 & TD-06 (Router & Vision):** `effort`/`temperature`/`maxTokens` honored, strict `manual` mode, multimodal image extraction & `modelCapabilities.ts` cache.
- **TD-07 (Filesystem Boundaries):** Removed `process.cwd()` from default approved dirs, confined `allowAllUserDirs` to `os.homedir()`, blocked UNC/device/non-C: system paths, sanitized `desk-mcp` env, recursive `computer_batch` permission checks.
- **TD-08 (Task Worker):** Lease heartbeats (20s/60s), periodic expired-lease recovery, active cancellation abort, partial output preservation, `task_artifacts` persistence.
- **TD-09 & TD-10 (Memory & Proactive):** `memoryPermissions.ts`, revision API, FTS5 BM25 retrieval + staleness/contradiction signals, SQLite-persisted rate limits/dedupe, untrusted event payload framing, timezone-aware cron.
- **TD-11 (Schema):** Added migration `0012_phase2_runtime` (missing indexes, FTS5, `proactive_rate_limits`, `proactive_coordinator_dedupe`, `usage_ledger`, `long_term_goals`).
- **TD-14 & TD-15 (Frontend):** Added `ErrorBoundary.tsx`, memoized `ChatMessageItem`, 50ms streaming batching, hid Delete for system bots.

- `server/index.ts` — Localhost `Host`, `Origin`, and `Sec-Fetch-Site` enforcement; unified async `gracefulShutdown()`.
- `server/security/companionAuth.ts` & `server/routes/companionRoutes.ts` — Fixed Origin fallthrough and protected `/api/dock/settings`.
- `server/db/connection.ts` — Removed premature `process.exit(0)` and added `PRAGMA wal_checkpoint(TRUNCATE)` on close.
- `server/computer-use/killSwitch.ts`, `localFileService.ts`, `localShellService.ts` — Preserved default approved dirs, blocked `nexus.db`/`.env`/NTFS ADS/`-EncodedCommand`/secret filenames, stripped API key env vars, added Windows process tree kill (`taskkill /T /F`).
- `server/repositories/sqliteTaskRepo.ts` & `server/runtime/taskWorker.ts` — DAG failure/cancel cascading, partial output preservation, exhausted lease recovery, `AbortController` propagation, fixed cancelled `agent.failed` emission.
- `src/utils/storage.ts`, `src/hooks/useBotChat.ts`, `src/components/NotificationCenter.tsx`, `src/App.tsx`, `src/utils/*Api.ts` — Preserved bot fields on migration, cleaned up unmount timers/controllers, awaited edit deletes, fixed refetch loop, pure delete updater, guarded `res.json()`.
- `companion/backendClient.cjs` & `companion/main.cjs` — CWD-independent token resolution, `triggerEmergencyStop()` via authenticated client, `will-navigate` and popup hardening.
