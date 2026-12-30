import type { PgMigration } from './migrationSqlPg.ts';

export const MIGRATIONS_PG_V3: PgMigration[] = [
  {
    version: 6,
    name: '0006_pg_workflows_connectors_proactive_v2',
    sql: `
      CREATE TABLE IF NOT EXISTS connectors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        config_json TEXT NOT NULL DEFAULT '{}',
        secret_keys_json TEXT NOT NULL DEFAULT '[]',
        require_approval INTEGER NOT NULL DEFAULT 1,
        allowed_agents_json TEXT NOT NULL DEFAULT '[]',
        tools_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'disconnected',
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

      CREATE TABLE IF NOT EXISTS workflow_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        variables_json TEXT NOT NULL DEFAULT '[]',
        steps_json TEXT NOT NULL DEFAULT '[]',
        graph_json TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_plan_id TEXT,
        last_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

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
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        current_node_id TEXT,
        node_states_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_revisions (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        revision_hash TEXT NOT NULL,
        nodes_json TEXT NOT NULL DEFAULT '[]',
        connections_json TEXT NOT NULL DEFAULT '[]',
        summary TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'shadow',
        daily_limit INTEGER NOT NULL DEFAULT 3,
        quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
        quiet_hours_end TEXT NOT NULL DEFAULT '08:00',
        min_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.75,
        muted_kinds_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_analyzer_cursors (
        agent_id TEXT PRIMARY KEY,
        last_analyzed_seq BIGINT NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_signals (
        id TEXT PRIMARY KEY,
        source_agent_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        confidence DOUBLE PRECISION NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proactive_proposals (
        id TEXT PRIMARY KEY,
        sender_agent_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        proposed_action_type TEXT NOT NULL,
        proposed_payload_json TEXT NOT NULL DEFAULT '{}',
        signal_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        feedback_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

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
        status TEXT NOT NULL DEFAULT 'pending',
        edited_payload_json TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
    `,
  },
  {
    version: 7,
    name: '0007_pg_persistent_missions',
    sql: `
      CREATE TABLE IF NOT EXISTS persistent_missions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        goal_prompt TEXT NOT NULL,
        target_url TEXT,
        agent_id TEXT NOT NULL DEFAULT 'nexus-orchestrator',
        status TEXT NOT NULL DEFAULT 'running',
        interval_minutes INTEGER NOT NULL DEFAULT 15,
        ends_at TEXT NOT NULL,
        max_iterations INTEGER NOT NULL DEFAULT 32,
        token_budget INTEGER NOT NULL DEFAULT 50000,
        iteration_count INTEGER NOT NULL DEFAULT 0,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        safe_mode INTEGER NOT NULL DEFAULT 1,
        checkpoint_json TEXT NOT NULL DEFAULT '{}',
        last_run_at TEXT,
        next_run_at TEXT NOT NULL,
        final_report TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_persistent_missions_status_next
        ON persistent_missions(status, next_run_at);
    `,
  },
  {
    version: 8,
    name: '0008_pg_persistent_missions_autonomous',
    sql: `
      ALTER TABLE persistent_missions ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'autonomous';
      ALTER TABLE persistent_missions ADD COLUMN IF NOT EXISTS workspace_branch TEXT;
      ALTER TABLE persistent_missions ADD COLUMN IF NOT EXISTS report_asset_id TEXT;
    `,
  },
];
