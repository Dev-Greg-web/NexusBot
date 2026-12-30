import { describe, expect, it, vi } from 'vitest';
import type { Bot } from '../types/bot';
import { reconcileRemoteAndLocalBots } from '../utils/botMigration';

function makeBot(id: string, name: string, extra?: Partial<Bot>): Bot {
  return {
    id,
    name,
    description: '',
    category: 'General',
    icon: 'cloud',
    color: 'cloud-white',
    avatarColor: '#E8ECF2',
    instructions: '',
    status: 'Ready',
    pinned: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extra,
  };
}

const ORCHESTRATOR = makeBot('nexus-orchestrator', 'NEXUS Orchestrator', {
  isSystem: true,
  role: 'system_orchestrator',
  pinned: true,
});

describe('AUDIT-015: localStorage bot migration safety & idempotency', () => {
  it('imports user bots even when SQLite is already seeded with nexus-orchestrator', async () => {
    let migrated = false;
    const userBot = makeBot('bot-user-1', 'My Custom Bot');
    const importLocalStorage = vi.fn(async ({ bots }: { bots: Bot[] }) => ({
      agents: [ORCHESTRATOR, ...bots],
    }));

    const result = await reconcileRemoteAndLocalBots({
      fetchAgents: async () => [ORCHESTRATOR],
      importLocalStorage,
      loadLocalBots: () => [userBot],
      hasStoredLocalBots: () => true,
      isMigrated: () => migrated,
      markMigrated: () => { migrated = true; },
    });

    expect(importLocalStorage).toHaveBeenCalledTimes(1);
    expect(importLocalStorage).toHaveBeenCalledWith({ bots: [userBot] });
    expect(result.map((b) => b.id)).toEqual(['nexus-orchestrator', 'bot-user-1']);
    expect(migrated).toBe(true);
  });

  it('does not resurrect bots deleted from SQLite after migration completed', async () => {
    const importLocalStorage = vi.fn(async ({ bots }: { bots: Bot[] }) => ({ agents: [ORCHESTRATOR, ...bots] }));
    const result = await reconcileRemoteAndLocalBots({
      fetchAgents: async () => [ORCHESTRATOR],
      importLocalStorage,
      loadLocalBots: () => [makeBot('bot-deleted', 'Deleted Bot')],
      hasStoredLocalBots: () => true,
      isMigrated: () => true,
      markMigrated: vi.fn(),
    });

    expect(importLocalStorage).not.toHaveBeenCalled();
    expect(result).toEqual([ORCHESTRATOR]);
  });

  it('does not mark migrated when import fails mid-way so next startup retries cleanly', async () => {
    let migrated = false;
    const userBot = makeBot('bot-user-2', 'Important Bot');
    const importLocalStorage = vi.fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockResolvedValueOnce({ agents: [ORCHESTRATOR, userBot] });

    await expect(reconcileRemoteAndLocalBots({
      fetchAgents: async () => [ORCHESTRATOR],
      importLocalStorage,
      loadLocalBots: () => [userBot],
      hasStoredLocalBots: () => true,
      isMigrated: () => migrated,
      markMigrated: () => { migrated = true; },
    })).rejects.toThrow('SQLITE_BUSY');
    expect(migrated).toBe(false);

    const retry = await reconcileRemoteAndLocalBots({
      fetchAgents: async () => [ORCHESTRATOR],
      importLocalStorage,
      loadLocalBots: () => [userBot],
      hasStoredLocalBots: () => true,
      isMigrated: () => migrated,
      markMigrated: () => { migrated = true; },
    });
    expect(retry.map((b) => b.id)).toEqual(['nexus-orchestrator', 'bot-user-2']);
    expect(migrated).toBe(true);
  });

  it('imports only missing bots without duplicating existing remote bots', async () => {
    let migrated = false;
    const existing = makeBot('bot-existing', 'Existing Remote');
    const missing = makeBot('bot-missing', 'Missing Local');
    const importLocalStorage = vi.fn(async ({ bots }: { bots: Bot[] }) => ({
      agents: [ORCHESTRATOR, existing, ...bots],
    }));

    const result = await reconcileRemoteAndLocalBots({
      fetchAgents: async () => [ORCHESTRATOR, existing],
      importLocalStorage,
      loadLocalBots: () => [existing, missing],
      hasStoredLocalBots: () => true,
      isMigrated: () => migrated,
      markMigrated: () => { migrated = true; },
    });

    expect(importLocalStorage).toHaveBeenCalledWith({ bots: [missing] });
    expect(result.map((b) => b.id)).toEqual(['nexus-orchestrator', 'bot-existing', 'bot-missing']);
    expect(migrated).toBe(true);
  });
});
