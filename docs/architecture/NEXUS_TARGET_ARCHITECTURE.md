# NEXUS Target Architecture

This document defines the **incremental target architecture** for NEXUS, preserving its proven existing foundation without rewrites or unnecessary distributed infrastructure.

---

## 1. Components to Preserve As-Is

- **Frontend Framework:** React 19 + Vite + Tailwind CSS 4.
- **Backend Runtime:** Single local Node.js/TypeScript HTTP server (`127.0.0.1:8787`).
- **Database:** Native SQLite (`node:sqlite`, WAL mode, `foreign_keys = ON`) — no migration to Postgres/Redis is warranted for a local desktop workbench.
- **Event Hub & SSE:** Persistent monotonic-`seq` `activity_events` table + `/api/stream` replay.
- **Background Task Queue:** Durable SQLite-backed `tasks` / `task_runs` queue.
- **Computer Use Engine:** `desk-mcp` over stdio MCP, guarded by persisted `killSwitch`.
- **Companion UI:** Hardened Electron Agent Dock (`contextIsolation`, `sandbox`, `nodeIntegration: false`).

---

## 2. Incremental Target Improvements

```mermaid
flowchart TD
    subgraph Client["Frontend & Electron Dock"]
        SSEPool["Shared SSE Client (1x /api/stream)"]
        UI["React 19 + Error Boundaries + Memoized Chat"]
        Dock["Electron Dock (Synced Hotkey + Stop Banner)"]
    end

    subgraph Security["Unified Local Security Boundary"]
        OriginHost["Host / Origin / Sec-Fetch-Site Guard (done)"]
        Session["Session / Companion Token Auth (M0 remaining)"]
    end

    subgraph Core["Enhanced Core Services"]
        CapRouter["Capability-Aware Smart Router (effort, vision, tools, cost)"]
        DAG["Parallel DAG Orchestrator (root depends on children, verify, recover)"]
        MemFTS["FTS5 + Provenance + Permissioned Memory"]
        Proactive["Persistent Proactive Engine + Peer Inbox Delivery"]
        Ledger["Usage & Cost Ledger (SQLite)"]
    end

    subgraph Exec["Hardened Execution"]
        CU["desk-mcp + Scoped FS + Sanitized Shell"]
        KS["Persisted Kill Switch (HTTP 423 + Process Tree Kill)"]
    end

    SSEPool --> OriginHost
    UI --> SSEPool
    Dock --> OriginHost
    OriginHost --> Session
    Session --> CapRouter
    Session --> DAG
    Session --> MemFTS
    Session --> Proactive
    Session --> CU
    CU --> KS
    CapRouter --> Ledger
```

### 2.1 Unified Local Security Boundary
- **Implemented (Phase 1 & 2):** `Host`, `Origin`, and `Sec-Fetch-Site` validation in `server/index.ts`; `HttpOnly; SameSite=Strict` session + `X-Nexus-Csrf` protection (`server/security/sessionAuth.ts`, `src/utils/apiClient.ts`); companion token auth (`companionAuth.ts`); atomic write-locked `secrets.ts` with `VaultCorruptedError` and opt-in DPAPI; NEXUS repo excluded from default writable directories; `allowAllUserDirs` confined to `os.homedir()`; sanitized env for `shell_exec` and `desk-mcp`; recursive `computer_batch` permission evaluation.

### 2.2 Single Shared SSE Client
- Replace 5 independent `EventSource('/api/stream')` instances with a single singleton client in `src/utils/sseClient.ts` exposing `subscribe(listener)` with ref-counted connect/disconnect and backoff.

### 2.3 Capability-Aware Smart Router
- Route by `CatalogModel.capabilities` (`vision`, `tools`, `reasoning`) and `contextLength` rather than regex on model IDs.
- Pass `agent_configs.effort`, `params.temperature`, and `params.maxTokens` faithfully to every provider streamer.
- Persist `UsageMetadata` + computed cost into a new `usage_ledger` SQLite table.

### 2.4 Parallel DAG Orchestrator & Peer Inbox
- Ensure `createOrchestrationPlan()` wires `rootTask.dependsOn` to all child task IDs.
- Execute independent DAG branches concurrently (bounded worker pool, e.g., `MAX_CONCURRENT_TASKS = 3`) with periodic lease heartbeats.
- Inject completed dependency outputs into downstream task prompts and unread `agent_messages` via `formatAsUntrustedPeerInput()`.
- Invoke `markVerified()` and `recoverFailedChildTask()` as real lifecycle transitions.

### 2.5 Permissioned FTS5 Memory & Persistent Proactive Engine
- Enforce `readMemory` / `writeMemory` permissions across all memory endpoints and runtimes.
- Add SQLite FTS5 indexing on `agent_memory_entries` for fast ranked retrieval, and expose `agent_memory_revisions` via HTTP.
- Persist proactive trigger rate limits in SQLite and frame untrusted event payloads before prompt interpolation.

---

## 3. Migration Strategy

1. **Zero-downtime incremental migrations:** Add schema changes as new numbered SQLite migrations (`0012+`) inside `server/db/migrationSqlV2.ts` using `BEGIN IMMEDIATE` transactions.
2. **Backward-compatible APIs:** Keep existing `/api/*` paths and response shapes stable while introducing optional fields (e.g., `usage`, `revisions`, `capabilities`).
3. **Feature-flag risky autonomy changes:** Keep `ask_before_action` as the default Computer Use mode and ensure `killSwitch` always takes precedence over every mode and caller.
