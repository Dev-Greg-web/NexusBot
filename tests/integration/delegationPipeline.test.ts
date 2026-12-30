import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { subscribeTaskEvents, type PersistedStreamEvent } from '../../shared/event-hub/eventHub.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { parseDelegateTags, stripDelegateTags } from '../../modules/agents/delegationParser.ts';
import { dispatchDelegations } from '../../modules/agents/delegationDispatcher.ts';
import { delegateToBot } from '../../modules/agents/botDelegation.ts';

function sseResponse(text: string, finishReason = 'stop'): Response {
  const payload = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function ensureTestBots() {
  const db = getDatabase();
  const repo = new SqliteAgentRepository(db);
  const ensure = (id: string, name: string, role: 'orchestrator' | 'specialist') => {
    const existing = repo.getById(id);
    if (existing) return existing;
    return repo.create({
      id, name, description: name, category: 'Engineering', icon: 'bot', color: 'azure', avatarColor: '#22d3ee',
      instructions: `You are ${name}.`, role, status: 'Ready', capabilities: ['general'], tools: [],
      permissions: { delegate: role === 'orchestrator' },
      aiConfig: {
        mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 4096 },
      },
    });
  };
  const orch = ensure('test-orch-del', 'Test Orchestrator', 'orchestrator');
  const atlas = ensure('test-atlas-code', 'Atlas Code', 'specialist');
  const veritas = ensure('test-veritas', 'Veritas', 'specialist');
  return { db, orch, atlas, veritas };
}

describe('delegationPipeline regression', () => {
  let tmpDir = '';
  let prevOrKey: string | undefined;
  let prevVault: string | undefined;
  let prevMaster: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nexus-it-del-'));
    initDatabase(join(tmpDir, 'nexus.db'));
    prevOrKey = process.env.OPENROUTER_API_KEY;
    prevVault = process.env.NEXUS_VAULT_PATH;
    prevMaster = process.env.NEXUS_MASTER_KEY_PATH;
    process.env.NEXUS_VAULT_PATH = join(tmpDir, '.secrets.enc.json');
    process.env.NEXUS_MASTER_KEY_PATH = join(tmpDir, '.master.key');
    process.env.OPENROUTER_API_KEY = 'sk-or-test-isolated';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (killSwitch.isStopped()) killSwitch.release();
    closeDatabase();
    if (prevOrKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOrKey;
    if (prevVault === undefined) delete process.env.NEXUS_VAULT_PATH;
    else process.env.NEXUS_VAULT_PATH = prevVault;
    if (prevMaster === undefined) delete process.env.NEXUS_MASTER_KEY_PATH;
    else process.env.NEXUS_MASTER_KEY_PATH = prevMaster;
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = '';
  });

  it('parses paired and self-closing delegate tags, masks code blocks, and deduplicates', () => {
    const text = [
      '```xml',
      '<delegate to="fake-bot" task="ignore me" />',
      '```',
      '<delegate task="Check code" to="bot-atlas-code" />',
      '<delegate to="bot-veritas" task="Verify facts"></delegate>',
      '<delegate to="bot-atlas-code" task="Check code" />',
    ].join('\n');
    const tags = parseDelegateTags(text);
    expect(tags).toHaveLength(2);
    expect(tags[0].targetBotId).toBe('bot-atlas-code');
    expect(tags[1].targetBotId).toBe('bot-veritas');
    expect(stripDelegateTags('Intro\n<delegate to="bot-veritas" task="Verify" />\nOutro')).toBe('Intro\n\nOutro');
  });

  it('emits full delegation.* lifecycle for two parallel agents and handles deduplication', async () => {
    const { db, orch } = ensureTestBots();
    const events: PersistedStreamEvent[] = [];
    const unsub = subscribeTaskEvents((ev) => {
      if (ev.type.startsWith('delegation.')) events.push(ev);
    });
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      const userText = String(body?.messages?.at(-1)?.content ?? '');
      return sseResponse(userText.includes('Verify') ? 'Veritas verified.' : 'Atlas coded.');
    }));

    try {
      const executedKeys = new Set<string>();
      const tags = parseDelegateTags(
        '<delegate to="test-atlas-code" task="Build module" /><delegate to="test-veritas" task="Verify sources" />',
      );
      const batch = await dispatchDelegations({
        db, fromBot: orch, tags, parentContext: 'Parent user request', executedKeys,
      });
      expect(batch.succeeded).toHaveLength(2);
      expect(batch.allFailed).toBe(false);
      expect(batch.partialFailure).toBe(false);

      const second = await dispatchDelegations({ db, fromBot: orch, tags, executedKeys });
      expect(second.records).toHaveLength(0);

      const types = new Set(events.map((e) => e.type));
      expect(types.has('delegation.requested')).toBe(true);
      expect(types.has('delegation.dispatched')).toBe(true);
      expect(types.has('delegation.started')).toBe(true);
      expect(types.has('delegation.completed')).toBe(true);
    } finally {
      unsub();
    }
  });

  it('reports PARTIALLY_COMPLETED when one agent succeeds and another fails', async () => {
    const { db, orch } = ensureTestBots();
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      const userText = String(body?.messages?.at(-1)?.content ?? '');
      if (userText.includes('Fail me')) {
        return new Response('Upstream error', { status: 500 });
      }
      return sseResponse('Atlas OK.');
    }));

    const tags = parseDelegateTags(
      '<delegate to="test-atlas-code" task="Succeed task" /><delegate to="test-veritas" task="Fail me" />',
    );
    const batch = await dispatchDelegations({ db, fromBot: orch, tags });
    expect(batch.succeeded).toHaveLength(1);
    expect(batch.failed).toHaveLength(1);
    expect(batch.partialFailure).toBe(true);
    expect(batch.statusNote).toContain('PARTIALLY_COMPLETED');
  });

  it('respects timeout, abort signal, and emergency stop', async () => {
    const { db, orch } = ensureTestBots();

    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
      });
    }));

    const timedOut = await delegateToBot({
      db, fromBot: orch, targetIdentifier: 'test-atlas-code', task: 'Hang forever', timeoutMs: 120,
    });
    expect(timedOut.status).toBe('error');
    expect(timedOut.error).toMatch(/TIMEOUT|Aborted/i);

    const controller = new AbortController();
    controller.abort();
    const aborted = await delegateToBot({
      db, fromBot: orch, targetIdentifier: 'test-atlas-code', task: 'Already aborted', signal: controller.signal,
    });
    expect(aborted.status).toBe('error');
    expect(aborted.outcome).toBe('CANCELLED');

    killSwitch.activate('test stop');
    const stopped = await delegateToBot({
      db, fromBot: orch, targetIdentifier: 'test-atlas-code', task: 'Blocked by kill switch',
    });
    expect(stopped.status).toBe('error');
    expect(stopped.outcome).toBe('CANCELLED');
  });
});
