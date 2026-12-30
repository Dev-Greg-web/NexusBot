import { describe, expect, it } from 'vitest';
import { ALL_STARTER_BOT_IDS } from '../../modules/agents/starterBots.ts';
import type { PgPoolLike } from '../../shared/database/cloud/pgPool.ts';
import { seedCloudStarterDataIfEmpty } from '../../shared/database/cloud/pgStarterSeed.ts';

function createMockPgPool(initialCounts: { agents: number; workflows: number }) {
  const insertedAgentIds = new Set<string>();
  const insertedConfigIds = new Set<string>();
  const insertedWorkflowIds = new Set<string>();
  const pool: PgPoolLike = {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
      if (sql.includes('COUNT(*)::int AS cnt FROM agents')) {
        return { rows: [{ cnt: initialCounts.agents + insertedAgentIds.size }] as T[] };
      }
      if (sql.includes('COUNT(*)::int AS cnt FROM workflows')) {
        return { rows: [{ cnt: initialCounts.workflows + insertedWorkflowIds.size }] as T[] };
      }
      if (sql.includes('INSERT INTO agents')) {
        insertedAgentIds.add(String(params?.[0]));
        return { rows: [] as T[] };
      }
      if (sql.includes('INSERT INTO agent_configs')) {
        insertedConfigIds.add(String(params?.[0]));
        return { rows: [] as T[] };
      }
      if (sql.includes('INSERT INTO workflows')) {
        insertedWorkflowIds.add(String(params?.[0]));
        return { rows: [] as T[] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  return { pool, insertedAgentIds, insertedConfigIds, insertedWorkflowIds };
}

describe('seedCloudStarterDataIfEmpty', () => {
  it('seeds starter bots (with aiConfig) and a starter workflow when Postgres tables are empty', async () => {
    const mock = createMockPgPool({ agents: 0, workflows: 0 });
    const first = await seedCloudStarterDataIfEmpty(mock.pool);
    expect(first.seededAgents).toBe(ALL_STARTER_BOT_IDS.length + 1); // + workflow-architect
    expect(first.seededWorkflows).toBe(1);
    expect(mock.insertedAgentIds.has('nexus-orchestrator')).toBe(true);
    expect(mock.insertedConfigIds.has('nexus-orchestrator')).toBe(true);
    expect(mock.insertedWorkflowIds.has('starter-workflow')).toBe(true);

    // Second run must be idempotent (no overwrites / re-inserts)
    const second = await seedCloudStarterDataIfEmpty(mock.pool);
    expect(second).toEqual({ seededAgents: 0, seededWorkflows: 0 });
  });

  it('does not insert anything when agents and workflows already exist', async () => {
    const mock = createMockPgPool({ agents: 3, workflows: 2 });
    const res = await seedCloudStarterDataIfEmpty(mock.pool);
    expect(res).toEqual({ seededAgents: 0, seededWorkflows: 0 });
    expect(mock.insertedAgentIds.size).toBe(0);
    expect(mock.insertedWorkflowIds.size).toBe(0);
  });
});
