import type { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, type Migration } from './migrationSql.ts';
import { MIGRATIONS_V2 } from './migrationSqlV2.ts';
import {
  PERSISTENT_MISSIONS_AUTONOMOUS_MIGRATION,
  PERSISTENT_MISSIONS_MIGRATION,
} from './migrationPersistentMissions.ts';
import { CHAT_COMPACTION_MIGRATION } from './migrationCompaction.ts';
import { PRICE_WATCHERS_MIGRATION } from './migrationPriceWatchers.ts';

export { MIGRATIONS, type Migration };

const ALL_MIGRATIONS: Migration[] = [
  ...MIGRATIONS,
  ...MIGRATIONS_V2,
  PERSISTENT_MISSIONS_MIGRATION,
  PERSISTENT_MISSIONS_AUTONOMOUS_MIGRATION,
  CHAT_COMPACTION_MIGRATION,
  PRICE_WATCHERS_MIGRATION,
];

export interface AppliedMigration {
  version: number;
  name: string;
  applied_at: string;
}

function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

export function runMigrations(db: DatabaseSync): number {
  ensureMigrationsTable(db);
  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all() as { version: number }[];
  const applied = new Set(appliedRows.map((r) => r.version));

  const sorted = [...ALL_MIGRATIONS].sort((a, b) => a.version - b.version);
  for (const migration of sorted) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      throw new Error(
        `Migration ${migration.version} (${migration.name}) failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  return getSchemaVersion(db);
}

export function getSchemaVersion(db: DatabaseSync): number {
  ensureMigrationsTable(db);
  const row = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
    .get() as { version: number } | undefined;
  return Number(row?.version ?? 0);
}

export function listAppliedMigrations(db: DatabaseSync): AppliedMigration[] {
  ensureMigrationsTable(db);
  return db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all() as unknown as AppliedMigration[];
}
