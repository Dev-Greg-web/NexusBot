import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-agents-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  return { db, repo: new SqliteAgentRepository(db), msgRepo: new SqliteMessageRepository(db) };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('SqliteAgentRepository', () => {
  it('creates, reads, updates, and deletes agents preserving aiConfig & effort', () => {
    const { repo } = setup();
    const created = repo.create({
      id: 'bot-alpha',
      name: 'Alpha',
      description: 'Coding bot',
      category: 'Coding',
      icon: 'star',
      color: 'azure',
      instructions: 'Be concise',
      aiConfig: {
        mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: ['meta-llama/llama-3.3-70b-instruct:free'],
        useOpenRouterFreeAuto: true,
        params: { temperature: 0.4, maxTokens: 4096 },
        effort: 'high',
      },
      pinned: true,
    });

    expect(created.id).toBe('bot-alpha');
    const fetched = repo.getById('bot-alpha');
    expect(fetched?.aiConfig.primary).toEqual({ provider: 'gemini', modelId: 'gemini-2.5-pro' });
    expect(fetched?.aiConfig.effort).toBe('high');
    expect(fetched?.aiConfig.params.maxTokens).toBe(4096);
    expect(fetched?.pinned).toBe(true);

    const updated = repo.update('bot-alpha', { name: 'Alpha v2', status: 'Paused' });
    expect(updated?.name).toBe('Alpha v2');
    expect(updated?.status).toBe('Paused');
    expect(updated?.aiConfig.effort).toBe('high');

    expect(repo.delete('bot-alpha')).toBe(true);
    expect(repo.getById('bot-alpha')).toBeNull();
    expect(repo.delete('bot-alpha')).toBe(false);
  });

  it('rejects agents with empty name', () => {
    const { repo } = setup();
    expect(() => repo.create({ name: '   ' })).toThrow('Agent name is required.');
  });

  it('cascades deletion to chat messages', () => {
    const { repo, msgRepo } = setup();
    repo.create({ id: 'bot-c', name: 'Cascade' });
    msgRepo.append({ id: 'm1', agentId: 'bot-c', role: 'user', content: 'hi', status: 'completed', createdAt: new Date().toISOString() });
    expect(msgRepo.listByAgent('bot-c')).toHaveLength(1);
    repo.delete('bot-c');
    expect(msgRepo.listByAgent('bot-c')).toHaveLength(0);
  });
});
