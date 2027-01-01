import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ALL_PG_MIGRATIONS } from '../../shared/database/cloud/pgMigrations.ts';

const mockGetDatabase = vi.fn(() => {
  throw new Error('SQLite getDatabase() MUST NOT be called in Cloud PG mode!');
});

vi.mock('../../shared/database/db/connection.ts', () => ({
  getDatabase: () => mockGetDatabase(),
}));

const memState = {
  enabled: true,
  entries: [{ id: 'mem-1', content: 'Cloud fact', enabled: true, category: 'global', scope: 'global', sourceAgentId: 'user', relatedTaskId: null, importance: 8, version: 1, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' }],
  totalChars: 10,
  maxChars: 12000,
};

const proposalStore = new Map<string, Record<string, unknown>>();
const missionStore = new Map<string, Record<string, unknown>>();

const pgReposMock = {
  agents: { getById: vi.fn(async () => ({ id: 'nexus-orchestrator', name: 'Orchestrator', permissions: { readMemory: true, writeMemory: true } })) },
  memory: {
    isEnabled: vi.fn(async () => memState.enabled),
    setEnabled: vi.fn(async (en: boolean) => ({ ...memState, enabled: en })),
    getState: vi.fn(async () => memState),
    search: vi.fn(async (q: string) => memState.entries.filter((e) => e.content.toLowerCase().includes(q.toLowerCase()))),
    addEntry: vi.fn(async (content: string) => ({ ...memState.entries[0], id: 'mem-new', content })),
    updateEntry: vi.fn(async (id: string, patch: { content?: string }) => ({ ...memState.entries[0], id, content: patch.content ?? 'updated' })),
    deleteEntry: vi.fn(async () => true),
    clearAll: vi.fn(async () => 1),
    getRevisions: vi.fn(async () => []),
  },
  proactivePulse: {
    getSettings: vi.fn(async () => ({ mode: 'shadow', dailyLimit: 3, quietHoursStart: '22:00', quietHoursEnd: '08:00', minConfidence: 0.75, mutedKinds: [] })),
    updateSettings: vi.fn(async (patch: Record<string, unknown>) => ({ mode: 'active', dailyLimit: 5, ...patch })),
    listSignals: vi.fn(async () => []),
    listProposals: vi.fn(async () => [...proposalStore.values()]),
    acceptProposal: vi.fn(async (id: string) => {
      const p = proposalStore.get(id);
      if (!p) return { ok: false, error: 'Proposal not found.', status: 404 };
      if (p.proposedActionType === 'desktop_action') return { ok: false, error: 'unavailable_in_cloud', status: 503 };
      p.status = 'accepted';
      return { ok: true, proposal: p, status: 200 };
    }),
    dismissProposal: vi.fn(async (id: string, note?: string) => {
      const p = proposalStore.get(id);
      if (!p) return { ok: false, error: 'Proposal not found.' };
      p.status = 'dismissed';
      p.feedbackNote = note ?? null;
      return { ok: true, proposal: p };
    }),
  },
  proactiveEvents: {
    listEvents: vi.fn(async () => [{ id: 'ev-1', type: 'test' }]),
    listTriggers: vi.fn(async () => []),
    listSchedules: vi.fn(async () => []),
    listNotifications: vi.fn(async () => [{ id: 'ntf-1', title: 'Hello' }]),
    markNotificationRead: vi.fn(async () => true),
  },
  persistentMissions: {
    getById: vi.fn(async (id: string) => missionStore.get(id) ?? null),
    listDue: vi.fn(async () => [...missionStore.values()]),
    update: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      const cur = missionStore.get(id);
      if (!cur) return null;
      const next = { ...cur, ...patch };
      missionStore.set(id, next);
      return next;
    }),
    pauseAllActive: vi.fn(async () => 0),
  },
  mediaVault: { create: vi.fn(async () => ({ id: 'asset-pg-1' })) },
};

vi.mock('../../shared/database/cloud/cloudDatabase.ts', () => ({
  isCloudPostgresActive: () => true,
  getPgRepos: () => pgReposMock,
}));

function makeReq(url = '/'): IncomingMessage {
  return { url, headers: {} } as IncomingMessage;
}

function makeSender() {
  let status = 0;
  let payload: unknown = null;
  const sendJson = (_res: ServerResponse, s: number, p: unknown) => { status = s; payload = p; };
  return { sendJson, get: () => ({ status, payload: payload as Record<string, unknown> }) };
}

