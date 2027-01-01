import type { Migration } from './migrationSql.ts';

export const PRICE_WATCHERS_MIGRATION: Migration = {
  version: 27,
  name: '0027_price_watchers',
  sql: `
    CREATE TABLE IF NOT EXISTS price_watchers (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      target_price REAL,
      currency TEXT NOT NULL DEFAULT 'PLN',
      last_price REAL,
      last_availability TEXT,
      last_hash TEXT,
      last_checked_at TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `,
};
