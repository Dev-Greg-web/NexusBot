import type { Migration } from './migrationSql.ts';

export const CHAT_COMPACTION_MIGRATION: Migration = {
  version: 26,
  name: '0026_chat_compaction',
  sql: `
    CREATE TABLE IF NOT EXISTS chat_compaction_checkpoints (
      chat_key TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      last_message_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      tokens_before INTEGER NOT NULL DEFAULT 0,
      tokens_after INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_compaction_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      auto_compact_enabled INTEGER NOT NULL DEFAULT 1,
      auto_compact_threshold_pct INTEGER NOT NULL DEFAULT 75,
      hard_token_limit INTEGER,
      updated_at TEXT NOT NULL
    );
  `,
};
