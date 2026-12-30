# NEXUS — Phase 1: Durable Core Documentation

## 1. Database Engine & Configuration
- **Engine:** Native Node.js `node:sqlite` (`DatabaseSync`, Node.js v24.12.0). Zero external native C++ addons.
- **Default Path:** `data/nexus.db` (overridable via `NEXUS_DB_PATH`). Ignored in `.gitignore`.
- **PRAGMAs applied on open:**
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
  - `PRAGMA synchronous = NORMAL;`
- **Transactions:** `withTransaction(db, fn)` uses `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`.
- **Graceful Shutdown:** `SIGINT` and `SIGTERM` close the database handle cleanly.

## 2. Schema & Migrations (`server/db/migrations.ts`)
Tracked via `schema_migrations (version, name, applied_at)`.

- **Migration `1` (`0001_durable_core`):**
  - `agents` — Bot identity, metadata, avatar settings, status, pinned flag, timestamps.
  - `agent_configs` — 1:1 FK (`ON DELETE CASCADE`) storing `instructions`, `router_mode`, `primary_provider`, `primary_model_id`, `fallbacks_json`, `free_pool_ids_json`, `use_openrouter_free_auto`, `temperature`, `max_tokens`, `effort`.
  - `chat_messages` — Per-agent ordered messages (`UNIQUE(agent_id, seq)`, FK `ON DELETE CASCADE`), `role`, `content`, `provider`, `model_id`, `fallback_notice`, `error`, `status` (`completed`/`aborted`/`error`), `created_at`.
  - `router_settings` — Singleton row (`id = 1`) persisting `default_mode`, `max_attempts`, `cooldown_seconds`, `request_timeout_ms`.
  - `router_cooldowns` — Persisted per-model cooldown expiry (`model_key`, `until_ms`, `reason`).
  - `router_fallback_history` — Persisted fallback audit entries (capped at latest 100 rows).

## 3. Repository Interfaces (`server/repositories/interfaces.ts`)
Designed so future PostgreSQL adapters can replace SQLite without changing route or domain logic:
- `IAgentRepository` (`list`, `getById`, `create`, `update`, `delete`, `importBatch`)
- `IMessageRepository` (`listByAgent`, `append`, `updateById`, `clearByAgent`)
- `IRouterStateRepository` (`getSettings`, `updateSettings`, `isOnCooldown`, `markCooldown`, `getActiveCooldowns`, `recordFallback`, `getFallbackHistory`, `clearFallbackHistory`)

## 4. API Endpoints
- `GET /api/health` — Now includes `db: { ok, schemaVersion, journalMode }`.
- `GET /api/agents` — List all agents ordered by `pinned DESC, updated_at DESC`.
- `POST /api/agents` — Create agent + config (transactional).
- `GET /api/agents/:id` — Fetch single agent.
- `PUT /api/agents/:id` — Update agent and/or config (transactional).
- `DELETE /api/agents/:id` — Delete agent (cascades config & chat messages).
- `POST /api/agents/import-localstorage` — Idempotent transactional import from `localStorage`. Never deletes `localStorage`. Returns `{ ok, report, agents }`.
- `GET /api/agents/:id/messages?limit=` — Ordered message history (`seq ASC`).
- `DELETE /api/agents/:id/messages` — Clear chat history for an agent.
- `POST /api/chat` — Existing SSE streaming preserved; persists user message once before streaming and final assistant message once on `completed`, `error`, or `aborted` (`req.on('close')`). Never writes per SSE token chunk.

## 5. Error Handling & Legacy Compatibility
- Existing `.nexus-router-settings.json` is auto-imported into `router_settings` on first read if the table is empty.
- Existing `localStorage` bots (`nexus_bots_v1`) are automatically imported on first load when backend `agents` is empty, without deleting `localStorage`.
- If the backend is unreachable on startup, the UI falls back to cached `localStorage` bots with a warning toast.
- Failed writes do not report fake success; errors are surfaced via toast or assistant error bubble.

## 6. Running & Testing
```bash
npm run dev:server   # Starts API + SQLite WAL on 127.0.0.1:8787
npm run dev          # Starts Vite frontend
npm test             # Runs Vitest suite
npm run typecheck:server
npm run build
```

## 7. Backup & Recovery
- **Hot backup:** Copy `data/nexus.db`, `data/nexus.db-wal`, and `data/nexus.db-shm` while server is stopped — or run SQLite `VACUUM INTO 'backup.db';` for a single-file consistent snapshot while running.
- **Recovery:** Stop server, replace `data/nexus.db` with backup, remove stale `-wal`/`-shm` files if restoring a single-file snapshot, restart server.
