import type { PgMigration } from './migrationSqlPg.ts';

export const MIGRATIONS_PG_V4: PgMigration[] = [
  {
    version: 9,
    name: '0009_pg_chat_compaction',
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
  },
  {
    version: 10,
    name: '0010_pg_price_watchers',
    sql: `
      CREATE TABLE IF NOT EXISTS price_watchers (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        target_price DOUBLE PRECISION,
        currency TEXT NOT NULL DEFAULT 'PLN',
        last_price DOUBLE PRECISION,
        last_availability TEXT,
        last_hash TEXT,
        last_checked_at TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
    `,
  },
];
