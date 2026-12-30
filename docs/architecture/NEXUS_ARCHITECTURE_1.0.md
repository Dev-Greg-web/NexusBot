# NEXUS — ARCHITECTURE 1.0
## Full System Audit & Target Architecture Specification

> **Status:** Architecture Blueprint (Discovery Mission — zero existing files modified)
> **Scope:** Full audit of `d:\FullStackRoad\NexusBot` + modular target architecture for NEXUS Personal AI Agent Operating System.
> **Guiding Principle:** Evolve the working NEXUS frontend + local proxy (`127.0.0.1:8787`) as a **modular monolith first**, adding durable persistence, background execution, proactive intelligence, memory, and multi-agent coordination incrementally without breaking the existing UI or bots.

---

## 1. Executive Summary

NEXUS already has a strong, clean foundation:
- **Frontend:** React 19 + TypeScript 5.9 + Vite 7 + Tailwind CSS v4 (`src/`), with a complete dark/light workspace, 17 procedural 3D clay/fuzzy mascots, independent per-bot AI configuration, central Model Catalog, grouped composer `ModelSelector` with `EffortSelector`, and Settings UI.
- **Backend Proxy:** Local `node:http` TypeScript server (`server/index.ts`, port `8787`) running under `tsx watch`, providing an `AES-256-GCM` encrypted secret vault, live REST clients for **Google Gemini** and **OpenRouter**, official local **Google Antigravity CLI (`agy`)** integration, and a streaming **NEXUS Smart Router** with `manual` / `auto_fallback` / `free_pool` (hard zero-cost lock), cooldowns, and safe retry classification.

**However, NEXUS today is still a browser-bound, single-session chat workbench — not yet an always-on Agent OS.**
- Bots and chat configs live only in browser `localStorage` (`nexus_bots_v1`).
- Chat message history is **in-memory React state** (`useBotChat.ts`) and lost on page reload.
- Fallback history and cooldowns are **in-memory arrays/maps** (`server/routerState.ts`) and lost on backend restart.
- There is **no database**, **no persistent task queue**, **no background worker**, **no scheduler**, **no memory system**, **no event bus**, **no tool/MCP execution runtime**, **no multi-agent messaging**, and **no automated test suite**.

**Recommended Architectural Path:** Keep the current React + Vite frontend and Node.js TypeScript backend intact, refactor the backend incrementally into a **modular monolith** backed by **SQLite (WAL mode) for local Windows-first durability** (with a clean repository interface allowing future swap to PostgreSQL), and introduce an in-process **Durable Task Queue + Scheduler + Worker Loop** inside the backend runtime.

---

## 2. Existing System Audit

### 2.1 Classification Matrix

