import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computerToolCallFingerprint,
  hasIncompleteComputerToolTag,
  parseComputerToolCallsDetailed,
} from '../../modules/computer-use/computerUseToolCalls.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import * as secrets from '../../shared/security/secrets.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';
import { recoverIncompleteComputerTag } from '../../modules/computer-use/incompleteTagRecovery.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';

const fullPermissions = Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((p) => [p, true]));
const fullAgent: AgentRecord = {
  id: 'nexus-test-agent',
  name: 'Test Agent',
  description: 'Test',
  category: 'General',
  icon: 'cloud',
  color: 'indigo',
  avatarColor: '#6366f1',
  instructions: '',
  aiConfig: { mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.4, maxTokens: 4096 } },
  status: 'Ready',
  pinned: false,
  role: 'orchestrator',
  proactive: true,
  capabilities: [],
  tools: [],
  permissions: fullPermissions,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('routing separation: @computer-use vs Desktop Control', () => {
  it('1. selects Native Presentation Tool without unnecessary Desktop Control on @computer-use presentation prompt', () => {
    const plan = planToolRouting({
      text: '@computer-use zrób prezentację w PowerPointie z 10 slajdami na temat ChatGPT Dots',
      agent: fullAgent,
    });
    expect(plan.requiresPresentation).toBe(true);
    expect(plan.selectedToolIds).toContain('presentation');
    expect(plan.selectedToolIds).not.toContain('computer_use');
    expect(plan.requiresComputerUse).toBe(false);
  });

  it('2. selects Desktop Control for @computer-use tasks that genuinely require GUI interaction', () => {
    const plan = planToolRouting({
      text: '@computer-use Otwórz Notatnik i wpisz tekst testowy',
      agent: fullAgent,
    });
    expect(plan.requiresComputerUse).toBe(true);
    expect(plan.selectedToolIds).toContain('computer_use');
  });

  it('2b. selects Desktop Control when explicitly modifying an existing open PowerPoint slide', () => {
    const plan = planToolRouting({
      text: '@computer-use Otwórz PowerPoint i zmodyfikuj istniejący slajd',
      agent: fullAgent,
    });
    expect(plan.requiresComputerUse).toBe(true);
    expect(plan.selectedToolIds).toContain('computer_use');
  });
});

describe('parser: incomplete vs valid Computer Use tags', () => {
  it('3. rejects incomplete Computer Use tag safely and flags hasIncompleteComputerToolTag', () => {
    const truncated = 'Tworzę prezentację... <computer_tool name="presentation_create" args=\'{"outputPath":"C:/a.pptx","spec":{"title":"Dots"';
    expect(hasIncompleteComputerToolTag(truncated)).toBe(true);
    const parsed = parseComputerToolCallsDetailed(truncated, new Set(['presentation_create']));
    expect(parsed.hasToolSyntax).toBe(true);
    expect(parsed.calls).toEqual([]);
    expect(parsed.errors[0]).toBe('A Computer Use tag is incomplete.');
    expect(parsed.errorPosition).toBe(truncated.indexOf('<computer_tool'));
  });

  it('4. parses valid self-closing and paired Computer Use tags accurately', () => {
    const valid = '<computer_tool name="fs_read_file" args=\'{"path":"C:/tmp/a.txt"}\' />';
    expect(hasIncompleteComputerToolTag(valid)).toBe(false);
    const parsed = parseComputerToolCallsDetailed(valid, new Set(['fs_read_file']));
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls).toHaveLength(1);
    expect(parsed.calls[0].name).toBe('fs_read_file');
    expect(parsed.calls[0].args).toEqual({ path: 'C:/tmp/a.txt' });
  });

  it('parses a tag split across provider stream chunks only after the combined response is complete', () => {
    const parts = ['<computer_tool name="fs_read_file" args=\'', '{"path":"C:/a.txt"}', '\' />'];
    expect(parts.map((part) => parseComputerToolCallsDetailed(part).calls.length)).toEqual([0, 0, 0]);
    const parsed = parseComputerToolCallsDetailed(parts.join(''), new Set(['fs_read_file']));
    expect(parsed.calls).toEqual([{ name: 'fs_read_file', originalName: 'fs_read_file', args: { path: 'C:/a.txt' } }]);
  });

  it('keeps ordinary prose without tags out of malformed-call recovery', () => {
    const parsed = parseComputerToolCallsDetailed('I will prepare the presentation now.');
    expect(parsed.hasToolSyntax).toBe(false);
    expect(parsed.errors).toEqual([]);
  });

  it('accepts prose before a complete valid tool call and rejects incomplete JSON without execution', () => {
    const valid = parseComputerToolCallsDetailed('Starting now. <computer_tool name="fs_read_file" args=\'{"path":"a"}\' />', new Set(['fs_read_file']));
    const invalid = parseComputerToolCallsDetailed('<computer_tool name="fs_read_file" args=\'{"path":"a" />', new Set(['fs_read_file']));
    expect(valid.calls).toHaveLength(1);
    expect(invalid.calls).toHaveLength(0);
    expect(invalid.hasToolSyntax).toBe(true);
  });

  it('10. produces deterministic fingerprints to prevent re-executing completed tool calls', () => {
    const fpA = computerToolCallFingerprint('fs_read_file', { path: 'a.txt', encoding: 'utf8' });
    const fpB = computerToolCallFingerprint('fs_read_file', { encoding: 'utf8', path: 'a.txt' });
    expect(fpA).toBe(fpB);
  });
});

