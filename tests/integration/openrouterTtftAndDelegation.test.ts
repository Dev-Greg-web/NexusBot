import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasNextCapableCandidate, resolveTtftTimeoutMs } from '../../modules/router/modelSuitability.ts';
import { streamOpenRouter } from '../../shared/providers/streamers.ts';
import { parseDelegateTags } from '../../modules/agents/delegationParser.ts';

function sseWithModel(model: string, text: string): Response {
  const payload = [
    `data: ${JSON.stringify({ model, choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ model, choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('openrouterTtftAndDelegation regression', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves TTFT dynamically based on model class and fallback availability', () => {
    expect(resolveTtftTimeoutMs({ provider: 'openrouter', modelId: 'openrouter/free' }, { hasFallback: true })).toBe(10_000);
    expect(resolveTtftTimeoutMs({ provider: 'openrouter', modelId: 'openrouter/free' }, { hasFallback: false })).toBe(18_000);
    expect(resolveTtftTimeoutMs({ provider: 'gemini', modelId: 'gemini-2.5-flash' }, { hasFallback: true })).toBe(20_000);
    expect(resolveTtftTimeoutMs({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }, { hasFallback: true })).toBe(12_000);
    expect(resolveTtftTimeoutMs({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }, { hasFallback: true, effort: 'high' })).toBe(30_000);
  });

  it('detects whether a stronger capable candidate exists after current index', () => {
    const candidates = [
      { provider: 'openrouter' as const, modelId: 'meta-llama/llama-3.2-3b-instruct' },
      { provider: 'openrouter' as const, modelId: 'openai/gpt-4o-mini' },
    ];
    expect(hasNextCapableCandidate(candidates, 1, new Set())).toBe(true);
    expect(hasNextCapableCandidate(candidates, 1, new Set(['openrouter:openai/gpt-4o-mini']))).toBe(false);
  });

  it('captures resolvedModelId from OpenRouter SSE json.model field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseWithModel('meta-llama/llama-3.2-3b-instruct', 'Hello')));
    const chunks: string[] = [];
    const result = await streamOpenRouter(
      'sk-or-test',
      'openrouter/free',
      [{ role: 'user', content: 'Hi' }],
      { temperature: 0.2, maxTokens: 100 },
      (t) => chunks.push(t),
      new AbortController().signal,
    );
    expect(chunks.join('')).toBe('Hello');
    expect(result.resolvedModelId).toBe('meta-llama/llama-3.2-3b-instruct');
  });

  it('ignores text-only MATCH AGENTS / DELEGATE headers without executable <delegate> tags', () => {
    const proseOnly = [
      '### MATCH AGENTS',
      '- bot-atlas-code',
      '### DELEGATE',
      'Zlecam zadanie agentowi Veritas.',
    ].join('\n');
    expect(parseDelegateTags(proseOnly)).toEqual([]);
  });
});
