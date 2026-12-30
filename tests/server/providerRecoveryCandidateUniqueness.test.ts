import { afterEach, describe, expect, it, vi } from 'vitest';
import { recoverPartialFunctionCall } from '../../shared/providers/providerRecovery.ts';
import type { StreamResult } from '../../shared/providers/completion.ts';
import type { PartialFunctionRecoveryTarget } from '../../shared/providers/providerRecovery.ts';
import type { ChatMessage } from '../../shared/providers/streamers.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import { routeChatStream } from '../../modules/router/router.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import * as secrets from '../../shared/security/secrets.ts';

const malformed: StreamResult = { finishReason: 'error', rawFinishReason: 'MALFORMED_FUNCTION_CALL', truncated: false };
const opts = (overrides: Partial<Parameters<typeof recoverPartialFunctionCall>[0]> = {}) => ({
  primary: { provider: 'gemini' as const, modelId: 'gemini-3.5-flash' },
  messages: [{ role: 'user' as const, content: 'continue task' }],
  partialText: '<computer_tool name="fs_write_file" args=', executionId: 'run-1',
  usedAttempts: 0, maxAttempts: 2, isStopped: () => false,
  generate: vi.fn(async (_target, _messages, _onDelta): Promise<StreamResult> => malformed),
  ...overrides,
});

describe('partial function recovery candidate uniqueness', () => {
  afterEach(() => { resetHealthRanker(); vi.restoreAllMocks(); });

  it('handles OpenRouter timeout then last-candidate Gemini malformed output without repeating Gemini in recovery', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('stub-key');
    vi.spyOn(secrets, 'getUsableKeys').mockReturnValue([{ id: 'stub', label: 'stub', value: 'stub-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'auto_fallback', maxAttempts: 2, cooldownSeconds: 1, requestTimeoutMs: 5000 });
    vi.spyOn(routerState, 'isOnCooldown').mockReturnValue(false);
    vi.spyOn(routerState, 'markCooldown').mockImplementation(() => {});
    const openrouter = vi.spyOn(streamers, 'streamOpenRouter').mockRejectedValue(
      new ProviderCallError('OpenRouter TTFT timeout', true, 504, undefined, 'timeout'),
    );
    const gemini = vi.spyOn(streamers, 'streamGemini').mockImplementation(async (_key, _model, _messages, _params, onDelta) => {
      onDelta('<computer_tool name="fs_write_file" args=');
      return malformed;
    });
    const events: Array<{ type: string; failureKind?: string; recoveryAttempts?: number }> = [];
    await routeChatStream({
      botId: 'recovery-router-test', botName: 'Recovery test', mode: 'auto_fallback',
      primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
      fallbacks: [{ provider: 'gemini', modelId: 'gemini-3.5-flash' }], freePoolIds: [], useOpenRouterFreeAuto: false,
      params: { temperature: 0.1, maxTokens: 512 }, messages: [{ role: 'user', content: 'write a file' }],
    }, (event) => events.push(event));
    expect(openrouter).toHaveBeenCalledTimes(1);
    expect(gemini).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({ type: 'error', failureKind: 'malformed_function_call_partial', recoveryAttempts: 1 });
  });

  it('uses the active model then a distinct available fallback, at most once each', async () => {
    const generate = vi.fn(async (_target, _messages, _onDelta): Promise<StreamResult> => malformed);
    const result = await recoverPartialFunctionCall(opts({
      primary: { provider: 'gemini', modelId: 'gemini-3.5-flash' },
      fallback: { provider: 'openrouter', modelId: 'openrouter/free' }, generate,
    }));
    expect(result).toMatchObject({ status: 'failed', attempts: 2 });
    expect(generate.mock.calls.map(([target]) => `${target.provider}:${target.modelId}`)).toEqual([
      'gemini:gemini-3.5-flash', 'openrouter:openrouter/free',
    ]);
  });

  it('makes only one recovery call when fallback is missing or duplicates the active model', async () => {
    for (const fallback of [undefined, { provider: 'gemini' as const, modelId: 'gemini-3.5-flash' }]) {
      const generate = vi.fn(async (): Promise<StreamResult> => malformed);
      const result = await recoverPartialFunctionCall(opts({ fallback, generate }));
      expect(result).toMatchObject({ status: 'failed', attempts: 1 });
      expect(generate).toHaveBeenCalledTimes(1);
    }
  });

  it('does not retain exclusions across independent recovery calls', async () => {
    const generate = vi.fn(async (_target: PartialFunctionRecoveryTarget, _messages: ChatMessage[], _onDelta: (text: string) => void): Promise<StreamResult> => malformed);
    const input = opts({ generate });
    await recoverPartialFunctionCall(input);
    await recoverPartialFunctionCall(input);
    expect(generate.mock.calls).toHaveLength(2);
    expect(generate.mock.calls.map(([target]) => `${target.provider}:${target.modelId}`)).toEqual([
      'gemini:gemini-3.5-flash', 'gemini:gemini-3.5-flash',
    ]);
  });
});
