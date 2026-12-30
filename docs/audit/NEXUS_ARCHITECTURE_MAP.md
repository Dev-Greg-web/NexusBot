# NEXUS Architecture Map (Verified)

This document reflects the **actual verified architecture** of `d:\FullStackRoad\NexusBot` as of 2026-12-23. Only verified relationships present in the source code are shown.

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph UI["React 19 Frontend (src/)"]
        App["App.tsx (State Hub)"]
        Chat["useBotChat.ts / BotWorkspace.tsx"]
        Panels["ComputerUsePanel / OrchestrationPanel / AgentMemoryTab / NotificationCenter"]
        Sync["useActivitySync.ts"]
    end

    subgraph Dock["Electron Agent Dock (companion/)"]
        EMain["main.cjs (BrowserWindow + Tray + Hotkey)"]
        EClient["backendClient.cjs (HTTP + SSE)"]
        EPreload["preload.cjs (Sandboxed IPC)"]
    end

    subgraph API["Node.js Backend (server/index.ts :8787)"]
        Guard["isAllowedLocalRequest() (Host/Origin/Sec-Fetch-Site)"]
        Routes["9 Route Modules (server/routes/*)"]
        Auth["companionAuth.ts (x-nexus-token / Origin)"]
    end

    subgraph Runtime["Backend Runtime Services"]
        Router["Smart Router (router.ts + keyRotation.ts)"]
        Worker["taskWorker.ts (Single-concurrency poll)"]
        Watchdog["activityWatchdog.ts"]
        Hub["eventHub.ts (seq log + pub/sub)"]
        Proactive["proactiveEngine.ts + scheduler.ts + proactiveCoordinator.ts"]
        Orch["orchestrationEngine.ts + botDelegation.ts + agentRegistry.ts"]
    end

    subgraph CU["Computer Use (server/computer-use/)"]
        CUService["computerUseService.ts"]
        KS["killSwitch.ts (Persisted Epoch Lock)"]
        DeskMCP["deskMcpManager.ts → desk-mcp (stdio)"]
        LocalFS["localFileService.ts (fs_*)"]
        LocalSh["localShellService.ts (shell_exec)"]
    end

    subgraph Storage["Persistence"]
        SQLite[("SQLite WAL (data/nexus.db, v11)")]
        Vault[("AES-256-GCM Vault (.nexus-secrets.enc.json)")]
    end

    App --> Chat
    App --> Panels
    App --> Sync
    Chat -->|"POST /api/chat (SSE)"| Guard
    Panels -->|"REST + EventSource /api/stream"| Guard
    Sync -->|"EventSource /api/stream"| Guard
    EPreload <--> EMain
    EMain --> EClient
    EClient -->|"x-nexus-token + SSE"| Guard
    Guard --> Routes
    Routes --> Auth
    Routes --> Router
    Routes --> Orch
    Routes --> CUService
    Routes --> Proactive
    Router --> Vault
    Worker --> Router
    Worker --> Watchdog
    Worker --> SQLite
    Hub --> SQLite
    Proactive --> Hub
    Proactive --> SQLite
    CUService --> KS
    CUService --> DeskMCP
    CUService --> LocalFS
    CUService --> LocalSh
    KS --> SQLite
    Routes --> SQLite
