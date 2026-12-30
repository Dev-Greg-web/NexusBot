import type { Migration } from './migrationSql.ts';

export const MIGRATIONS_V2: Migration[] = [
  {
    version: 7,
    name: '0007_agent_roles',
    sql: `
      ALTER TABLE agents ADD COLUMN role TEXT NOT NULL DEFAULT 'specialist';
      ALTER TABLE agents ADD COLUMN proactive INTEGER NOT NULL DEFAULT 1;
      UPDATE agents SET role = 'orchestrator' WHERE LOWER(name) LIKE '%nexus core%' OR id = 'bot-nexus-core';
    `,
  },
  {
    version: 8,
    name: '0008_orchestration_system',
    sql: `
      ALTER TABLE agents ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents ADD COLUMN capabilities_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE agents ADD COLUMN tools_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE agents ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '{}';

      ALTER TABLE tasks ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE tasks ADD COLUMN plan_id TEXT;
      ALTER TABLE tasks ADD COLUMN selection_reason TEXT;
      ALTER TABLE tasks ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;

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

      CREATE INDEX IF NOT EXISTS idx_orchestration_plans_created
        ON orchestration_plans(created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT NOT NULL,
        message_type TEXT NOT NULL DEFAULT 'direct'
          CHECK (message_type IN ('direct', 'task', 'assistance', 'progress', 'result', 'error', 'collaboration')),
        content TEXT NOT NULL,
        task_id TEXT,
        correlation_id TEXT,
        delivery_status TEXT NOT NULL DEFAULT 'delivered'
          CHECK (delivery_status IN ('delivered', 'read', 'blocked')),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_messages_to
        ON agent_messages(to_agent_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_agent_messages_from
        ON agent_messages(from_agent_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_agent_messages_task
        ON agent_messages(task_id, created_at ASC);

      ALTER TABLE agent_memory_entries ADD COLUMN category TEXT NOT NULL DEFAULT 'global';
      ALTER TABLE agent_memory_entries ADD COLUMN scope TEXT NOT NULL DEFAULT 'global';
      ALTER TABLE agent_memory_entries ADD COLUMN source_agent_id TEXT NOT NULL DEFAULT 'user';
      ALTER TABLE agent_memory_entries ADD COLUMN related_task_id TEXT;
      ALTER TABLE agent_memory_entries ADD COLUMN importance INTEGER NOT NULL DEFAULT 5;
      ALTER TABLE agent_memory_entries ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS agent_memory_revisions (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        previous_content TEXT NOT NULL,
        new_content TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_revisions_mem
        ON agent_memory_revisions(memory_id, version DESC);

      CREATE TABLE IF NOT EXISTS agent_private_memory (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'note',
        related_task_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_private_memory_agent
        ON agent_private_memory(agent_id, updated_at DESC);
    `,
  },
  {
    version: 9,
    name: '0009_computer_use',
    sql: `
      CREATE TABLE IF NOT EXISTS computer_use_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'ask_before_action'
          CHECK (mode IN ('observe_only', 'ask_before_action', 'autonomous')),
        approved_dirs_json TEXT NOT NULL DEFAULT '[]',
        sensitive_approval_required INTEGER NOT NULL DEFAULT 1,
        emergency_hotkey TEXT NOT NULL DEFAULT 'Ctrl+Shift+F12',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS computer_use_logs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('desk_mcp', 'local_fs')),
        action_summary TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL
          CHECK (status IN ('attempted', 'executed', 'verified', 'blocked', 'error', 'cancelled')),
        verified INTEGER NOT NULL DEFAULT 0,
        result_summary TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_computer_use_logs_created
        ON computer_use_logs(created_at DESC);
    `,
  },
  {
    version: 10,
    name: '0010_full_autonomous_mode',
    sql: `
      CREATE TABLE computer_use_settings_new (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'ask_before_action'
          CHECK (mode IN ('observe_only', 'ask_before_action', 'full_autonomous')),
        approved_dirs_json TEXT NOT NULL DEFAULT '[]',
        sensitive_approval_required INTEGER NOT NULL DEFAULT 1,
        emergency_hotkey TEXT NOT NULL DEFAULT 'Ctrl+Shift+F12',
        allow_all_user_dirs INTEGER NOT NULL DEFAULT 0,
        agent_auth_scope TEXT NOT NULL DEFAULT 'selected'
          CHECK (agent_auth_scope IN ('orchestrator_only', 'selected', 'all_agents')),
        terminal_enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      INSERT INTO computer_use_settings_new
        (id, mode, approved_dirs_json, sensitive_approval_required, emergency_hotkey, allow_all_user_dirs, agent_auth_scope, terminal_enabled, updated_at)
      SELECT
        id,
        CASE WHEN mode = 'autonomous' THEN 'full_autonomous' ELSE mode END,
        approved_dirs_json,
        sensitive_approval_required,
        emergency_hotkey,
        0,
        'selected',
        1,
        updated_at
      FROM computer_use_settings;

      DROP TABLE computer_use_settings;
      ALTER TABLE computer_use_settings_new RENAME TO computer_use_settings;

      CREATE TABLE computer_use_logs_new (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        task_id TEXT,
        tool_name TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('desk_mcp', 'local_fs', 'local_shell')),
        action_summary TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL
          CHECK (status IN ('attempted', 'executed', 'verified', 'blocked', 'error', 'cancelled')),
        verified INTEGER NOT NULL DEFAULT 0,
        result_summary TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      INSERT INTO computer_use_logs_new
        (id, agent_id, agent_name, task_id, tool_name, source, action_summary, args_json, status, verified, result_summary, error, created_at)
      SELECT
        id, agent_id, agent_name, NULL, tool_name, source, action_summary, args_json, status, verified, result_summary, error, created_at
      FROM computer_use_logs;

      DROP TABLE computer_use_logs;
      ALTER TABLE computer_use_logs_new RENAME TO computer_use_logs;
      CREATE INDEX IF NOT EXISTS idx_computer_use_logs_created
        ON computer_use_logs(created_at DESC);
    `,
  },
  {
    version: 11,
    name: '0011_emergency_stop_persistence',
    sql: `
      ALTER TABLE computer_use_settings ADD COLUMN emergency_stopped INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE computer_use_settings ADD COLUMN emergency_reason TEXT;
      ALTER TABLE computer_use_settings ADD COLUMN emergency_stopped_at TEXT;
    `,
  },
  {
    version: 12,
    name: '0012_phase2_runtime',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_tasks_plan ON tasks(plan_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_running_lease ON tasks(status, locked_until);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_correlation ON agent_messages(correlation_id);
      CREATE INDEX IF NOT EXISTS idx_computer_use_logs_agent_task ON computer_use_logs(agent_id, task_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS agent_memory_fts USING fts5(
        memory_id UNINDEXED,
        content,
        category,
        scope
      );

      DELETE FROM agent_memory_fts;
      INSERT INTO agent_memory_fts (memory_id, content, category, scope)
      SELECT id, content, COALESCE(category, 'global'), COALESCE(scope, 'global')
      FROM agent_memory_entries;

      CREATE TRIGGER IF NOT EXISTS trg_agent_memory_fts_ai AFTER INSERT ON agent_memory_entries BEGIN
        INSERT INTO agent_memory_fts (memory_id, content, category, scope)
        VALUES (NEW.id, NEW.content, COALESCE(NEW.category, 'global'), COALESCE(NEW.scope, 'global'));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_agent_memory_fts_au AFTER UPDATE OF content, category, scope ON agent_memory_entries BEGIN
        DELETE FROM agent_memory_fts WHERE memory_id = OLD.id;
        INSERT INTO agent_memory_fts (memory_id, content, category, scope)
        VALUES (NEW.id, NEW.content, COALESCE(NEW.category, 'global'), COALESCE(NEW.scope, 'global'));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_agent_memory_fts_ad AFTER DELETE ON agent_memory_entries BEGIN
        DELETE FROM agent_memory_fts WHERE memory_id = OLD.id;
      END;

      CREATE TABLE IF NOT EXISTS proactive_rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_id TEXT NOT NULL,
        hit_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_proactive_rate_limits_trigger ON proactive_rate_limits(trigger_id, hit_ms);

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
        estimated_cost_usd REAL,
        cost_is_estimated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_ledger_created ON usage_ledger(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_ledger_agent ON usage_ledger(agent_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_ledger_task ON usage_ledger(task_id);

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
      CREATE INDEX IF NOT EXISTS idx_long_term_goals_status ON long_term_goals(status, updated_at DESC);
    `,
  },
  {
    version: 13,
    name: '0013_cooperative_desktop_control',
    sql: `
      ALTER TABLE computer_use_settings ADD COLUMN desktop_control_mode TEXT NOT NULL DEFAULT 'cooperative';
      ALTER TABLE computer_use_settings ADD COLUMN desktop_idle_threshold_ms INTEGER NOT NULL DEFAULT 2000;
    `,
  },
  {
    version: 14,
    name: '0014_task_observability_artifacts',
    sql: `
      ALTER TABLE task_artifacts ADD COLUMN uri TEXT;
      ALTER TABLE task_artifacts ADD COLUMN size_bytes INTEGER;
      ALTER TABLE task_artifacts ADD COLUMN verification_status TEXT;
      ALTER TABLE task_artifacts ADD COLUMN tool_name TEXT;
      CREATE INDEX IF NOT EXISTS idx_activity_events_task_seq ON activity_events(task_id, seq ASC);
    `,
  },
  {
    version: 15,
    name: '0015_media_vault_assets',
    sql: `
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'document', 'presentation', 'archive', 'other')),
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        relative_path TEXT NOT NULL,
        thumbnail_path TEXT,
        storage_provider TEXT NOT NULL DEFAULT 'local' CHECK (storage_provider IN ('local', 'supabase', 'r2')),
        pinned INTEGER NOT NULL DEFAULT 0,
        prompt TEXT,
        provider TEXT,
        agent_id TEXT,
        task_id TEXT,
        last_accessed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_media_assets_kind_created
        ON media_assets(kind, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_media_assets_size
        ON media_assets(size_bytes DESC);
    `,
  },
  {
    version: 16,
    name: '0016_learning_studio',
    sql: `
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
        deck_id TEXT NOT NULL,
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        hint TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        reps INTEGER NOT NULL DEFAULT 0,
        interval_days REAL NOT NULL DEFAULT 0,
        ease_factor REAL NOT NULL DEFAULT 2.5,
        lapses INTEGER NOT NULL DEFAULT 0,
        due_at TEXT NOT NULL,
        last_reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (deck_id) REFERENCES learning_decks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_learning_cards_deck_due
        ON learning_cards(deck_id, due_at ASC);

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
        quiz_id TEXT NOT NULL,
        answers_json TEXT NOT NULL DEFAULT '{}',
        score REAL NOT NULL DEFAULT 0,
        max_score REAL NOT NULL DEFAULT 0,
        weak_topics_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (quiz_id) REFERENCES learning_quizzes(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_learning_quiz_attempts_quiz
        ON learning_quiz_attempts(quiz_id, created_at DESC);
    `,
  },
  {
    version: 17,
    name: '0017_connectors_and_custom_skills',
    sql: `
      CREATE TABLE IF NOT EXISTS connectors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK (kind IN ('mcp_stdio', 'mcp_http', 'rest_api')),
        enabled INTEGER NOT NULL DEFAULT 1,
        config_json TEXT NOT NULL DEFAULT '{}',
        secret_keys_json TEXT NOT NULL DEFAULT '[]',
        require_approval INTEGER NOT NULL DEFAULT 1,
        allowed_agents_json TEXT NOT NULL DEFAULT '[]',
        tools_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'error', 'disabled')),
        last_error TEXT,
        last_connected_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        command TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tools_json TEXT NOT NULL DEFAULT '[]',
        instructions TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 18,
    name: '0018_workflow_templates',
    sql: `
      CREATE TABLE IF NOT EXISTS workflow_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        variables_json TEXT NOT NULL DEFAULT '[]',
        steps_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_plan_id TEXT,
        last_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 19,
    name: '0019_proactive_pulse_v2',
    sql: `
      CREATE TABLE IF NOT EXISTS proactive_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'shadow' CHECK (mode IN ('off', 'shadow', 'balanced', 'high')),
        daily_limit INTEGER NOT NULL DEFAULT 3,
        quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
        quiet_hours_end TEXT NOT NULL DEFAULT '08:00',
        min_confidence REAL NOT NULL DEFAULT 0.75,
        muted_kinds_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_analyzer_cursors (
        agent_id TEXT PRIMARY KEY,
        last_analyzed_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_signals (
        id TEXT PRIMARY KEY,
        source_agent_id TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('chat', 'connector', 'task', 'learning')),
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        confidence REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'consumed', 'dismissed')),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_proactive_signals_status
        ON proactive_signals(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS proactive_proposals (
        id TEXT PRIMARY KEY,
        sender_agent_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        proposed_action_type TEXT NOT NULL CHECK (proposed_action_type IN ('create_skill', 'create_workflow', 'update_memory', 'run_task', 'reply_draft', 'broll_suggestion', 'info')),
        proposed_payload_json TEXT NOT NULL DEFAULT '{}',
        signal_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed', 'snoozed')),
        feedback_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_proactive_proposals_status
        ON proactive_proposals(status, created_at DESC);
    `,
  },
  {
    version: 20,
    name: '0020_workflow_graph_json',
    sql: `
      ALTER TABLE workflow_templates ADD COLUMN graph_json TEXT;
    `,
  },
  {
    version: 21,
    name: '0021_workflows',
    sql: `
      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        revision_hash TEXT NOT NULL,
        nodes_json TEXT NOT NULL DEFAULT '[]',
        connections_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        status TEXT NOT NULL,
        current_node_id TEXT,
        node_states_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_id
        ON workflow_runs(workflow_id, created_at DESC);
    `,
  },
  {
    version: 22,
    name: '0022_workspaces_approvals_revisions',
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'folder',
        color TEXT NOT NULL DEFAULT '#3B82F6',
        default_dir TEXT,
        default_notebook_id TEXT,
        favorite_bot_ids_json TEXT NOT NULL DEFAULT '[]',
        memory_tag TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        cost_label TEXT,
        source_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
        edited_payload_json TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS workflow_revisions (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        revision_hash TEXT NOT NULL,
        nodes_json TEXT NOT NULL DEFAULT '[]',
        connections_json TEXT NOT NULL DEFAULT '[]',
        summary TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL,
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_revisions_wf
        ON workflow_revisions(workflow_id, version DESC);
    `,
  },
  {
    version: 23,
    name: '0023_study_guides',
    sql: `
      CREATE TABLE IF NOT EXISTS learning_study_guides (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        markdown TEXT NOT NULL,
        source_quiz_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_learning_study_guides_updated
        ON learning_study_guides(updated_at DESC);
    `,
  },
];
