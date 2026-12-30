import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-msg-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const agents = new SqliteAgentRepository(db);
  agents.create({ id: 'b1', name: 'Bot 1' });
  agents.create({ id: 'b2', name: 'Bot 2' });
  return { msgRepo: new SqliteMessageRepository(db) };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('SqliteMessageRepository', () => {
  it('appends messages in strict per-agent sequence order', () => {
    const { msgRepo } = setup();
    const m1 = msgRepo.append({ id: 'u1', agentId: 'b1', role: 'user', content: 'First', status: 'completed', createdAt: '2026-01-01T00:00:01Z' });
    const m2 = msgRepo.append({ id: 'a1', agentId: 'b1', role: 'assistant', content: 'Second', provider: 'gemini', modelId: 'gemini-2.5-flash', status: 'completed', createdAt: '2026-01-01T00:00:02Z' });
    const other = msgRepo.append({ id: 'u2', agentId: 'b2', role: 'user', content: 'Other bot', status: 'completed', createdAt: '2026-01-01T00:00:03Z' });

    expect(m1.seq).toBe(1);
    expect(m2.seq).toBe(2);
    expect(other.seq).toBe(1);
    expect(msgRepo.listByAgent('b1').map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(msgRepo.listByAgent('b2').map((m) => m.id)).toEqual(['u2']);
  });

  it('is idempotent when appending the same message id twice', () => {
    const { msgRepo } = setup();
    const first = msgRepo.append({ id: 'dup-1', agentId: 'b1', role: 'user', content: 'Hello', status: 'completed', createdAt: '2026-01-01T00:00:01Z' });
    const second = msgRepo.append({ id: 'dup-1', agentId: 'b1', role: 'user', content: 'Hello', status: 'completed', createdAt: '2026-01-01T00:00:01Z' });
    expect(second.seq).toBe(first.seq);
    expect(msgRepo.listByAgent('b1')).toHaveLength(1);
  });

  it('supports updating assistant message status and metadata', () => {
    const { msgRepo } = setup();
    msgRepo.append({ id: 'a-up', agentId: 'b1', role: 'assistant', content: 'partial', status: 'aborted', createdAt: '2026-01-01T00:00:01Z' });
    const updated = msgRepo.updateById('a-up', { content: 'final text', status: 'completed', provider: 'openrouter', modelId: 'openrouter/free' });
    expect(updated?.status).toBe('completed');
    expect(updated?.content).toBe('final text');
    expect(updated?.provider).toBe('openrouter');
  });

  it('rejects messages for non-existent agent (foreign key)', () => {
    const { msgRepo } = setup();
    expect(() =>
      msgRepo.append({ id: 'bad', agentId: 'missing-bot', role: 'user', content: 'hi', status: 'completed', createdAt: '2026-01-01T00:00:01Z' }),
    ).toThrow();
  });
});
