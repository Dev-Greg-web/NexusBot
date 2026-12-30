import type { PgMigration } from './migrationSqlPg.ts';

export const MIGRATIONS_PG_V2: PgMigration[] = [
  {
    version: 4,
    name: '0004_pg_orchestration_usage_goals',
    sql: `
      CREATE TABLE IF NOT EXISTS orchestration_plans (
        id TEXT PRIMARY KEY,
        root_task_id TEXT,
        user_prompt TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planning'
          CHECK (status IN ('planning', 'running', 'completed', 'partial', 'failed', 'cancelled')),
        plan_json TEXT NOT NULL DEFAULT '{}',
        summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT NOT NULL,
        message_type TEXT NOT NULL DEFAULT 'direct',
        content TEXT NOT NULL,
        task_id TEXT,
        correlation_id TEXT,
        delivery_status TEXT NOT NULL DEFAULT 'delivered',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_messages_to ON agent_messages(to_agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS computer_use_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'ask_before_action',
        approved_dirs_json TEXT NOT NULL DEFAULT '[]',
        sensitive_approval_required INTEGER NOT NULL DEFAULT 1,
        emergency_hotkey TEXT NOT NULL DEFAULT 'Ctrl+Shift+F12',
        allow_all_user_dirs INTEGER NOT NULL DEFAULT 0,
        agent_auth_scope TEXT NOT NULL DEFAULT 'selected',
        terminal_enabled INTEGER NOT NULL DEFAULT 1,
        emergency_stopped INTEGER NOT NULL DEFAULT 0,
        emergency_reason TEXT,
        emergency_stopped_at TEXT,
        desktop_control_mode TEXT NOT NULL DEFAULT 'cooperative',
        desktop_idle_threshold_ms INTEGER NOT NULL DEFAULT 2000,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS computer_use_logs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        task_id TEXT,
        tool_name TEXT NOT NULL,
        source TEXT NOT NULL,
        action_summary TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        result_summary TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_rate_limits (
        id BIGSERIAL PRIMARY KEY,
        trigger_id TEXT NOT NULL,
        hit_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_coordinator_dedupe (
        event_key TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_ledger (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        agent_id TEXT,
        task_id TEXT,
        plan_id TEXT,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd DOUBLE PRECISION,
        cost_is_estimated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_ledger_created ON usage_ledger(created_at DESC);

      CREATE TABLE IF NOT EXISTS long_term_goals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        workspace_dir TEXT,
        status TEXT NOT NULL,
        plan_id TEXT,
        milestones_json TEXT NOT NULL DEFAULT '[]',
        acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
        verification_evidence_json TEXT NOT NULL DEFAULT '[]',
        summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: '0005_pg_media_and_learning',
    sql: `
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'document', 'presentation', 'archive', 'other')),
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes BIGINT NOT NULL,
        relative_path TEXT NOT NULL,
        thumbnail_path TEXT,
        storage_provider TEXT NOT NULL DEFAULT 'r2' CHECK (storage_provider IN ('local', 'supabase', 'r2')),
        pinned INTEGER NOT NULL DEFAULT 0,
        prompt TEXT,
        provider TEXT,
        agent_id TEXT,
        task_id TEXT,
        last_accessed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_assets_kind_created ON media_assets(kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_media_assets_size ON media_assets(size_bytes DESC);

      CREATE TABLE IF NOT EXISTS learning_decks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#6366F1',
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_asset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_cards (
        id TEXT PRIMARY KEY,
        deck_id TEXT NOT NULL REFERENCES learning_decks(id) ON DELETE CASCADE,
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        hint TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        reps INTEGER NOT NULL DEFAULT 0,
        interval_days DOUBLE PRECISION NOT NULL DEFAULT 0,
        ease_factor DOUBLE PRECISION NOT NULL DEFAULT 2.5,
        lapses INTEGER NOT NULL DEFAULT 0,
        due_at TEXT NOT NULL,
        last_reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_quizzes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        difficulty TEXT NOT NULL DEFAULT 'medium',
        time_limit_sec INTEGER,
        questions_json TEXT NOT NULL DEFAULT '[]',
        source_asset_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_quiz_attempts (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL REFERENCES learning_quizzes(id) ON DELETE CASCADE,
        answers_json TEXT NOT NULL DEFAULT '{}',
        score DOUBLE PRECISION NOT NULL DEFAULT 0,
        max_score DOUBLE PRECISION NOT NULL DEFAULT 0,
        weak_topics_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learning_study_guides (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        markdown TEXT NOT NULL,
        source_quiz_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_learning_study_guides_updated ON learning_study_guides(updated_at DESC);
    `,
  },
];
