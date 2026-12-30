import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { deprioritizeWeakToolModels, isComplexToolTask, isWeakToolCallModel } from '../../modules/router/modelSuitability.ts';
import { withActiveModel } from '../../modules/computer-use/workflowContinuation.ts';
import { resolveCandidates, routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import { hasIncompleteComputerToolTag } from '../../modules/computer-use/computerUseToolCalls.ts';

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

describe('computerToolTruncation regression', () => {
  let tmpDir = '';
  let prevOrKey: string | undefined;
  let prevVault: string | undefined;
  let prevMaster: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nexus-it-trunc-'));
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

  it('deprioritizes weak micro-models for complex tool tasks without removing them', async () => {
    expect(isWeakToolCallModel('meta-llama/llama-3.2-3b-instruct')).toBe(true);
    expect(isWeakToolCallModel('openai/gpt-4o-mini')).toBe(false);
    expect(isComplexToolTask([{ role: 'user', content: 'Stwórz prezentację presentation_create' }])).toBe(true);

    const ordered = deprioritizeWeakToolModels([
      { provider: 'openrouter', modelId: 'meta-llama/llama-3.2-3b-instruct' },
      { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
    ]);
    expect(ordered.map((m) => m.modelId)).toEqual([
      'openai/gpt-4o-mini',
      'meta-llama/llama-3.2-3b-instruct',
    ]);

    const resolved = await resolveCandidates({
      mode: 'auto_fallback',
      primary: { provider: 'openrouter', modelId: 'meta-llama/llama-3.2-3b-instruct' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      messages: [{ role: 'user', content: 'Run presentation_create for Q4' }],
      preferCapableToolModels: true,
    }, 5);
    expect(resolved[0].modelId).toBe('openai/gpt-4o-mini');
    expect(resolved).toHaveLength(2);
  });

  it('withActiveModel never pins a weak fallback over a stronger primary', () => {
    const base = {
      botId: 'b1', botName: 'Bot', mode: 'auto_fallback' as const,
      primary: { provider: 'gemini' as const, modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter' as const, modelId: 'meta-llama/llama-3.2-3b-instruct' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 8192 },
    };
    const next = withActiveModel(base, 'openrouter', 'meta-llama/llama-3.2-3b-instruct');
    expect(next.primary?.modelId).toBe('gemini-2.5-flash');
  });

  it('continues truncated <computer_tool> output on length without discarding accumulated text', async () => {
    let callCount = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return sseResponse('<computer_tool name="fs_list_dir">{"path":"."', 'length');
      }
      return sseResponse('}</computer_tool>', 'stop');
    }));

    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'Bot', mode: 'manual',
      primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
      fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 1024 },
      messages: [{ role: 'user', content: 'List dir using fs_list_dir' }],
    }, (ev) => events.push(ev));

    const replaced = [...events].reverse().find((e) => e.type === 'delta' && e.replace);
    expect(replaced && replaced.type === 'delta' ? replaced.text : '').toContain('{"path":"."}');
    expect(hasIncompleteComputerToolTag(replaced && replaced.type === 'delta' ? replaced.text : '')).toBe(false);
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('falls back cleanly when a weak model truncates a tool tag', async () => {
    const seenModels: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      seenModels.push(String(body.model));
      if (String(body.model).includes('llama-3.2-3b')) {
        return sseResponse('<computer_tool name="fs_list_dir">{"path":', 'length');
      }
      return sseResponse('<computer_tool name="fs_list_dir">{"path":"."}</computer_tool>', 'stop');
    }));

    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'Bot', mode: 'manual',
      primary: { provider: 'openrouter', modelId: 'meta-llama/llama-3.2-3b-instruct' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 4096 },
      messages: [{ role: 'user', content: 'Simple list' }],
    }, (ev) => events.push(ev));

    expect(seenModels).toContain('openai/gpt-4o-mini');
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });
});