```

---

## 2. Frontend Structure (`src/`)

- **Entry:** `src/main.tsx` → `<StrictMode><App /></StrictMode>`
- **State Hub:** `src/App.tsx` (17 `useState` hooks; no router library; deep links via `?agent=&task=`)
- **Hooks:**
  - `src/hooks/useBotChat.ts` — message state, SSE streaming, 14ms token drain timer (with unmount cleanup), thread creation/switching/deletion, edit-and-regenerate.
  - `src/hooks/useActivitySync.ts` — SSE subscription to `/api/stream` for live agent status.
  - `src/hooks/useModelCatalog.ts` — fetches `/api/models`, `/api/providers/status`, `/api/router/settings`.
- **Feature Panels:** `BotWorkspace.tsx`, `Sidebar.tsx`, `BotModal.tsx`, `BotDetailsPanel.tsx`, `ModelSelector.tsx`, `EffortSelector.tsx`, `NotificationCenter.tsx`, `computer-use/ComputerUsePanel.tsx`, `orchestrator/OrchestrationPanel.tsx`, `canvas/CanvasPanel.tsx`, `settings/SettingsModal.tsx` (`AgentMemoryTab`, `DockSettingsTab`, `SmartRouterTab`, `ProviderCard`, `ProviderKeyList`).
- **API Clients:** `src/utils/api.ts`, `agentsApi.ts`, `computerUseApi.ts`, `memoryApi.ts`, `proactiveApi.ts`.

---

## 3. Backend Route Modules (`server/routes/`)

| Module | Prefix / Endpoints | Auth Check |
|---|---|---|
| `server/index.ts` | `/api/health`, `/api/providers/*`, `/api/models`, `/api/router/*`, `/api/chat` | `isAllowedLocalRequest()` |
| `keyRoutes.ts` | `/api/providers/:provider/keys` | `isAllowedLocalRequest()` |
| `chatRoute.ts` | `POST /api/chat` (streaming SSE) | `isAllowedLocalRequest()` |
| `orchestrationRoutes.ts` | `/api/orchestration/*`, `/api/agents/registry`, `/api/agents/messages`, `/api/agents/delegate` | `isAllowedLocalRequest()` |
| `memoryRoutes.ts` | `/api/memory/*` | `isAllowedLocalRequest()` |
| `durableRoutes.ts` | `/api/agents/*`, `/api/import/*`, `/api/messages/*` | `isAllowedLocalRequest()` |
| `taskRoutes.ts` | `/api/tasks/*`, `GET /api/stream` (SSE) | `isAllowedLocalRequest()` |
| `proactiveRoutes.ts` | `/api/events/*`, `/api/triggers/*`, `/api/schedules/*`, `/api/notifications/*` | `isAllowedLocalRequest()` |
| `computerUseRoutes.ts` | `/api/computer-use/*` | `isAllowedLocalRequest()` + `killSwitch` |
| `companionRoutes.ts` | `/api/dock/settings*`, `/api/activity/*`, `/api/companion/settings` | `isAllowedLocalRequest()` + `isAuthorizedCompanionRequest()` |

---

## 4. SQLite Schema (11 Migrations)

Migrations live in `server/db/migrations.ts`, `migrationSql.ts` (`0001`–`0007`), and `migrationSqlV2.ts` (`0008`–`0011`):

- **Agents & Config:** `agents`, `agent_configs` (`effort`, `aiConfig`, `params`), `agent_memory_entries`, `agent_memory_revisions`, `agent_private_memory`, `agent_messages`.
- **Chat:** `chat_messages` (indexed by `agent_id`, `chat_key`).
- **Router & Settings:** `router_settings`, `provider_cooldowns`, `fallback_history`, `companion_settings`.
- **Tasks & Orchestration:** `tasks` (`depends_on_json`, `plan_id`, `parent_task_id`, `selection_reason`, `verified`), `task_runs`, `task_artifacts` *(unused)*.
- **Events & Proactive:** `activity_events` (monotonic `seq`), `events` (`dedupe_key`, `correlation_id`), `triggers`, `schedules`, `notifications`.
- **Computer Use:** `computer_use_settings` (singleton `id = 1`, includes `emergency_stopped`, `emergency_reason`, `emergency_stopped_at`), `computer_use_logs`.

---

## 5. Key Execution Flows

### 5.1 Chat, Computer Use & Delegation Flow

```mermaid
sequenceDiagram
    participant U as Frontend (useBotChat)
    participant C as chatRoute.ts
    participant M as Memory + Registry
    participant R as Smart Router
    participant L as computerUseLoop.ts
    participant KS as killSwitch.ts
    participant D as botDelegation.ts

    U->>C: POST /api/chat (SSE)
    C->>M: Build shared + private memory & registry prompt
    C->>R: routeChatStream(routeConfig, messages, signal)
    R-->>U: SSE meta / delta / fallback
    alt Contains <computer_tool> tags
        C->>L: runComputerUseLoop()
        L->>KS: Check isStopped() + combineSignal()
        L->>U: SSE tool_step
    end
    alt Contains <delegate> tags and !killSwitch.isStopped()
        C->>D: Sequential delegateToBot() (max 3 tags, max depth 3)
        D-->>U: SSE delegation
        C->>R: Synthesis routeChatStream()
    end
    C-->>U: SSE done (persists chat_messages)
```

### 5.2 Emergency Stop Enforcement Flow

```mermaid
flowchart LR
    Trigger["UI / Ctrl+Shift+F12 / API /api/computer-use/emergency-stop"] --> KS["killSwitch.activate(reason)"]
    KS --> Epoch["Increment epoch + abort AbortController"]
    KS --> Queue["Reject all queued FIFO actions (EmergencyStopError)"]
    KS --> Persist["UPDATE computer_use_settings SET emergency_stopped = 1"]
    KS --> Hooks["Invoke killHooks (stop/abort desk-mcp & active loops)"]
    KS --> Shell["taskkill /PID <pid> /T /F (localShellService)"]
    Persist -.->|"Survives restart"| Boot["initDatabase() → killSwitch.syncFromDb()"]
    Epoch --> Gate1["computerUseRoutes (HTTP 423)"]
    Epoch --> Gate2["computerUseService.executeTool()"]
    Epoch --> Gate3["deskMcpManager.callTool()"]
    Epoch --> Gate4["localFileService / localShellService"]
    Epoch --> Gate5["chatRoute delegation gate"]
```

### 5.3 Background Task & Proactive Event Flow

```mermaid
flowchart TD
    Cron["scheduler.ts (15s tick)"] --> Ingest["proactiveEngine.ingestAndEvaluateEvent()"]
    API["POST /api/events/ingest"] --> Ingest
    Ingest --> Dedupe{"dedupe_key / depth <= 4 / correlation <= 12 / rate limit"}
    Dedupe -->|"Accepted"| Enq["SqliteTaskRepository.enqueue()"]
    Enq --> Worker["taskWorker.ts (1500ms poll, single inFlight)"]
    Worker --> Lease["leaseNext() (checks depsSatisfied)"]
    Lease --> Stream["routeChatStream() with AbortController"]
    Stream -->|"Success"| Done["completeRun() → eventHub.emitTaskEvent()"]
    Stream -->|"Truncated"| Partial["failRun(outputText) → cascadeFailDependents()"]
    Stream -->|"Error/Cancel"| Fail["failRun/cancel → cascadeFailDependents()"]
    Done --> SSE["/api/stream SSE → Frontend & Electron Dock"]
    Fail --> SSE
```

### 5.4 Smart Router Candidate Resolution (`server/router.ts`)

1. Checks `mode`:
   - `manual`: uses `primary`, then appends `fallbacks` (and currently also injects `openrouter/free` + `gemini-2.5-flash-lite` fallbacks).
   - `auto_fallback`: uses `primary` + configured `fallbacks`, skipping models on active cooldown.
   - `free_pool`: strictly filters OpenRouter models with `$0/$0` live pricing.
2. Wraps provider execution in `runWithKeyRotation()` (rotates keys on 429/401/403/5xx pre-token).
3. Uses `createStreamTimeoutController()` (60s TTFT, 120s total) and auto-continues up to `MAX_CONTINUATIONS = 3` on `length`/`interrupted`.
