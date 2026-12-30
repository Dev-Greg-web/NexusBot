import type { Migration } from './migrationSql.ts';

export const PERSISTENT_MISSIONS_MIGRATION: Migration = {
  version: 24,
  name: '0024_persistent_missions',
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
};

export const PERSISTENT_MISSIONS_AUTONOMOUS_MIGRATION: Migration = {
  version: 25,
  name: '0025_persistent_missions_autonomous',
  sql: `
    ALTER TABLE persistent_missions ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'autonomous';
    ALTER TABLE persistent_missions ADD COLUMN workspace_branch TEXT;
    ALTER TABLE persistent_missions ADD COLUMN report_asset_id TEXT;
  `,
};
