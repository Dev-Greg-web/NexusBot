import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { canPersistAssistantMessage, markMessageDeleted, markThreadDeleted } from '../../apps/backend/routes/chatRouteHelpers.ts';
import { createRouteConfig } from '../../apps/backend/routes/chatRoutePrompt.ts';
import { ComputerToolTagStreamFilter } from '../../modules/computer-use/computerUseToolCalls.ts';

describe('AUDIT-003 & AUDIT-017: stream filter reset, abort+DELETE orphan guard, effort & maxTokens', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  afterEach(() => {
    closeDatabase();
  });

  it('AUDIT-003: ComputerToolTagStreamFilter.reset() cleanly discards prior hiding state', () => {
    const filter = new ComputerToolTagStreamFilter();
    expect(filter.push('prefix <computer_tool name="fs_read_file">{"a":1')).toBe('prefix ');
    filter.reset();
    expect(filter.push('fresh recovered text')).toBe('fresh recovered text');
    expect(filter.finish()).toEqual({ text: '', incompleteTag: false });
  });

  it('AUDIT-017: canPersistAssistantMessage blocks orphaned rows after DELETE', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const msgRepo = new SqliteMessageRepository(db);
    const agent = agentRepo.create({ name: 'RaceBot' });
    const chatKey = `${agent.id}::default`;
    const startedAtMs = Date.now();

    msgRepo.append({
      id: 'u-race-1',
      agentId: agent.id,
      chatKey,
      role: 'user',
      content: 'hi',
      status: 'completed',
      createdAt: new Date().toISOString(),
    });
    expect(canPersistAssistantMessage({ db, agentId: agent.id, chatKey, userMessageId: 'u-race-1', assistantMessageId: 'a-race-1', startedAtMs })).toBe(true);

    // Delete single message
    msgRepo.deleteById(agent.id, 'u-race-1');
    markMessageDeleted('u-race-1');
    expect(canPersistAssistantMessage({ db, agentId: agent.id, chatKey, userMessageId: 'u-race-1', assistantMessageId: 'a-race-1', startedAtMs })).toBe(false);

    // Delete whole thread
    markThreadDeleted(agent.id, chatKey);
    expect(canPersistAssistantMessage({ db, agentId: agent.id, chatKey, assistantMessageId: 'a-race-2', startedAtMs })).toBe(false);
  });

  it('AUDIT-017: createRouteConfig clamps maxTokens to [128, 65536] and preserves effort', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const agent = agentRepo.create({
      name: 'ConfigBot',
      aiConfig: {
        mode: 'manual',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.5, maxTokens: 16384 },
        effort: 'high',
      },
    });
    expect(agent.aiConfig.params.maxTokens).toBe(16384);
    expect(agent.aiConfig.effort).toBe('high');

    const tooLow = createRouteConfig({ params: { maxTokens: 5 } }, agent.id, agent.name, agent.aiConfig.primary, agent);
    expect(tooLow.params.maxTokens).toBe(128);
    expect(tooLow.params.effort).toBe('high');

    const tooHigh = createRouteConfig({ params: { maxTokens: 9999999 } }, agent.id, agent.name, agent.aiConfig.primary, agent);
    expect(tooHigh.params.maxTokens).toBe(65536);
  });
});