describe('bounded recovery for completed incomplete Computer Use tags', () => {
  beforeEach(() => {
    killSwitch.release();
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
  });
  afterEach(() => { resetHealthRanker(); vi.restoreAllMocks(); killSwitch.release(); });
  const routeConfig = {
    botId: 'b1', botName: 'B', mode: 'manual' as const,
    primary: { provider: 'gemini' as const, modelId: 'gemini-4-hydrogen' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
    params: { temperature: 0.2, maxTokens: 512 },
  };
  const raw = '<computer_tool name="fs_read_file" args=\'{"path":"C:/a.txt"';
  const parsed = parseComputerToolCallsDetailed(raw, new Set(['fs_read_file']));
  const base = { routeConfig, messages: [{ role: 'user' as const, content: 'read a file' }], rawText: raw, parsed, knownTools: new Set(['fs_read_file']), taskId: 'run-test', provider: 'gemini' as const, modelId: 'gemini-4-hydrogen', signal: new AbortController().signal };

  it('does not repair a length-limited response as an ordinary syntax error', async () => {
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs.at(-1)?.content).toContain('COMPUTER_USE_TAG_CONTINUATION');
      onDelta(',"x":1');
      return { finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true };
    });
    const result = await recoverIncompleteComputerTag({ ...base, finishReason: 'length' });
    expect(result.status).toBe('truncated');
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('repairs with the same active provider and accepts a valid tag once', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const valid = '<computer_tool name="fs_read_file" args=\'{"path":"C:/a.txt"} \' />';
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, model, _m, _p, onDelta) => {
      expect(model).toBe('gemini-4-hydrogen'); onDelta(valid); return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const result = await recoverIncompleteComputerTag({ ...base, finishReason: 'stop' });
    expect(result.status).toBe('repaired');
    expect(result.parsed.calls).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('stops after two failed repairs and never returns executable calls', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="fs_read_file" args=\'{"path":'); return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const result = await recoverIncompleteComputerTag({ ...base, finishReason: 'stop' });
    expect(result.status).toBe('failed');
    expect(result.attempts).toBe(2);
    expect(result.parsed.calls).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('keeps the active fallback provider and model for repair', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const activeConfig = { ...routeConfig, primary: { provider: 'openrouter' as const, modelId: 'openrouter/free' }, fallbacks: [{ provider: 'gemini' as const, modelId: 'm1' }] };
    const spy = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, model, _m, _p, onDelta) => {
      expect(model).toBe('openrouter/free');
      onDelta('<computer_tool name="fs_read_file" args=\'{"path":"C:/a.txt"} \' />');
      return { finishReason: 'stop', rawFinishReason: 'stop', truncated: false };
    });
    const result = await recoverIncompleteComputerTag({ ...base, routeConfig: activeConfig, provider: 'openrouter', modelId: 'openrouter/free', finishReason: 'stop' });
    expect(result.status).toBe('repaired');
    expect(result.provider).toBe('openrouter');
    expect(result.modelId).toBe('openrouter/free');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('passes a completed tag with malformed JSON to the existing INVALID_TOOL_ARGUMENTS recovery path', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="fs_read_file" args=\'{"path":}\' />');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const result = await recoverIncompleteComputerTag({ ...base, finishReason: 'stop' });
    expect(result.status).toBe('repaired');
    expect(result.parsed.errors[0]).toMatch(/not a valid JSON object/);
    expect(result.parsed.errorDetail).toBeTruthy();
    expect(result.attempts).toBe(1);
  });

  it('does not call the provider after Emergency Stop or cancellation', async () => {
    vi.spyOn(killSwitch, 'isStopped').mockReturnValue(true);
    const stopped = await recoverIncompleteComputerTag({ ...base, finishReason: 'stop' });
    expect(stopped.status).toBe('stopped');
    vi.restoreAllMocks();
    const controller = new AbortController(); controller.abort();
    const cancelled = await recoverIncompleteComputerTag({ ...base, signal: controller.signal, finishReason: 'stop' });
    expect(cancelled.status).toBe('stopped');
  });
});

