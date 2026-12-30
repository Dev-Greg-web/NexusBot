export interface PgMigration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS_PG: PgMigration[] = [
  {
    version: 1,
    name: '0001_pg_core_and_chat',
    sql: `
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        icon TEXT NOT NULL DEFAULT 'cloud',
        color TEXT NOT NULL DEFAULT 'cloud-white',
        avatar_color TEXT,
        custom_color TEXT,
        status TEXT NOT NULL DEFAULT 'Ready',
        pinned INTEGER NOT NULL DEFAULT 0,
        role TEXT NOT NULL DEFAULT 'specialist',
        proactive INTEGER NOT NULL DEFAULT 1,
        is_system INTEGER NOT NULL DEFAULT 0,
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        tools_json TEXT NOT NULL DEFAULT '[]',
        permissions_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_configs (
        agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
        instructions TEXT NOT NULL DEFAULT '',
        router_mode TEXT NOT NULL DEFAULT 'manual',
        primary_provider TEXT,
        primary_model_id TEXT,
        fallbacks_json TEXT NOT NULL DEFAULT '[]',
        free_pool_ids_json TEXT NOT NULL DEFAULT '[]',
        use_openrouter_free_auto INTEGER NOT NULL DEFAULT 0,
        temperature DOUBLE PRECISION NOT NULL DEFAULT 0.7,
        max_tokens INTEGER NOT NULL DEFAULT 2048,
        effort TEXT
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        chat_key TEXT NOT NULL DEFAULT '',
        seq BIGINT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        provider TEXT,
        model_id TEXT,
        fallback_notice TEXT,
        attachments_json TEXT,
        error INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'aborted', 'error', 'awaiting_user', 'cancelled', 'running')),
        created_at TEXT NOT NULL,
        UNIQUE(agent_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_chat_messages_agent_seq
        ON chat_messages(agent_id, seq);

      CREATE INDEX IF NOT EXISTS idx_chat_messages_agent_chatkey_seq
        ON chat_messages(agent_id, chat_key, seq);

      CREATE TABLE IF NOT EXISTS router_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        default_mode TEXT NOT NULL DEFAULT 'auto_fallback',
        max_attempts INTEGER NOT NULL DEFAULT 4,
        cooldown_seconds INTEGER NOT NULL DEFAULT 60,
        request_timeout_ms INTEGER NOT NULL DEFAULT 30000,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS router_cooldowns (
        model_key TEXT PRIMARY KEY,
        until_ms BIGINT NOT NULL,
        reason TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_router_cooldowns_until
        ON router_cooldowns(until_ms);

      CREATE TABLE IF NOT EXISTS router_fallback_history (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        bot_name TEXT NOT NULL,
        from_model TEXT NOT NULL,
        to_model TEXT NOT NULL,
        provider TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('success', 'failed'))
      );

      CREATE INDEX IF NOT EXISTS idx_router_fallback_ts
        ON router_fallback_history(timestamp DESC);
    `,
  },
  {
    version: 2,
    name: '0002_pg_tasks_and_activity',
    sql: `
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        parent_task_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('pending', 'queued', 'running', 'retry_wait', 'completed', 'failed', 'cancelled')),
        priority INTEGER NOT NULL DEFAULT 0,
        prompt TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        available_at BIGINT NOT NULL,
        locked_by TEXT,
        locked_until BIGINT,
        last_error TEXT,
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        plan_id TEXT,
        selection_reason TEXT,
        verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_claim ON tasks(status, available_at, priority DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_agent ON tasks(agent_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_plan ON tasks(plan_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);

      CREATE TABLE IF NOT EXISTS task_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        provider_id TEXT,
        model_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled')),
        output_text TEXT NOT NULL DEFAULT '',
        error_message TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_task_runs_task
        ON task_runs(task_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS task_artifacts (
        id TEXT PRIMARY KEY,
        task_run_id TEXT NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        mime_type TEXT NOT NULL DEFAULT 'text/plain',
        uri TEXT,
        size_bytes BIGINT,
        verification_status TEXT,
        tool_name TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activity_events (
        seq BIGSERIAL PRIMARY KEY,
        id TEXT UNIQUE NOT NULL,
        type TEXT NOT NULL,
        agent_id TEXT,
        task_id TEXT,
        run_id TEXT,
        state TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_activity_events_agent ON activity_events(agent_id, seq DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_events_task_seq ON activity_events(task_id, seq ASC);

      CREATE TABLE IF NOT EXISTS companion_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: '0003_pg_proactive_and_memory',
    sql: `
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT UNIQUE NOT NULL,
        type TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'api',
        correlation_id TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'ingested'
          CHECK (status IN ('ingested', 'evaluated', 'dropped', 'failed')),
        processed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_type_created
        ON events(type, created_at DESC);

      CREATE TABLE IF NOT EXISTS triggers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'event'
          CHECK (kind IN ('event', 'schedule', 'webhook', 'manual')),
        event_type TEXT NOT NULL,
        target_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        prompt_template TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        rate_limit_per_min INTEGER NOT NULL DEFAULT 10,
        priority INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        trigger_id TEXT NOT NULL REFERENCES triggers(id) ON DELETE CASCADE,
        cron_expr TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        enabled INTEGER NOT NULL DEFAULT 1,
        next_run_at TEXT NOT NULL,
        last_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_schedules_due
        ON schedules(enabled, next_run_at);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT UNIQUE,
        severity TEXT NOT NULL DEFAULT 'info'
          CHECK (severity IN ('info', 'success', 'warning', 'error')),
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        agent_id TEXT,
        task_id TEXT,
        event_id TEXT,
        read_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_memory_entries (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        category TEXT NOT NULL DEFAULT 'global',
        scope TEXT NOT NULL DEFAULT 'global',
        source_agent_id TEXT NOT NULL DEFAULT 'user',
        related_task_id TEXT,
        importance INTEGER NOT NULL DEFAULT 5,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_memory_entries_fts
        ON agent_memory_entries USING GIN (to_tsvector('simple', content));

      CREATE TABLE IF NOT EXISTS agent_memory_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_memory_revisions (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        previous_content TEXT NOT NULL,
        new_content TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_private_memory (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'note',
        related_task_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];
