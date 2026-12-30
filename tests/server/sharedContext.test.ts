import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { buildSharedWorkingContext } from '../../modules/memory/sharedContextBuilder.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

describe('sharedContextBuilder (Sprint 1)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-shared-ctx-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('includes recent messages from other agents in recent_24h mode', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const msgRepo = new SqliteMessageRepository(db);

    const agentA = agentRepo.create({ id: 'bot-a', name: 'Researcher' });
    const agentB = agentRepo.create({ id: 'bot-b', name: 'Writer' });

    msgRepo.append({
      id: 'm1',
      agentId: agentA.id,
      role: 'assistant',
      content: 'Found Q4 growth metrics: +24% YoY.',
      status: 'completed',
      createdAt: new Date().toISOString(),
    });

    const ctx = buildSharedWorkingContext({ db, agent: agentB });
    expect(ctx).not.toBeNull();
    expect(ctx).toContain('[SHARED WORKING CONTEXT');
    expect(ctx).toContain('Researcher');
    expect(ctx).toContain('+24% YoY');
  });

  it('returns null for isolated mode or readMemory: false', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const msgRepo = new SqliteMessageRepository(db);
    agentRepo.create({ id: 'bot-x', name: 'Sender' });
    msgRepo.append({
      id: 'm2',
      agentId: 'bot-x',
      role: 'user',
      content: 'Secret note',
      status: 'completed',
      createdAt: new Date().toISOString(),
    });

    const isolatedAgent = {
      id: 'bot-iso',
      name: 'Isolated',
      permissions: { sharedContextMode: 'isolated' } as unknown as Record<string, boolean>,
    } as AgentRecord;
    const noMemAgent = {
      id: 'bot-nomem',
      name: 'NoMem',
      permissions: { readMemory: false },
    } as AgentRecord;

    expect(buildSharedWorkingContext({ db, agent: isolatedAgent })).toBeNull();
    expect(buildSharedWorkingContext({ db, agent: noMemAgent })).toBeNull();
  });

  it('respects maxChars budget', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const msgRepo = new SqliteMessageRepository(db);
    const agentA = agentRepo.create({ id: 'bot-long-a', name: 'Alpha' });
    const agentB = agentRepo.create({ id: 'bot-long-b', name: 'Beta' });

    for (let i = 0; i < 10; i += 1) {
      msgRepo.append({
        id: `ml-${i}`,
        agentId: agentA.id,
        role: 'assistant',
        content: `Very long message number ${i} `.repeat(20),
        status: 'completed',
        createdAt: new Date().toISOString(),
      });
    }

    const ctx = buildSharedWorkingContext({ db, agent: agentB, maxChars: 350 });
    expect(ctx).not.toBeNull();
    expect(ctx!.length).toBeLessThanOrEqual(350);
  });
});
