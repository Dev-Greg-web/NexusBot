import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { runWithKeyRotation } from '../../shared/security/keyRotation.ts';
import { classifyNetworkError } from '../../shared/providers/apiRetry.ts';
import { classifyProviderError } from '../../shared/providers/providerRecovery.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { classifyFailureOutcome } from '../../modules/orchestrator/orchestrationEngine.ts';
import { failureCode } from '../../modules/tasks/taskObservability.ts';
import {
  isWorkflowStepCompleted,
  readTaskCheckpoints,
  recordGroundingCheckpoint,
  recordWorkflowStepCheckpoint,
} from '../../modules/tasks/taskWorkflowCheckpoints.ts';
import * as secrets from '../../shared/security/secrets.ts';

describe('Provider timeouts, key rotation, fallback & durable workflow checkpoints', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    resetHealthRanker();
    db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = OFF;');
    runMigrations(db);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({
      defaultMode: 'auto_fallback',
      maxAttempts: 3,
      cooldownSeconds: 10,
      requestTimeoutMs: 5000,
    });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    vi.spyOn(routerState, 'markCooldown').mockImplementation(() => {});
    vi.spyOn(routerState, 'recordFallback').mockImplementation(() => {});
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [
      { id: `${provider}-k1`, label: 'Key 1', value: 'test-k1', priority: 0 },
      { id: `${provider}-k2`, label: 'Key 2', value: 'test-k2', priority: 1 },
    ]);
    vi.spyOn(secrets, 'markKeyUsed').mockImplementation(() => {});
    vi.spyOn(secrets, 'markKeyCooldown').mockImplementation(() => {});
    vi.spyOn(secrets, 'markKeyInvalid').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
  });

  // 1. Gemini TTFT timeout -> OpenRouter available -> continuation
  it('1. falls back from Gemini TTFT timeout to OpenRouter without rotating Gemini key', async () => {
    const gemini = vi.spyOn(streamers, 'streamGemini').mockRejectedValue(
      new ProviderCallError('TTFT timed out (60s) for "gemini / gemini-2.5-flash".', true, 504, undefined, 'timeout'),
    );
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs.some((m) => m.content.includes('ChatGPT Dots'))).toBe(true);
      onDelta('completed on fallback');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'Prezentacja ChatGPT Dots' }],
      },
      (ev) => events.push(ev),
    );

    expect(gemini).toHaveBeenCalledTimes(1);
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'fallback')).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  // 2. Gemini TTFT timeout -> OpenRouter timeout -> retryable classification
  it('2. classifies double TTFT timeout as transient/retryable TIMEOUT, not permanent', async () => {
    vi.spyOn(streamers, 'streamGemini').mockRejectedValue(
      new ProviderCallError('TTFT timed out (60s) for "gemini / gemini-2.5-flash".', true, 504, undefined, 'timeout'),
    );
    vi.spyOn(streamers, 'streamOpenRouter').mockRejectedValue(
      new ProviderCallError('TTFT timed out (60s) for "openrouter / openrouter/free".', true, 504, undefined, 'timeout'),
    );

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      (ev) => events.push(ev),
    );

    const errEv = events.find((e) => e.type === 'error');
    expect(errEv?.type).toBe('error');
    if (errEv?.type === 'error') {
      expect(errEv.failureKind).toBe('timeout');
      expect(classifyFailureOutcome(errEv.message)).toBe('TIMEOUT');
      expect(failureCode(errEv.message, errEv.failureKind)).toBe('PROVIDER_TIMEOUT');
    }
    expect(classifyNetworkError(new Error('TTFT timed out (60s)'))).toMatchObject({ category: 'timeout', retryable: true });
    expect(classifyNetworkError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toMatchObject({ category: 'cancelled', retryable: false });
  });

  // 3. HTTP 429 -> key rotation then fallback
  it('3. rotates key on HTTP 429 and falls back to next provider when all keys are rate limited', async () => {
    const gemini = vi.spyOn(streamers, 'streamGemini').mockRejectedValue(
      new ProviderCallError('Gemini rate limit (429).', true, 429, undefined, 'http_429'),
    );
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('fallback ok');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      (ev) => events.push(ev),
    );

    expect(gemini).toHaveBeenCalledTimes(2);
    const { isKeyModelOnCooldown } = await import('../../shared/security/keyRotation.ts');
    for (const k of secrets.getUsableKeys('gemini')) {
      expect(isKeyModelOnCooldown('gemini', k.id, 'gemini-4-hydrogen')).toBe(true);
      expect(isKeyModelOnCooldown('gemini', k.id, 'gemini-4-neon')).toBe(false);
    }
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(classifyNetworkError(null, 429)).toMatchObject({ category: 'rate_limit', retryable: true });
  });

  // 4. HTTP 404 -> no retry of the same invalid model, long cooldown, fallback to next
  it('4. does not retry HTTP 404 model and marks long cooldown while falling back', async () => {
    const { isAllowedGeminiModel } = await import('../../shared/providers/deprecatedModels.ts');
    expect(isAllowedGeminiModel('nonexistent-model')).toBe(false);

    const gemini = vi.spyOn(streamers, 'streamGemini').mockRejectedValue(
      new ProviderCallError('Gemini invalid request or model (404).', false, 404, undefined, 'provider_error'),
    );
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, _m, _msgs, _p, onDelta) => {
      onDelta('ok');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });

    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-4-neon' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      () => {},
    );

    expect(gemini).toHaveBeenCalledTimes(1);
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(routerState.markCooldown).toHaveBeenCalledWith('gemini:gemini-4-neon', expect.any(String), 3600);
    expect(classifyNetworkError(null, 404)).toMatchObject({ category: 'invalid_model', retryable: false });
  });

  // 5. Timeout does NOT rotate keys
  it('5. does not rotate API keys on timeout or 503 outage', async () => {
    const fn = vi.fn().mockRejectedValue(new ProviderCallError('TTFT timed out (60s)', true, 504, undefined, 'timeout'));
    await expect(runWithKeyRotation('gemini', fn, () => false)).rejects.toThrow(/timed out/i);
    expect(fn).toHaveBeenCalledTimes(1);

    const fn503 = vi.fn().mockRejectedValue(new ProviderCallError('Service down (503)', true, 503, undefined, 'http_503'));
    await expect(runWithKeyRotation('gemini', fn503, () => false)).rejects.toThrow(/503/);
    expect(fn503).toHaveBeenCalledTimes(1);
  });

  // 6-8 & 10. Durable checkpoints survive reload/restart and prevent repeating completed web_search / presentation_create
  it('6-8 & 10. persists workflow checkpoints in SQLite across repository reloads without repeating completed steps', () => {
    const repo1 = new SqliteTaskRepository(db);
    const { task } = repo1.enqueue({ agentId: 'nexus-orchestrator', prompt: 'Utwórz prezentację ChatGPT Dots' });

    recordGroundingCheckpoint(db, task.id, 'WEB SEARCH SOURCE PACK: 8 verified results');
    recordWorkflowStepCheckpoint(db, task.id, { stepKey: 'presentation_create', status: 'completed', artifactUri: 'C:/work/dots.pptx' });

    // Simulate server restart with a new repository instance over the same SQLite DB
    const repo2 = new SqliteTaskRepository(db);
    const reloaded = repo2.getById(task.id)!;
    expect(reloaded.id).toBe(task.id);

    const cp = readTaskCheckpoints(db, task.id);
    expect(cp.groundingContext).toContain('8 verified results');
    expect(isWorkflowStepCompleted(db, task.id, 'web_search')).toBe(true);
    expect(isWorkflowStepCompleted(db, task.id, 'presentation_create')).toBe(true);
    expect(cp.steps.presentation_create.artifactUri).toBe('C:/work/dots.pptx');
  });

  // 9. Cancellation halts retries immediately
  it('9. halts immediately on user cancellation without fallback', async () => {
    const ac = new AbortController();
    ac.abort();
    const gemini = vi.spyOn(streamers, 'streamGemini').mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter');

    const events: RouterEvent[] = [];
    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: 'test' }],
      },
      (ev) => events.push(ev),
      ac.signal,
    );

    expect(openrouter).not.toHaveBeenCalled();
    expect(gemini.mock.calls.length).toBeLessThanOrEqual(1);
    const errEv = events.find((e) => e.type === 'error');
    expect(errEv?.type === 'error' ? errEv.failureKind : '').toBe('cancelled');
    expect(classifyProviderError(new Error('cancelled'), true, false).retryable).toBe(false);
  });

  // 11. Invalid tool arguments are NOT classified as timeout
  it('11. classifies invalid tool arguments separately from timeout', () => {
    const msg = 'INVALID_TOOL_ARGUMENTS: Arguments for "browser_web_search" are not a valid JSON object.';
    expect(classifyFailureOutcome(msg)).toBe('INVALID_TOOL_ARGUMENTS');
    expect(failureCode(msg)).toBe('INVALID_TOOL_ARGUMENTS');
  });

  // 12. Fallback preserves original task objective
  it('12. preserves the original user prompt and context identically during fallback', async () => {
    const prompt = 'Utwórz prezentację PowerPoint dokładnie 30 slajdów na temat ChatGPT Dots.';
    vi.spyOn(streamers, 'streamGemini').mockRejectedValue(
      new ProviderCallError('TTFT timed out (60s)', true, 504, undefined, 'timeout'),
    );
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockImplementation(async (_k, _m, msgs, _p, onDelta) => {
      expect(msgs).toEqual([{ role: 'user', content: prompt }]);
      onDelta('preserved');
      return { finishReason: 'stop', rawFinishReason: 'STOP', truncated: false };
    });

    await routeChatStream(
      {
        botId: 'b1', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
        freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 1024 },
        messages: [{ role: 'user', content: prompt }],
      },
      () => {},
    );
    expect(openrouter).toHaveBeenCalledTimes(1);
  });
});