describe('Cloud Proactive OS (Neon PG, zero SQLite)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    proposalStore.clear();
    missionStore.clear();
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_DB_DRIVER = 'postgres';
  });

  afterEach(() => {
    delete process.env.NEXUS_RUNTIME_MODE;
    delete process.env.NEXUS_DB_DRIVER;
  });

  it('includes required memory, proactive, mission, and vault tables in PG migrations', () => {
    const allSql = ALL_PG_MIGRATIONS.map((m) => m.sql).join('\n');
    for (const table of [
      'agent_memory_entries', 'agent_memory_settings', 'agent_memory_revisions',
      'agent_private_memory', 'proactive_settings', 'proactive_proposals',
      'proactive_signals', 'persistent_missions', 'media_assets',
    ]) {
      expect(allSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
  });

  it('serves memoryRoutes CRUD & search via Neon PG without touching SQLite', async () => {
    const { handleMemoryRoutes } = await import('../../apps/backend/routes/memoryRoutes.ts');
    const s1 = makeSender();
    await handleMemoryRoutes('GET', '/api/memory', makeReq('/api/memory'), {} as ServerResponse, async () => ({}), s1.sendJson);
    expect(s1.get().status).toBe(200);
    expect((s1.get().payload.entries as unknown[]).length).toBe(1);

    const s2 = makeSender();
    await handleMemoryRoutes('POST', '/api/memory/entries', makeReq('/api/memory/entries'), {} as ServerResponse, async () => ({ content: 'PG memory entry' }), s2.sendJson);
    expect(s2.get().status).toBe(201);

    const s3 = makeSender();
    await handleMemoryRoutes('GET', '/api/memory/search', makeReq('/api/memory/search?q=cloud'), {} as ServerResponse, async () => ({}), s3.sendJson);
    expect(s3.get().status).toBe(200);
    expect((s3.get().payload.entries as unknown[]).length).toBe(1);

    expect(mockGetDatabase).not.toHaveBeenCalled();
  });

  it('serves proactivePulseRoutes and proactiveRoutes on Neon PG and blocks desktop actions', async () => {
    proposalStore.set('p1', { id: 'p1', status: 'pending', proposedActionType: 'create_task' });
    proposalStore.set('p2', { id: 'p2', status: 'pending', proposedActionType: 'desktop_action' });

    const { handleProactivePulseRoutes } = await import('../../apps/backend/routes/proactivePulseRoutes.ts');
    const { handleProactiveRoutes } = await import('../../apps/backend/routes/proactiveRoutes.ts');

    const sp = makeSender();
    await handleProactivePulseRoutes('GET', '/api/proactive/proposals', makeReq(), {} as ServerResponse, async () => ({}), sp.sendJson);
    expect(sp.get().status).toBe(200);
    expect((sp.get().payload.proposals as unknown[]).length).toBe(2);

    const sa = makeSender();
    await handleProactivePulseRoutes('POST', '/api/proactive/proposals/p1/accept', makeReq(), {} as ServerResponse, async () => ({}), sa.sendJson);
    expect(sa.get().status).toBe(200);

    const sb = makeSender();
    await handleProactivePulseRoutes('POST', '/api/proactive/proposals/p2/accept', makeReq(), {} as ServerResponse, async () => ({}), sb.sendJson);
    expect(sb.get().status).toBe(503);

    const se = makeSender();
    await handleProactiveRoutes('GET', '/api/events', makeReq(), {} as ServerResponse, async () => ({}), se.sendJson);
    expect(se.get().status).toBe(200);
    expect(mockGetDatabase).not.toHaveBeenCalled();
  });

  it('runs PERSISTENT mission tick on Neon PG without touching SQLite getDatabase()', async () => {
    missionStore.set('msn-pg-1', {
      id: 'msn-pg-1',
      title: 'Cloud Health Monitor',
      goalPrompt: 'Sprawdzaj stan usługi chmurowej',
      targetUrl: null,
      agentId: 'nexus-orchestrator',
      executionMode: 'monitor',
      workspaceBranch: null,
      reportAssetId: null,
      status: 'running',
      intervalMinutes: 15,
      endsAt: '2099-01-01T00:00:00Z',
      maxIterations: 10,
      tokenBudget: 50000,
      iterationCount: 0,
      tokensUsed: 0,
      safeMode: true,
      checkpoint: {},
      lastRunAt: null,
      nextRunAt: '2020-01-01T00:00:00Z',
      finalReport: null,
      createdAt: '2027-01-01T00:00:00Z',
      updatedAt: '2027-01-01T00:00:00Z',
    });

    const { runMissionSingleTick } = await import('../../modules/missions/persistentMissionRunner.ts');
    const updated = await runMissionSingleTick('msn-pg-1', new Date('2027-01-01T12:00:00Z'), async () => ({
      ok: true,
      summary: 'Cloud tick OK',
      tokensUsed: 25,
    }));

    expect(updated).not.toBeNull();
    expect(updated?.iterationCount).toBe(1);
    expect(updated?.tokensUsed).toBe(25);
    expect(mockGetDatabase).not.toHaveBeenCalled();
  });
});
