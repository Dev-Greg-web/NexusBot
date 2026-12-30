import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-import-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  return { agents: new SqliteAgentRepository(db), messages: new SqliteMessageRepository(db) };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('LocalStorage Idempotent Import', () => {
  it('imports valid bots and messages, skips invalid entries, and is idempotent', () => {
    const { agents, messages } = setup();
    const payload = {
      bots: [
        { id: 'bot-1', name: 'Core', category: 'General', icon: 'cloud', color: 'cloud-white', status: 'Ready', pinned: true },
        { id: 'bot-2', name: 'Partial' },
        { name: 'Missing ID' },
        null,
      ],
      messagesByBot: {
        'bot-1': [
          { id: 'm1', role: 'user', content: 'Hi' },
          { id: 'm2', role: 'assistant', content: 'Hello!', provider: 'gemini', modelId: 'gemini-2.5-flash' },
          { id: '', role: 'user', content: 'bad' },
        ],
        'unknown-bot': [{ id: 'm3', role: 'user', content: 'orphan' }],
      },
    };

    const first = agents.importBatch(payload);
    expect(first.importedAgents).toBe(2);
    expect(first.skippedAgents).toBe(2);
    expect(first.importedMessages).toBe(2);
    expect(first.skippedMessages).toBe(2);
    expect(first.errors.length).toBeGreaterThanOrEqual(2);

    const second = agents.importBatch(payload);
    expect(second.importedAgents).toBe(0);
    expect(second.skippedAgents).toBe(4);
    expect(second.importedMessages).toBe(0);
    expect(agents.list().filter((a) => !a.isSystem)).toHaveLength(2);
    expect(messages.listByAgent('bot-1')).toHaveLength(2);
  });
});
