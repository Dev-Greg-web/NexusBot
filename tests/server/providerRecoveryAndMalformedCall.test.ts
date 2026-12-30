import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { runComputerUseLoop } from '../../modules/computer-use/computerUseLoop.ts';
import * as computerUseToolCalls from '../../modules/computer-use/computerUseToolCalls.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import * as incompleteTagRecovery from '../../modules/computer-use/incompleteTagRecovery.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { normalizeGeminiFinishReason, normalizeOpenRouterFinishReason } from '../../shared/providers/completion.ts';
import { classifyProviderError, classifyStreamOutcome } from '../../shared/providers/providerRecovery.ts';
import { classifyHttpError, ProviderCallError } from '../../shared/providers/sse.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';
import * as secrets from '../../shared/security/secrets.ts';
import { clearKeyModelCooldownsForTests } from '../../shared/security/keyRotation.ts';

function makeSseResponse(frames: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeMockRes() {
  const chunks: string[] = [];
  const res = {
    writableEnded: false,
    writeHead: vi.fn(),
    flushHeaders: vi.fn(),
    write: (chunk: string) => { chunks.push(chunk); return true; },
    end: () => { (res as { writableEnded: boolean }).writableEnded = true; },
  } as unknown as ServerResponse;
  return { res, wire: () => chunks.join('') };
}

const fullPermissions = Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((p) => [p, true]));
const testAgent: AgentRecord = {
  id: 'recovery-test-agent',
  name: 'Recovery Tester',
  description: 'Test',
  category: 'General',
  icon: 'cloud',
  color: 'indigo',
  avatarColor: '#6366f1',
  instructions: '',
  aiConfig: {
    mode: 'auto_fallback',
    primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
    fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: { temperature: 0.2, maxTokens: 1024 },
  },
  status: 'Ready',
  pinned: false,
  role: 'orchestrator',
  proactive: false,
  capabilities: [],
  tools: [],
  permissions: fullPermissions,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('provider recovery & MALFORMED_FUNCTION_CALL regressions', () => {
  beforeEach(() => {
    resetHealthRanker();
    clearKeyModelCooldownsForTests();
    killSwitch.release();
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [
      { id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 },
    ]);
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    vi.spyOn(routerState, 'markCooldown').mockImplementation(() => {});
    vi.spyOn(routerState, 'recordFallback').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    killSwitch.release();
  });

  it('classifies HTTP 429, 503, 504, transport error, and MALFORMED_FUNCTION_CALL finish reasons accurately', () => {
    expect(normalizeGeminiFinishReason('MALFORMED_FUNCTION_CALL')).toBe('error');
    expect(normalizeOpenRouterFinishReason('malformed_function_call')).toBe('error');
    expect(classifyHttpError('Gemini', 429).failureKind).toBe('http_429');
    expect(classifyHttpError('Gemini', 503).failureKind).toBe('http_503');
    expect(classifyHttpError('Gemini', 504).failureKind).toBe('timeout');
    expect(classifyHttpError('Gemini', 502).failureKind).toBe('transport_error');
    expect(classifyProviderError(new Error('network error'), false, false).kind).toBe('transport_error');
    expect(classifyProviderError(new Error('x'), false, true).kind).toBe('emergency_stop');
    expect(classifyProviderError(new Error('x'), true, false).kind).toBe('cancelled');
    expect(classifyStreamOutcome({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: true }, 'partial', false)?.kind).toBe('incomplete_computer_tool');
    expect(classifyStreamOutcome({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false }, '', true)?.kind).toBe('cancelled');
  });

  it('detects Gemini native functionCall part and OpenRouter delta.tool_calls in streamers', async () => {
    const origFetch = globalThis.fetch;
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeSseResponse([
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"presentation_create","args":{"title":"Bad"}}}]},"finishReason":"STOP"}]}\n\n',
      ])));
      const gemRes = await streamers.streamGemini('k', 'gemini-2.5-flash', [{ role: 'user', content: 'hi' }], { temperature: 0.2, maxTokens: 512 }, () => {}, new AbortController().signal);
      expect(gemRes.nativeToolCallDetected).toBe(true);
      expect(gemRes.nativeToolCallNames).toEqual(['presentation_create']);
      expect(gemRes.nativeToolDiagnostics).toEqual([{ name: 'presentation_create', argumentNames: ['title'], argumentTypes: ['string'] }]);
      expect(gemRes.candidateIndex).toBe(0);
      expect(gemRes.partCount).toBe(1);

      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeSseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"fs_write_file"}}]},"finish_reason":"tool_calls"}]}\n\n',
      ])));
      const orRes = await streamers.streamOpenRouter('k', 'openrouter/free', [{ role: 'user', content: 'hi' }], { temperature: 0.2, maxTokens: 512 }, () => {}, new AbortController().signal);
      expect(orRes.nativeToolCallDetected).toBe(true);
      expect(orRes.nativeToolCallNames).toEqual(['fs_write_file']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('MALFORMED_FUNCTION_CALL (0 chars): handleChat never calls tag parser or text repair and does not dispatch', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    const parseSpy = vi.spyOn(computerUseToolCalls, 'parseComputerToolCallsDetailed');
    const repairSpy = vi.spyOn(incompleteTagRecovery, 'recoverIncompleteComputerTag');
    const executeSpy = vi.spyOn(computerUseService, 'executeTool');

    const { res, wire } = makeMockRes();
    await handleChat(new EventEmitter() as IncomingMessage, res, {
      botId: `malformed-empty-${Date.now()}`,
      botName: 'TestBot',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      messages: [{ role: 'user', content: 'Run tool' }],
    });

    expect(wire()).toContain('"type":"error"');
    expect(wire()).toContain('MALFORMED_FUNCTION_CALL');
    expect(wire()).not.toContain('"type":"done"');
    expect(parseSpy).not.toHaveBeenCalled();
    expect(repairSpy).not.toHaveBeenCalled();
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('MALFORMED_FUNCTION_CALL (partial payload): replaces the partial turn with a validated fallback tag', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const gem = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="fs_write_file" args=\'{"path":"C:/a.txt"');
      return { finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false };
    });
    const or = vi.spyOn(streamers, 'streamOpenRouter').mockImplementationOnce(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs.at(-1)?.content).toContain('Replace the failed tool-call output');
      onDelta(`<computer_tool name="fs_write_file" args='{"path":"C:/a.txt","content":"safe"}' />`);
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });
    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 512 },
      messages: [{ role: 'user', content: 'write file' }],
    }, (e) => events.push(e));

    expect(gem).toHaveBeenCalledTimes(2);
    expect(or).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(events.find((e) => e.type === 'delta' && e.replace)).toMatchObject({ type: 'delta', replace: true });
    expect(events.some((e) => e.type === 'done' && e.provider === 'openrouter')).toBe(true);
    expect(events.filter((e) => e.type === 'delta' && e.replace)).toHaveLength(1);
  });

  it('does not syntax-recover a MALFORMED_FUNCTION_CALL that also reports output truncation', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const gem = vi.spyOn(streamers, 'streamGemini').mockImplementationOnce(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('<computer_tool name="fs_write_file" args=');
      return { finishReason: 'length', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: true };
    });
    const or = vi.spyOn(streamers, 'streamOpenRouter');
    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }], freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 512 }, messages: [{ role: 'user', content: 'write file' }],
    }, (event) => events.push(event));
    expect(gem).toHaveBeenCalledTimes(1);
    expect(or).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === 'error' && event.failureKind === 'incomplete_computer_tool')).toBe(true);
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('invalid native function call: recovers on fallback when 0 chars and rejects when partial text exists', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(streamers, 'streamGemini').mockResolvedValueOnce({ finishReason: 'stop', rawFinishReason: 'STOP', truncated: false, nativeToolCallDetected: true, nativeToolCallNames: ['fs_write_file'] });
    const or = vi.spyOn(streamers, 'streamOpenRouter').mockImplementationOnce(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs.at(-1)?.content).toContain('taskId=t-123');
      expect(msgs.at(-1)?.content).toContain('executionId=ex-456');
      expect(msgs.at(-1)?.content).toContain('op-done-1');
      onDelta('Recovered safely.');
      return { finishReason: 'stop', rawFinishReason: 'stop', truncated: false };
    });

    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback', taskId: 't-123', executionId: 'ex-456', completedOperationIds: ['op-done-1'],
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 512 },
      messages: [{ role: 'user', content: 'original context' }],
    }, (e) => events.push(e));
    expect(or).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'done' && e.provider === 'openrouter' && e.recoveryAttempts === 1)).toBe(true);

    const partial = classifyStreamOutcome(
      { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false, nativeToolCallDetected: true, nativeToolCallNames: ['fs_write_file'] },
      'partial text',
      false,
      'gemini / gemini-2.5-flash',
    );
    expect(partial?.kind).toBe('invalid_function_call');
    expect(partial?.allowFallback).toBe(false);
  });

  it('handles failed fallback, timeout, HTTP 429, HTTP 503, and transport errors cleanly without looping', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const failures: Array<{ err: ProviderCallError; expectedKind: string }> = [
      { err: new ProviderCallError('Gemini timeout', true, 504, undefined, 'timeout'), expectedKind: 'timeout' },
      { err: new ProviderCallError('Gemini 429', true, 429, undefined, 'http_429'), expectedKind: 'http_429' },
      { err: new ProviderCallError('Gemini 503', true, 503, undefined, 'http_503'), expectedKind: 'http_503' },
      { err: new ProviderCallError('Gemini network error', true, undefined, undefined, 'transport_error'), expectedKind: 'transport_error' },
    ];
    for (const { err, expectedKind } of failures) {
      clearKeyModelCooldownsForTests();
      const gem = vi.spyOn(streamers, 'streamGemini').mockReset().mockRejectedValueOnce(err);
      const or = vi.spyOn(streamers, 'streamOpenRouter').mockReset().mockRejectedValueOnce(err);
      const events: RouterEvent[] = [];
      await routeChatStream({
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 512 },
        messages: [{ role: 'user', content: 'hi' }],
      }, (e) => events.push(e));
      expect(gem).toHaveBeenCalledTimes(1);
      expect(or).toHaveBeenCalledTimes(1);
      const errEvent = events.find((e) => e.type === 'error');
      expect(errEvent?.type === 'error' ? errEvent.failureKind : undefined).toBe(expectedKind);
      if (expectedKind === 'timeout') {
        const phases = events.filter((event) => event.type === 'phase').map((event) => event.type === 'phase' ? event.phase : '');
        expect(phases).toContain('PROVIDER_TIMEOUT');
        expect(phases).toContain('RECOVERING');
        expect(phases).toContain('FALLBACK_ACTIVE');
      }
    }
  });

  it('prevents double dispatch of an already-completed mutating tool call across loop turns', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ ...computerUseService.getSettings(), mode: 'full_autonomous' });
    vi.spyOn(computerUseService, 'listTools').mockReturnValue([
      { name: 'fs_write_file', source: 'local_fs', description: 'write', inputSchema: { type: 'object' }, requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
    ]);
    const executeSpy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, toolName: 'fs_write_file', source: 'local_fs', status: 'verified', text: 'written', verified: true, durationMs: 5,
    });
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({
      taskId: 't', outcome: 'FAILED', apps: [], summary: 'none', skippedDueToEmergencyStop: false, verifiedFiles: [],
    });
    const callTag = '<computer_tool name="fs_write_file" args=\'{"path":"C:/tmp/once.txt","content":"ok"}\' />';

    vi.spyOn(streamers, 'streamGemini').mockResolvedValueOnce({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    vi.spyOn(streamers, 'streamOpenRouter').mockImplementationOnce(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs.at(-1)?.content).toContain('fs_write_file:');
      onDelta(callTag);
      return { finishReason: 'stop', rawFinishReason: 'stop', truncated: false };
    });

    const result = await runComputerUseLoop({
      agent: testAgent,
      routeConfig: {
        botId: testAgent.id, botName: testAgent.name, mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 512 },
      },
      baseMessages: [{ role: 'user', content: 'write once' }],
      initialAssistantText: callTag,
      emit: () => {},
      emitToolStep: () => {},
    });

    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toContain('Repeated');
  });

  it('enforces shared 2-attempt recovery limit and blocks recovery on Emergency Stop', async () => {
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 3, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    const budget = { used: 1, max: 2 };
    const gem = vi.spyOn(streamers, 'streamGemini').mockResolvedValue({ finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false });
    const or = vi.spyOn(streamers, 'streamOpenRouter');
    const events: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback', recoveryBudget: budget,
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 512 },
      messages: [{ role: 'user', content: 'hi' }],
    }, (e) => events.push(e));
    expect(gem).toHaveBeenCalledTimes(1);
    expect(or).not.toHaveBeenCalled();
    expect(budget.used).toBe(2);
    expect(events.some((e) => e.type === 'error' && e.message.includes('recovery exhausted'))).toBe(true);

    killSwitch.activate('test stop');
    const stoppedEvents: RouterEvent[] = [];
    await routeChatStream({
      botId: 'b1', botName: 'B', mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 512 },
      messages: [{ role: 'user', content: 'hi' }],
    }, (e) => stoppedEvents.push(e));
    expect(stoppedEvents[0]).toMatchObject({ type: 'error', failureKind: 'emergency_stop' });
  });

  it('keeps incompleteTagRecovery rejecting empty text and MALFORMED_FUNCTION_CALL, and validates required args before dispatch', async () => {
    const emptyRes = await incompleteTagRecovery.recoverIncompleteComputerTag({
      routeConfig: { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 } },
      messages: [{ role: 'user', content: 'hi' }],
      rawText: '   ',
      parsed: { calls: [], errors: ['A Computer Use tag is incomplete.'], hasToolSyntax: true },
      knownTools: new Set(['fs_read_file']),
      taskId: 't1',
      provider: 'gemini',
      modelId: 'm1',
      finishReason: 'stop',
      signal: new AbortController().signal,
    });
    expect(emptyRes.status).toBe('failed');
    expect(emptyRes.attempts).toBe(0);

    const malformedRes = await incompleteTagRecovery.recoverIncompleteComputerTag({
      routeConfig: { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'm1' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 } },
      messages: [{ role: 'user', content: 'hi' }],
      rawText: '<computer_tool name="fs_read_file" args=\'{"path":"a"',
      parsed: { calls: [], errors: ['A Computer Use tag is incomplete.'], hasToolSyntax: true },
      knownTools: new Set(['fs_read_file']),
      taskId: 't1',
      provider: 'gemini',
      modelId: 'm1',
      finishReason: 'error',
      rawFinishReason: 'MALFORMED_FUNCTION_CALL',
      signal: new AbortController().signal,
    });
    expect(malformedRes.status).toBe('failed');
    expect(malformedRes.attempts).toBe(0);

    const validation = validateToolArgs(
      { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      { path: 'C:/tmp/a.txt' },
    );
    expect(validation.valid).toBe(false);
    expect(validation.errors[0]).toContain('Missing required parameter "content"');
  });
});
