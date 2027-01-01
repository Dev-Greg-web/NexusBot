import { MIGRATIONS_PG, type PgMigration } from './migrationSqlPg.ts';
import { MIGRATIONS_PG_V2 } from './migrationSqlPgV2.ts';
import { MIGRATIONS_PG_V3 } from './migrationSqlPgV3.ts';
import { MIGRATIONS_PG_V4 } from './migrationSqlPgV4.ts';
import { getPostgresPool, type PgPoolLike } from './pgPool.ts';

export const ALL_PG_MIGRATIONS: PgMigration[] = [...MIGRATIONS_PG, ...MIGRATIONS_PG_V2, ...MIGRATIONS_PG_V3, ...MIGRATIONS_PG_V4];

async function ensurePgMigrationsTable(pool: PgPoolLike): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

export async function getPgSchemaVersion(pool: PgPoolLike = getPostgresPool()): Promise<number> {
  await ensurePgMigrationsTable(pool);
  const res = await pool.query<{ version: string | number }>(
    'SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations',
  );
  return Number(res.rows[0]?.version ?? 0);
}

export async function runCloudMigrationsIfNeeded(
  pool: PgPoolLike = getPostgresPool(),
): Promise<{ schemaVersion: number; applied: number[] }> {
  await ensurePgMigrationsTable(pool);
  const existing = await pool.query<{ version: string | number }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC',
  );
  const appliedSet = new Set(existing.rows.map((r) => Number(r.version)));
  const sorted = [...ALL_PG_MIGRATIONS].sort((a, b) => a.version - b.version);
  const applied: number[] = [];

  for (const migration of sorted) {
    if (appliedSet.has(migration.version)) continue;
    await pool.query('BEGIN');
    try {
      await pool.query(migration.sql);
      await pool.query(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING',
        [migration.version, migration.name, new Date().toISOString()],
      );
      await pool.query('COMMIT');
      applied.push(migration.version);
    } catch (err) {
      try {
        await pool.query('ROLLBACK');
      } catch {
        // Ignore rollback failure on aborted connection
      }
      throw new Error(
        `Postgres migration ${migration.version} (${migration.name}) failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return {
    schemaVersion: await getPgSchemaVersion(pool),
    applied,
  };
}