describe('MAX_TOKENS handling, continuation & provider failure bounds', () => {
  beforeEach(() => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
  });
  afterEach(() => { resetHealthRanker(); vi.restoreAllMocks(); });

  it('5. continues ordinary text cleanly on MAX_TOKENS (bounded)', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const spy = vi.spyOn(streamers, 'streamGemini')
      .mockImplementationOnce(async (_k, _m, _msgs, _p, onDelta) => {
        onDelta('Part one ');
        return { finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true };
      })
      .mockImplementationOnce(async (_k, _m, _msgs, _p, onDelta) => {
        onDelta('part two.');
        return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
      });

    const events: RouterEvent[] = [];
    await routeChatStream(
      { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 1024 }, messages: [{ role: 'user', content: 'hi' }] },
      (e) => events.push(e),
    );
    expect(spy).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('Part one part two.');
  });

  it('6. performs exactly 1 compact retry then fails cleanly when MAX_TOKENS truncates a Computer Use tag', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="presentation_create" args=\'{"outputPath":"C:/a.pptx"');
      return { finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true };
    });

    const events: RouterEvent[] = [];
    await routeChatStream(
      { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 1024 }, messages: [{ role: 'user', content: 'make pptx' }] },
      (e) => events.push(e),
    );
    expect(spy).toHaveBeenCalledTimes(3);
    const errEv = events.find((e) => e.type === 'error');
    expect(errEv?.type === 'error' ? errEv.message : '').toContain('A Computer Use tag is incomplete');
    expect(errEv?.type === 'error' ? errEv.message : '').toContain('MAX_TOKENS');
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('7. fails cleanly on repeated provider errors without infinite retries', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const spy = vi.spyOn(streamers, 'streamGemini').mockRejectedValue(new streamers.ProviderCallError('Service down (503)', true, 503));

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'm1' },
        fallbacks: [{ provider: 'gemini', modelId: 'm2' }, { provider: 'gemini', modelId: 'm3' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.3, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'hi' }],
      },
      (e) => events.push(e),
    );
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });

  it('uses only configured fallback after an empty provider error and preserves research context', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const sourcePack = 'WEB SEARCH SOURCE PACK: https://example.org/source';
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_key, model, messages, _params, onDelta) => {
      expect(messages.some((m) => m.content.includes(sourcePack))).toBe(true);
      if (model === 'gemini-4-hydrogen') return { finishReason: 'error', rawFinishReason: 'ERROR', truncated: false, usage: { promptTokens: 1200, completionTokens: 0 } };
      onDelta('grounded response');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'gemini-4-hydrogen' }, fallbacks: [{ provider: 'gemini', modelId: 'gemini-4-neon' }], freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.3, maxTokens: 1024 }, messages: [{ role: 'user', content: sourcePack }],
    }, (e) => events.push(e));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.type === 'fallback')).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('reports an empty result when no configured fallback is available', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'ERROR', truncated: false });
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 256 }, messages: [{ role: 'user', content: 'task' }] }, (e) => events.push(e));
    expect(events.some((e) => e.type === 'done')).toBe(false);
    expect(events.find((e) => e.type === 'error')?.type).toBe('error');
  });

  it('uses a bounded configured fallback after a provider timeout without changing context', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const sourcePack = 'WEB SEARCH SOURCE PACK: https://example.org/current';
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_key, model, messages, _params, onDelta) => {
      expect(messages.some((m) => m.content.includes(sourcePack))).toBe(true);
      if (model === 'gemini-4-hydrogen') throw new streamers.ProviderCallError('Gemini request timed out.', true, 504);
      onDelta('answer with source context');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'gemini-4-hydrogen' }, fallbacks: [{ provider: 'gemini', modelId: 'gemini-4-neon' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 }, messages: [{ role: 'user', content: sourcePack }] }, (e) => events.push(e));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.type === 'fallback')).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('recovers Gemini MALFORMED_FUNCTION_CALL with 0 chars on configured fallback and preserves task context', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const sourcePack = 'WEB SEARCH SOURCE PACK: https://example.test/dots';
    const gemini = vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, _m, messages, _p, onDelta) => {
      expect(messages.some((m) => m.content.includes(sourcePack))).toBe(true);
      expect(messages.at(-1)?.content).toContain('PROVIDER_RECOVERY');
      onDelta('<computer_tool name="fs_read_file" args=\'{"path":"C:/verified.txt"} \' />');
      return { finishReason: 'stop', rawFinishReason: 'stop', truncated: false };
    });
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: sourcePack }] }, (e) => events.push(e));
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'fallback')).toBe(true);
    expect(events.some((e) => e.type === 'done' && e.provider === 'openrouter')).toBe(true);
  });

  it('recovers partial Gemini MALFORMED_FUNCTION_CALL with a parser replacement event', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const gemini = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="presentation_create" args=');
      return { finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false };
    });
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementationOnce(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta(`<computer_tool name="presentation_create" args='{"outputPath":"C:/test.pptx","spec":{"title":"Test","slides":[]},"applyEffects":false}' />`);
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: 'make slides' }] }, (e) => events.push(e));
    expect(gemini).toHaveBeenCalledTimes(2);
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'delta' && e.replace)).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(events.some((e) => e.type === 'done' && e.provider === 'openrouter')).toBe(true);
  });

  it('stops after two malformed provider attempts without cycling back to Gemini', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 3, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const gemini = vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }, { provider: 'gemini', modelId: 'm2' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: 'make slides' }] }, (e) => events.push(e));
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'error' && e.message.includes('recovery exhausted'))).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('halts MALFORMED_FUNCTION_CALL fallback immediately when the task AbortSignal fires', async () => {
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    const controller = new AbortController();
    const gemini = vi.spyOn(streamers, 'streamGemini').mockImplementation(async () => {
      controller.abort();
      return { finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false };
    });
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter');
    const events: RouterEvent[] = [];
    await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: 'task' }] }, (e) => events.push(e), controller.signal);
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(openrouter).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'done')).toBe(false);
  });

  it('keeps 429 and timeout recovery bounded by existing provider key rotation and candidate limits', async () => {
    for (const failure of [new streamers.ProviderCallError('rate limit', true, 429), new streamers.ProviderCallError('timeout', true, 504)]) {
      vi.restoreAllMocks();
      vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
      vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
      vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
      vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
      const gemini = vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
      const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockRejectedValue(failure);
      const events: RouterEvent[] = [];
      await routeChatStream({ botId: 'b1', botName: 'B', mode: 'auto_fallback', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: 'task' }] }, (e) => events.push(e));
      expect(gemini).toHaveBeenCalledTimes(1);
      expect(openrouter).toHaveBeenCalledTimes(1);
      expect(events.some((e) => e.type === 'error')).toBe(true);
      expect(events.some((e) => e.type === 'done')).toBe(false);
    }
  });

  it('8. halts continuation immediately when AbortSignal is cancelled', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const ac = new AbortController();
    const spy = vi.spyOn(streamers, 'streamGemini').mockImplementationOnce(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('Partial text');
      ac.abort();
      return { finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true };
    });

    const events: RouterEvent[] = [];
    await routeChatStream(
      { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 1024 }, messages: [{ role: 'user', content: 'hi' }] },
      (e) => events.push(e),
      ac.signal,
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('9. marks chat as error (FAILED) when an incomplete tag is rejected in handleChat', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="presentation_create" args=\'{"outputPath":"C:/a.pptx"');
      return { finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true };
    });
    const executeSpy = vi.spyOn(computerUseService, 'executeTool');
    const chunks: string[] = [];
    const req = new EventEmitter() as IncomingMessage;
    const res = {
      writableEnded: false,
      writeHead: vi.fn(),
      flushHeaders: vi.fn(),
      write: (chunk: string) => { chunks.push(chunk); return true; },
      end: () => { (res as { writableEnded: boolean }).writableEnded = true; },
    } as unknown as ServerResponse;

    await handleChat(req, res, {
      botId: `incomplete-tag-${Date.now()}`,
      botName: 'TestBot',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      messages: [{ role: 'user', content: 'Create a 10-slide presentation' }],
    });

    const wire = chunks.join('');
    expect(wire).toContain('"type":"error"');
    expect(wire).toContain('A Computer Use tag is incomplete');
    expect(wire).not.toContain('"type":"done"');
    expect(wire).not.toContain('<computer_tool');
    expect(executeSpy).not.toHaveBeenCalled();
  });
});
