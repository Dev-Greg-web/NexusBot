import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_PG_MIGRATIONS, runCloudMigrationsIfNeeded } from '../../shared/database/cloud/pgMigrations.ts';
import { _setPoolForTest, buildPgPoolConfig, type PgPoolLike } from '../../shared/database/cloud/pgPool.ts';
import { PgAgentRepository } from '../../shared/database/cloud/pgCoreRepos.ts';
import { PgMediaVaultRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';

function createMockPool() {
  const executed: Array<{ text: string; values?: unknown[] }> = [];
  const appliedVersions = new Set<number>();

  const pool: PgPoolLike = {
    async query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>> {
      executed.push({ text, values });
      if (text.includes('SELECT version FROM schema_migrations')) {
        const rows = Array.from(appliedVersions).sort((a, b) => a - b).map((version) => ({ version }));
        return { rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] } as unknown as QueryResult<R>;
      }
      if (text.includes('COALESCE(MAX(version), 0)')) {
        const max = appliedVersions.size > 0 ? Math.max(...appliedVersions) : 0;
        return { rows: [{ version: max }], rowCount: 1, command: 'SELECT', oid: 0, fields: [] } as unknown as QueryResult<R>;
      }
      if (text.includes('INSERT INTO schema_migrations')) {
        appliedVersions.add(Number(values?.[0]));
        return { rows: [], rowCount: 1, command: 'INSERT', oid: 0, fields: [] } as unknown as QueryResult<R>;
      }
      if (text.includes('FROM media_assets GROUP BY kind')) {
        return {
          rows: [{ kind: 'document', cnt: '2', total: '2048' }],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        } as unknown as QueryResult<R>;
      }
      if (text.includes('FROM agents a')) {
        return {
          rows: [{
            id: 'bot-1',
            name: 'Cloud Bot',
            description: 'Test',
            category: 'General',
            icon: 'cloud',
            color: 'blue',
            status: 'Ready',
            pinned: 0,
            role: 'specialist',
            proactive: 1,
            is_system: 0,
            capabilities_json: '[]',
            tools_json: '[]',
            permissions_json: '{}',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
            instructions: 'Help',
            router_mode: 'auto_fallback',
            primary_provider: 'gemini',
            primary_model_id: 'gemini-2.5-flash',
            fallbacks_json: '[]',
            free_pool_ids_json: '[]',
            use_openrouter_free_auto: 0,
            temperature: 0.5,
            max_tokens: 1024,
          }],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        } as unknown as QueryResult<R>;
      }
      return { rows: [], rowCount: 0, command: 'OK', oid: 0, fields: [] } as unknown as QueryResult<R>;
    },
    async end() {},
  };

  return { pool, executed, appliedVersions };
}

afterEach(() => {
  _setPoolForTest(null);
});

describe('Neon PostgreSQL schema, migrations & repositories', () => {
  it('defines strictly monotonic, unique, idempotent migrations covering all required tables', () => {
    const versions = ALL_PG_MIGRATIONS.map((m) => m.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (let i = 1; i < versions.length; i++) {
      expect(versions[i]).toBeGreaterThan(versions[i - 1]);
    }

    const fullSql = ALL_PG_MIGRATIONS.map((m) => m.sql).join('\n');
    const requiredTables = [
      'agents', 'agent_configs', 'chat_messages', 'router_cooldowns', 'tasks',
      'task_runs', 'task_artifacts', 'activity_events', 'schedules',
      'agent_memory_entries', 'usage_ledger', 'media_assets',
      'learning_study_guides', 'workflows', 'workflow_runs', 'proactive_signals',
      'proactive_proposals',
    ];
    for (const table of requiredTables) {
      expect(fullSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(fullSql).toMatch(/until_ms\s+BIGINT/);
    expect(fullSql).toMatch(/size_bytes\s+BIGINT/);
    expect(fullSql).toMatch(/available_at\s+BIGINT/);
    expect(fullSql).toContain('CREATE TABLE IF NOT EXISTS persistent_missions');
    expect(fullSql).toContain('ADD COLUMN IF NOT EXISTS execution_mode');
    expect(fullSql).toContain('ADD COLUMN IF NOT EXISTS workspace_branch');
    expect(fullSql).toContain('ADD COLUMN IF NOT EXISTS report_asset_id');
  });

  it('builds Neon-compatible SSL pool config with bounded pool size', () => {
    const cfg = buildPgPoolConfig({
      DATABASE_URL: 'postgresql://user:pass@ep-cool.neon.tech/neondb?sslmode=require',
    });
    expect(cfg.max).toBe(5);
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
    expect(cfg.connectionString).toContain('neon.tech');
  });

  it('runs cloud migrations idempotently', async () => {
    const { pool, executed } = createMockPool();
    const first = await runCloudMigrationsIfNeeded(pool);
    expect(first.applied.length).toBe(ALL_PG_MIGRATIONS.length);
    expect(first.schemaVersion).toBe(Math.max(...ALL_PG_MIGRATIONS.map((m) => m.version)));

    const prevCount = executed.length;
    const second = await runCloudMigrationsIfNeeded(pool);
    expect(second.applied).toEqual([]);
    expect(executed.length).toBeGreaterThan(prevCount);
  });

  it('queries Postgres repositories asynchronously using parameterized SQL', async () => {
    const { pool, executed } = createMockPool();
    _setPoolForTest(pool);

    const agents = await new PgAgentRepository().list();
    expect(agents).toHaveLength(1);
    expect(agents[0].name).toBe('Cloud Bot');
    expect(agents[0].aiConfig.primary?.provider).toBe('gemini');

    const quota = await new PgMediaVaultRepository().getQuotaSnapshot(10_240);
    expect(quota.usedBytes).toBe(2048);
    expect(quota.assetCount).toBe(2);
    expect(quota.byKind.document).toBe(2048);
    expect(executed.some((q) => q.text.includes('media_assets'))).toBe(true);
  });
});