| Capability | Status | Evidence (Files, Functions, Dependencies) | Notes |
| --- | --- | --- | --- |
| **Frontend Workspace & Bot Roster UI** | **IMPLEMENTED** | `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/BotWorkspace.tsx`, `src/components/BotDetailsPanel.tsx`, `src/components/BotModal.tsx`, `src/components/BotAvatar.tsx`, `src/constants/bots.ts` | Full CRUD, pinning, search, status (`Ready`/`Draft`/`Paused`), dark/light theme, 17 mascots. |
| **Composer Model Selector & Effort Grouping** | **IMPLEMENTED** | `src/components/ModelSelector.tsx`, `src/components/ModelSelectorRow.tsx`, `src/components/EffortSelector.tsx`, `src/utils/modelGrouping.ts`, `src/services/models.ts` | 3 categories (`Google Gemini`, `OpenRouter`, `AntiGravity`), search, category tabs, effort grouping (`-minimal/-low/-medium/-high/-xhigh`), live catalog + fallback. |
| **AI Provider Vault (AES-256-GCM)** | **IMPLEMENTED** | `server/secrets.ts` (`getSecret`, `setSecret`, `deleteSecret`, `getSecretMeta`), `.nexus-master.key`, `.nexus-secrets.enc.json` | Encrypted at rest, env fallback (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`). Never returned to frontend. |
| **Google Gemini REST Client & Streaming** | **IMPLEMENTED** | `server/providers/gemini.ts` (`testGeminiConnection`, `fetchGeminiModels`), `server/providers/streamers.ts` (`streamGemini`) | Uses `x-goog-api-key` header and SSE `streamGenerateContent?alt=sse`. |
| **OpenRouter REST Client & Free Verification** | **IMPLEMENTED** | `server/providers/openrouter.ts` (`testOpenRouterConnection`, `fetchOpenRouterModels`), `server/providers/streamers.ts` (`streamOpenRouter`) | Strict zero-cost check (`pricingInput === 0 && pricingOutput === 0`). |
| **Official Google Antigravity CLI (`agy`)** | **IMPLEMENTED** | `server/providers/antigravity.ts` (`getAntigravityStatus`, `fetchAntigravityModels`, `testAntigravityConnection`), `server/providers/streamers.ts` (`streamAntigravity`) | Uses official local `agy` binary via `execFile`/`spawn`. No token extraction or impersonation. |
| **NEXUS Smart Router (SSE)** | **IMPLEMENTED** | `server/router.ts` (`routeChatStream`, `resolveCandidates`, `runSingleCandidate`), `server/index.ts` (`/api/chat`) | `manual`, `auto_fallback`, `free_pool` hard cost lock, safe retry (never mid-stream or on `401`/`400`/`402`). |
| **Router State, Cooldowns & Fallback History** | **PARTIALLY IMPLEMENTED** | `server/routerState.ts` (`getRouterSettings`, `updateRouterSettings`, `cooldowns`, `history`), `src/components/settings/SmartRouterTab.tsx` | Settings persist to `.nexus-router-settings.json`, **but** `cooldowns` and `history` are in-memory only and reset on server restart. |
| **Bot Configuration Persistence** | **PARTIALLY IMPLEMENTED** | `src/utils/storage.ts` (`nexus_bots_v1`, `nexus_selected_bot_v1`, `nexus_selected_model_v1`, `nexus_selected_effort_v1`, `nexus_theme_v1`) | Persists only in browser `localStorage`. Backend has no copy of bots or configs. |
| **Chat Message Persistence** | **MISSING** | `src/hooks/useBotChat.ts` (`messagesByBot` React `useState`) | Lost on browser refresh or tab close. |
| **Database Layer** | **MISSING** | `package.json` has zero DB deps (`react`, `react-dom`, `lucide-react` only) | Only flat JSON files on backend and `localStorage` on frontend. |
| **Authentication / Multi-user Identity** | **MISSING** | `server/index.ts` binds to `127.0.0.1:8787` with no auth middleware | Acceptable for single-user loopback dev, unsafe for network exposure. |
| **Usage & Token/Cost Tracking** | **MISSING** | `server/providers/streamers.ts` does not parse `usageMetadata` or OpenRouter `usage` chunks | No cost accounting or budget enforcement. |
| **Background Execution / Task Queue** | **MISSING** | No queue, worker, or job runner in `server/` | Everything executes synchronously inside the HTTP SSE request lifecycle. |
| **Proactive Engine / Scheduler / Triggers** | **MISSING** | None | No cron, polling monitors, or event ingestion. |
| **Multi-Agent Communication / Delegation** | **MISSING** | None | Each bot is completely isolated in `useBotChat.ts`. |
| **Memory & Knowledge Documents (RAG)** | **MISSING** | None | Only raw `bot.instructions` is injected as a `system` message. |
| **Workflow Engine / Skills / Plugins / MCP** | **MISSING** | None | No tool calling loop or MCP client in `server/`. |
| **Permission Center / Approvals / Audit Log** | **MISSING** | None | Only `history` for router fallbacks exists. |
| **Notification Center** | **MISSING** | `src/App.tsx` has transient 2.6s `toast` state | No persistent notifications or unread queue. |
| **Automated Testing Infrastructure** | **MISSING** | `package.json` scripts: `dev`, `dev:server`, `build`, `typecheck:server`, `preview` | No Vitest, Jest, Playwright, or unit/integration tests. |
| **Production Deployment Config** | **MISSING** | `vite.config.ts` proxies `/api` to `http://127.0.0.1:8787` | No Dockerfile, process manager config, or prod server serving static `dist/`. |

### 2.2 Key Technical Dependencies
- **Runtime:** `react@^19.1.0`, `react-dom@^19.1.0`, `lucide-react@^0.546.0`, Node.js built-ins (`node:http`, `node:crypto`, `node:fs`, `node:child_process`, `node:path`, `node:util`).
- **Build/Dev:** `typescript~5.9.3`, `vite@^7.1.7`, `@vitejs/plugin-react@^5.0.4`, `tailwindcss@^4.1.14`, `@tailwindcss/vite@^4.1.14`, `tsx@^4.19.4`.
- **Line-count discipline:** Every source file in `src/` and `server/` is strictly **≤ 300 lines**.

---

## 3. Current Architecture Diagram

```mermaid
flowchart LR
    subgraph Browser["Browser (React 19 + Vite)"]
        UI["Workspace UI\n(App, Sidebar, BotWorkspace)"]
        MS["ModelSelector\n+ EffortSelector"]
        Hook["useBotChat\n(in-memory messages)"]
        LS[("localStorage\nnexus_bots_v1\nnexus_selected_model_v1\nnexus_selected_effort_v1")]
        UI --> MS
        UI --> Hook
        UI <--> LS
    end

    subgraph Server["Local Node.js Proxy (127.0.0.1:8787)"]
        HTTP["server/index.ts\nnode:http"]
        Router["server/router.ts\nNEXUS Smart Router"]
        State["server/routerState.ts\nin-memory cooldowns + history"]
        Secrets["server/secrets.ts\nAES-256-GCM Vault"]
        Files[(".nexus-secrets.enc.json\n.nexus-router-settings.json")]
        HTTP --> Router
        Router --> State
        Router --> Secrets
        Secrets <--> Files
    end

    subgraph Providers["External AI Providers"]
        Gem["Google Gemini REST"]
        OR["OpenRouter REST"]
        Agy["Official agy CLI"]
    end

    Hook -- "POST /api/chat (SSE)" --> HTTP
    MS -- "GET /api/models" --> HTTP
    Router --> Gem
    Router --> OR
    Router --> Agy
```

---

## 4. Target Architecture Diagram (Modular Monolith)

```mermaid
flowchart TB
    subgraph Client["Frontend (React 19 + Vite — preserved UI)"]
        UI["Bot Workspace + Details"]
        Inbox["Notification & Approval Center"]
        ObsUI["Observability & Cost Dashboard"]
    end

    subgraph Core["NEXUS Backend Runtime (Modular Monolith — Node.js + TypeScript)"]
        API["API Layer (HTTP / SSE / WebSocket)"]
        Auth["A. Identity & Permissions"]
        GW["B. AI Gateway + D. Nexus Router"]
        RT["C. Agent Runtime"]
        MA["E. Multi-Agent Coordinator"]
        Mem["F. Memory & Knowledge"]
        PE["G. Proactive Engine"]
        GM["H. Goal Manager"]
        Bus["I. Event Bus (in-process durable)"]
        Trig["J. Trigger Registry"]
        Q["K. Persistent Task Queue"]
        Sched["L. Scheduler (cron/intervals)"]
        W["M. Background Workers"]
        WF["N. Workflow Engine"]
        Plug["O. Plugin / MCP Platform"]
        Skill["P. Skills System"]
        Notif["Q. Notification Center"]
        Obs["R. Observability & Cost Tracker"]
        Appr["S. Approval & Audit System"]
    end

    subgraph Storage["Durable Storage"]
        DB[("SQLite (WAL)\n→ Postgres-ready Repository")]
        Blob[("Local File Store\n/data/artifacts")]
    end

    Client <--> API
    API --> Auth
    API --> RT
    API --> Notif
    API --> Appr
    API --> Obs
    Trig --> Bus
    Sched --> Bus
    Bus --> PE
    PE --> GM
    PE --> Q
    Q --> W
    W --> RT
    RT --> GW
    RT --> Mem
    RT --> Plug
    RT --> Skill
    RT --> MA
    RT --> WF
    RT --> Appr
    MA --> Q
    Core <--> DB
    RT <--> Blob
```

---

## 5. Module Responsibility Matrix (Modules A–S)

| Module | Responsibilities | Public Interface | Data Ownership | Events Emitted / Consumed | Failure Handling & Security |
| --- | --- | --- | --- | --- | --- |
| **A. Identity & Permissions** | Local operator session, API token auth, agent permission scopes, tool allowlists | `authorize(actor, scope, resource)` | `permissions`, sessions | Emits `auth.denied` | Default-deny; loopback-only in dev; scoped capability tokens per agent run |
| **B. AI Gateway** | Unified adapter for Gemini, OpenRouter, official `agy` CLI, future providers; usage extraction | `generate(req)`, `stream(req)`, `listModels()` | `providers`, `models`, usage records | Emits `ai.call.completed`, `ai.call.failed` | Server-side vault keys only; timeouts; strict input/output price parsing |
| **C. Agent Runtime** | Executes a single task run: loads prompt + bounded memory + tools, runs LLM/tool loop, persists output | `executeRun(taskRunId, signal)` | `task_runs`, `task_artifacts` | Consumes `task.dispatched`; emits `run.started`, `run.completed`, `run.failed` | Max steps, token budget, wall-clock timeout, abort controller |
| **D. Nexus Router** | Model selection (`manual`, `auto_fallback`, `free_pool`), cooldowns, safe retry, cost lock | `route(routePolicy, req)` | router settings, cooldowns | Emits `router.fallback`, `router.cooldown` | Hard zero-cost lock for `free_pool`; never retries mid-stream or on `401`/`400`/`402` |
| **E. Multi-Agent Coordination** | Agent identity, capabilities, delegation contracts, agent-to-agent messages, shared artifacts | `delegate(from, to, payload)`, `sendMessage(msg)` | `agent_messages`, `agent_delegations` | Emits `agent.message.sent`, `delegation.updated` | Max delegation depth (loop prevention), explicit task ownership |
| **F. Memory & Knowledge** | Global, Agent, Project, Task Context memory + chunked Knowledge Docs; bounded retrieval | `retrieve(scope, query, budget)`, `proposeWrite(entry)` | `memories`, `knowledge_documents` | Consumes `run.completed`; emits `memory.updated` | Never dumps full memory into prompt; tenant/agent isolation; retention TTL |
| **G. Proactive Engine** | Evaluates normalized events, deduplicates, checks policy/budgets, creates tasks | `evaluateEvent(eventId)` | evaluation decisions | Consumes `event.ingested`; emits `task.requested` | Idempotency keys, rate limits, loop detection, approval gating |
| **H. Goal Manager** | Long-term goals, milestones, progress tracking, autonomous plan review | `createGoal()`, `advanceMilestone()` | `goals`, `goal_milestones` | Consumes `run.completed`; emits `goal.progress` | Requires human approval for high-impact plan changes |
| **I. Event Bus** | Durable append-only event log + subscriber dispatch | `publish(event)`, `subscribe(type, handler)` | `events` | All domain events | Persisted before ACK; replayable on restart |
| **J. Trigger Registry** | Registers event-driven, cron, polling, and webhook triggers | `registerTrigger()`, `matchEvent()` | `triggers` | Emits `event.ingested` | Validates schemas; enforces per-trigger rate limits |
| **K. Task Queue** | Durable priority queue with leasing, visibility timeout, dead-letter queue | `enqueue(task)`, `lease(workerId)`, `ack()`, `nack()` | `tasks` | Emits `task.enqueued`, `task.dead_letter` | Atomic SQLite lease; survives restarts; exponential backoff |
| **L. Scheduler** | Cron & interval evaluation, missed-run catchup policy | `tick(now)`, `nextRunAt()` | `schedules` | Emits `event.ingested` (`schedule.fired`) | Single-leader lock; idempotent `scheduleId:slotTs` key |
| **M. Background Workers** | Executes leased tasks concurrently up to configured limits | `start()`, `drain()`, `stop()` | worker heartbeats | Consumes leased `tasks` | Graceful shutdown (`SIGTERM`/`SIGINT`), lease recovery for crashed runs |
| **N. Workflow Engine** | Deterministic DAG/step workflows with pause/resume for approvals | `startWorkflow()`, `resumeStep()` | `workflows` | Emits `workflow.step.*` | Step checkpointing in DB; idempotent retries |
| **O. Plugin & Integration Platform** | Sandboxed REST, webhook, and MCP tool connectors | `invokeTool(toolId, input, ctx)` | `plugins`, `plugin_tools` | Emits `tool.invoked`, `tool.failed` | Explicit permission scopes; outbound URL allowlist; timeout & size caps |
| **P. Skills System** | Reusable instruction + tool bundles attachable to agents | `resolveSkills(agentId)` | skill definitions | None | Versioned markdown/manifest; no arbitrary code exec |
| **Q. Notification Center** | Persistent inbox, unread state, priority routing, optional desktop/webhook push | `notify(user, payload)`, `markRead()` | notifications | Consumes `approval.requested`, `run.failed`, `goal.*` | Deduplication of noisy alerts; quiet hours |
| **R. Observability** | Structured logs, run traces, latency, token usage, cost ledger | `recordMetric()`, `recordUsage()` | usage & trace records | Consumes all lifecycle events | PII/secret redaction in logs |
| **S. Approval & Audit System** | Human-in-the-loop pause/approve/reject for sensitive actions + immutable audit log | `requestApproval()`, `decide()`, `logAudit()` | `approvals`, `audit_logs` | Emits `approval.requested`, `approval.resolved` | Append-only audit table; fail-closed if approval times out |

---

## 6. Database Entity Relationship Design

```mermaid
erDiagram
    AGENTS ||--|| AGENT_CONFIGS : has
    AGENTS ||--o{ TASKS : owns
    AGENTS ||--o{ MEMORIES : scopes
    AGENTS ||--o{ AGENT_MESSAGES : sends_or_receives
    AGENTS ||--o{ AGENT_DELEGATIONS : delegates
    PROVIDERS ||--o{ MODELS : exposes
    TASKS ||--o{ TASK_RUNS : executes
    TASK_RUNS ||--o{ TASK_ARTIFACTS : produces
    GOALS ||--o{ GOAL_MILESTONES : tracks
    GOALS ||--o{ TASKS : drives
    WORKFLOWS ||--o{ TASKS : orchestrates
    TRIGGERS ||--o{ SCHEDULES : schedules
    TRIGGERS ||--o{ EVENTS : emits
    PLUGINS ||--o{ PLUGIN_TOOLS : provides
    AGENTS ||--o{ PERMISSIONS : granted
    TASKS ||--o{ APPROVALS : requires
    AGENTS ||--o{ AUDIT_LOGS : audited
```

**Core Tables & Key Indexes:**
- `agents` (`id PK`, `name`, `description`, `category`, `icon`, `color`, `avatar_color`, `status`, `pinned`, `created_at`, `updated_at`)
- `agent_configs` (`agent_id PK/FK`, `instructions`, `router_mode`, `primary_provider`, `primary_model_id`, `fallbacks_json`, `free_pool_ids_json`, `temperature`, `max_tokens`, `effort`)
- `providers` (`id PK`, `name`, `auth_method`, `enabled`) / `models` (`id PK`, `provider_id FK`, `base_model_id`, `display_name`, `pricing_input`, `pricing_output`, `is_free`, `context_length`, `updated_at`)
- `tasks` (`id PK`, `idempotency_key UNIQUE`, `agent_id FK`, `goal_id FK NULL`, `workflow_id FK NULL`, `parent_task_id FK NULL`, `status`, `priority`, `payload_json`, `attempt`, `max_attempts`, `available_at`, `locked_by`, `locked_until`, `created_at`) — index `(status, available_at, priority)`
- `task_runs` (`id PK`, `task_id FK`, `agent_id FK`, `provider_id`, `model_id`, `status`, `input_tokens`, `output_tokens`, `cost_usd`, `started_at`, `finished_at`, `error_message`)
- `task_artifacts` (`id PK`, `task_run_id FK`, `kind`, `path`, `mime_type`, `size_bytes`, `created_at`)
- `goals` (`id PK`, `title`, `status`, `owner_agent_id FK`, `budget_usd`, `spent_usd`, `created_at`) / `goal_milestones` (`id PK`, `goal_id FK`, `title`, `status`, `due_at`)
- `events` (`id PK`, `dedupe_key UNIQUE`, `type`, `source`, `payload_json`, `processed_at`, `created_at`)
- `triggers` (`id PK`, `kind`, `config_json`, `target_agent_id FK`, `enabled`, `rate_limit_per_min`) / `schedules` (`id PK`, `trigger_id FK`, `cron_expr`, `next_run_at`, `last_run_at`, `timezone`)
- `workflows` (`id PK`, `name`, `definition_json`, `status`, `version`, `created_at`)
- `memories` (`id PK`, `scope` [`global`/`agent`/`project`/`task`], `owner_id`, `content`, `summary`, `importance`, `expires_at`, `created_at`) — index `(scope, owner_id, importance)`
- `knowledge_documents` (`id PK`, `scope`, `owner_id`, `title`, `source_path`, `chunk_index`, `content`, `created_at`)
- `agent_messages` (`id PK`, `correlation_id`, `from_agent_id FK`, `to_agent_id FK`, `kind`, `payload_json`, `created_at`)
- `agent_delegations` (`id PK`, `parent_task_id FK`, `child_task_id FK`, `from_agent_id FK`, `to_agent_id FK`, `depth`, `status`, `created_at`)
- `plugins` (`id PK`, `name`, `kind` [`mcp`/`rest`/`webhook`], `enabled`, `config_json`) / `plugin_tools` (`id PK`, `plugin_id FK`, `name`, `schema_json`, `risk_level`)
- `permissions` (`id PK`, `agent_id FK`, `scope`, `resource_pattern`, `effect` [`allow`/`deny`/`require_approval`])
- `approvals` (`id PK`, `task_id FK`, `action_summary`, `payload_json`, `status` [`pending`/`approved`/`rejected`/`expired`], `decided_at`)
- `audit_logs` (`id PK`, `actor_type`, `actor_id`, `action`, `resource`, `outcome`, `meta_json`, `created_at`) — append-only, index `(created_at DESC)`

**Migration Strategy:** Use numbered SQL migration files (`server/db/migrations/0001_init.sql`, etc.) tracked in a `schema_migrations` table. Start with **SQLite (WAL mode)** for zero-dependency Windows dev; keep SQL portable behind repository interfaces so PostgreSQL is a drop-in production upgrade.

---

## 7. API Contract Proposal

Preserve existing `/api/health`, `/api/providers/*`, `/api/models`, `/api/router/*`, and `/api/chat` unchanged, and add:
- **Agents:** `GET/POST /api/agents`, `GET/PUT/DELETE /api/agents/:id`, `POST /api/agents/import-localstorage` (one-time migration from `nexus_bots_v1`)
- **Conversations:** `GET /api/agents/:id/messages`, `POST /api/agents/:id/messages` (persisted SSE chat)
- **Tasks & Runs:** `GET/POST /api/tasks`, `GET /api/tasks/:id`, `POST /api/tasks/:id/cancel`, `GET /api/tasks/:id/runs`
- **Goals:** `GET/POST /api/goals`, `PATCH /api/goals/:id`, `POST /api/goals/:id/milestones`
- **Events & Triggers:** `POST /api/events/ingest`, `GET/POST /api/triggers`, `GET/POST /api/schedules`
- **Memory:** `GET /api/memory?scope=&ownerId=&q=`, `POST /api/memory`, `DELETE /api/memory/:id`
- **Approvals & Notifications:** `GET /api/approvals?status=pending`, `POST /api/approvals/:id/decide`, `GET /api/notifications`, `POST /api/notifications/:id/read`
- **Audit & Usage:** `GET /api/audit`, `GET /api/usage/summary?window=7d`
- **Live Stream:** `GET /api/stream` (SSE multiplex for task status, notifications, approvals, fallback events)

---

## 8. Event & Messaging Contracts

### 8.1 Event Envelope
```json
{
  "id": "evt_01J...",
  "type": "schedule.fired",
  "source": "scheduler",
  "dedupeKey": "sched_morning:2026-12-23T08:00Z",
  "timestamp": "2026-12-23T08:00:00.000Z",
  "correlationId": "corr_01J...",
  "payload": {}
}
```

### 8.2 Task State Machine

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> queued : policy approved
    pending --> awaiting_approval : requires human approval
    awaiting_approval --> queued : approved
    awaiting_approval --> cancelled : rejected / expired
    queued --> running : worker lease
    running --> completed : verified
    running --> retry_wait : retryable failure
    retry_wait --> queued : backoff elapsed
    running --> failed : non-retryable / max attempts
    running --> cancelled : user cancel
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

---

## 9. Proactive Engine Design

```mermaid
flowchart TD
    S["External Event / Schedule / Poll / Goal / Agent Request"] --> I["Event Ingestion"]
    I --> N["Normalization (Event Envelope)"]
    N --> D{"Deduplication\n(dedupeKey check)"}
    D -- Duplicate --> X["Drop & Log"]
    D -- New --> R["Relevance Evaluation"]
    R -- Irrelevant --> X
    R -- Relevant --> P{"Policy, Rate Limit,\nLoop & Cost Check"}
    P -- Blocked --> X
    P -- Needs Approval --> A["Create Approval Request\n→ Notify User"]
    A --> Q["Persistent Task Queue"]
    P -- Allowed --> Q
    Q --> RT["Background Worker → Agent Runtime"]
    RT --> V["Result Verification"]
    V --> M["Memory Update (bounded)"]
    M --> G["Goal Milestone Update"]
    G --> NT["Notification Center"]
```

**Reliability & Survival Guarantees:**
- **Browser closed:** All work runs inside the Node.js backend worker loop, never in React.
- **Backend restart:** On boot, any `tasks` in `running` with expired `locked_until` are automatically re-queued to `queued` (idempotent lease recovery).
- **Temporary provider outage:** Smart Router applies per-model cooldowns (persisted in DB) and retries via `auto_fallback` / `free_pool` with exponential backoff.
- **Loop prevention:** Track `correlationId`, `parentTaskId`, and `delegation.depth` (hard cap: e.g. depth ≤ 4, max tasks per correlation ≤ 12).
- **Cost limits:** Enforce per-task, per-goal, and daily USD budget caps before enqueueing or dispatching paid models.

---

## 10. Memory Architecture

1. **Global Memory:** User preferences, long-term facts, cross-agent rules.
2. **Agent Memory:** Persona-specific learnings and habits scoped to one `agent_id`.
3. **Project Memory:** Scoped to a workspace/repository or goal ID.
4. **Task Context:** Ephemeral working state for one `task_id` / conversation thread.
5. **Knowledge Documents:** Uploaded files/notes chunked into searchable passages (SQLite FTS5 first; optional vector embeddings later).

**Bounded Retrieval Policy:** Never inject entire memory tables into prompts. Retrieve top-K relevant snippets under a strict token budget (e.g. ≤ 1,500 tokens), prioritizing `task` → `project` → `agent` → `global`.

---

## 11. AI Gateway Architecture

Build directly on top of the existing `server/providers/*` and `server/router.ts`:
- **Adapters:** `GeminiAdapter`, `OpenRouterAdapter`, `AntigravityCliAdapter` (official `agy` only), plus pluggable future adapters.
- **Routing Modes:** `manual`, `auto_fallback`, `free_pool` (preserving the existing hard zero-cost lock: `pricingInput === 0 && pricingOutput === 0`).
- **Effort Support:** Pass exact target `modelId` (from `resolveTargetModelId`) down into the gateway.
- **Usage Tracking:** Capture `usageMetadata` (Gemini) and `usage` (OpenRouter) in `task_runs` for real cost accounting.

---

## 12. Security Model

- **Secrets:** Keep `AES-256-GCM` server-side vault (`server/secrets.ts`); never expose keys to frontend or `localStorage`.
- **Permissions:** Default-deny capability matrix (`allow` / `deny` / `require_approval`) per agent and tool risk level.
- **Sandboxing & File Access:** Restrict any filesystem tool to an explicit workspace allowlist; reject path traversal (`..`).
- **Prompt Injection Defense:** Treat external web/email/file content as untrusted data delimiters; never grant elevated permissions based on tool output text.
- **Audit Logging:** Append-only `audit_logs` for every tool call, approval decision, secret update, and external action.

---

## 13. Deployment & Technology Stack

- **Local Windows Dev (Recommended):** Keep Node.js 22+ + TypeScript + `tsx` + Vite; add `better-sqlite3` (or Node built-in `node:sqlite`) for zero-external-service persistence.
- **Background Execution:** Single modular-monolith process running HTTP API + Scheduler + Worker Pool.
- **Production Hosting:** Docker container (Node.js serving built `dist/` static assets + `/api/*` + background workers) with mounted volume for SQLite & artifacts (or managed PostgreSQL when multi-device/multi-user).

---

## 14. Migration Strategy

1. Keep existing `localStorage` working during transition.
2. Add a one-time idempotent import endpoint `POST /api/agents/import-localstorage` that migrates `nexus_bots_v1` into SQLite `agents` + `agent_configs` without deleting existing data.
3. Move chat history from in-memory `useBotChat.ts` to `/api/agents/:id/messages`.
4. Move router cooldowns and fallback history from in-memory `server/routerState.ts` into SQLite.

---

## 15. Phased Implementation Roadmap

- **Phase 1 — Durable Core (First Milestone):** SQLite DB + migrations, persistent `agents`, `agent_configs`, `conversations`/`messages`, persistent router cooldowns/fallback history, `localStorage` one-time import, basic Vitest test setup.
- **Phase 2 — Background Task Runtime:** Persistent `tasks` queue, `task_runs`, worker loop with lease recovery, graceful shutdown, SSE `/api/stream`.
- **Phase 3 — Proactive Engine & Scheduler:** `events` bus, `triggers`, cron `schedules`, deduplication, rate limits, loop prevention, Notification Center UI.
- **Phase 4 — Memory & Knowledge:** Scoped `memories` + FTS5 `knowledge_documents`, bounded prompt retrieval, retention controls.
- **Phase 5 — Tools, MCP & Approvals:** `plugins`/`plugin_tools`, permission scopes, `approvals` inbox, immutable `audit_logs`, sandboxed file/HTTP tools.
- **Phase 6 — Multi-Agent & Goals:** `agent_messages`, `agent_delegations`, `goals`/`goal_milestones`, DAG workflows, cost budgets & observability dashboard.

---

## 16. Testing Strategy

- **Unit Tests (Vitest):** `modelGrouping.ts`, `router.ts` (retry classification, hard Free Pool lock, cooldowns), `dedupe`, `cron` next-run math, permission evaluation.
- **Integration Tests:** SQLite repositories, queue leasing/crash recovery, SSE `/api/chat` error paths with mocked provider servers.
- **End-to-End Tests (Playwright):** Bot CRUD, `ModelSelector` search/grouping/effort, persisted chat reload survival, approval workflow.

---

## 17. Technical Risks, Open Questions & First Milestone Recommendation

**Key Risks:**
- Losing chat/fallback state on reload or restart (current critical gap).
- `agy` CLI process concurrency & Windows signal handling when running parallel background tasks.
- Unbounded prompt growth or runaway autonomous loops draining paid API credits.

**Open Questions:**
1. Will NEXUS remain local-first (Windows single user) for v1.0, or do you plan immediate cloud hosting / remote mobile access?
2. Should `agy` CLI background jobs be capped at concurrency `1` initially to avoid local CLI contention?
3. What default daily USD cost limit should be enforced once paid usage tracking is enabled?

### Recommended First Implementation Milestone: **Phase 1 — Durable Core**
Start with **SQLite (WAL) + migrations + persisted Agents, Chat Messages, and Router State + Vitest unit tests**.
**Why first:** Every other OS capability (Proactive Engine, Background Workers, Memory, Multi-Agent Delegation, Approvals, Audit Logs) depends on durable state that survives browser closure and backend restarts. Completing Phase 1 preserves 100% of the existing UI and bots while eliminating the #1 architectural gap immediately with minimal operational complexity.

---

## Addendum — Phase 1 Implementation Status (2026-12-22)
Phase 1 (`Durable Core`) has been implemented using native Node.js `node:sqlite` (`DatabaseSync`, WAL mode) with versioned migrations (`0001_durable_core`), Repository Interfaces (`IAgentRepository`, `IMessageRepository`, `IRouterStateRepository`), durable agents/messages/router state, idempotent `POST /api/agents/import-localstorage`, and Vitest regression tests (`17/17` passing). See [PHASE_1_DURABLE_CORE.md](./PHASE_1_DURABLE_CORE.md) for schema, API, and backup details.
