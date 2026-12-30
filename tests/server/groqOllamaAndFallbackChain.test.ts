import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGroqModelsCache, fetchGroqModels, streamGroq } from '../../shared/providers/groq.ts';
import {
  clearOllamaStatusCache,
  fetchOllamaModels,
  getOllamaStatus,
  OLLAMA_NUM_CTX,
  pickBestOllamaModel,
  streamOllama,
} from '../../shared/providers/ollama.ts';
import { rankCandidates, resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import { buildFastDefaultCandidates } from '../../modules/router/routerCandidates.ts';

function makeStreamResponse(lines: string[], status = 200, contentType = 'text/event-stream'): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const l of lines) ctrl.enqueue(enc.encode(l));
      ctrl.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': contentType } });
}

describe('Groq provider (Free API)', () => {
  beforeEach(() => clearGroqModelsCache());
  afterEach(() => vi.restoreAllMocks());

  it('marks chat models free (pricing === 0), filters whisper/tts, and sorts preferred first', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({
        data: [
          { id: 'whisper-large-v3', active: true },
          { id: 'llama-3.3-70b-versatile', active: true, context_window: 131072 },
          { id: 'openai/gpt-oss-120b', active: true, context_window: 131072 },
          { id: 'playai-tts', active: true },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ));

    const models = await fetchGroqModels('gsk_test_key', { forceRefresh: true });
    expect(models.map((m) => m.id)).toEqual(['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']);
    expect(models.every((m) => m.isFree && m.pricingInput === 0 && m.pricingOutput === 0)).toBe(true);
  });

  it('streams SSE deltas and classifies HTTP 429 properly', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(makeStreamResponse([
        'data: {"choices":[{"delta":{"content":"Witaj "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"z Groq!"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 })));

    let out = '';
    const res = await streamGroq('gsk_test', 'openai/gpt-oss-120b', [{ role: 'user', content: 'hi' }], { temperature: 0.2, maxTokens: 256 }, (d) => { out += d; }, new AbortController().signal);
    expect(out).toBe('Witaj z Groq!');
    expect(res.finishReason).toBe('stop');

    await expect(
      streamGroq('gsk_test', 'openai/gpt-oss-120b', [{ role: 'user', content: 'hi' }], { temperature: 0.2, maxTokens: 256 }, () => {}, new AbortController().signal),
    ).rejects.toMatchObject({ status: 429, retryable: true });
  });
});

describe('Ollama local provider (6 GB VRAM)', () => {
  beforeEach(() => clearOllamaStatusCache());
  afterEach(() => vi.restoreAllMocks());

  it('handles offline server silently without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const status = await getOllamaStatus({ forceRefresh: true });
    expect(status.status).toBe('not_connected');
    expect(status.configured).toBe(false);
    expect(await fetchOllamaModels()).toEqual([]);
  });

  it('probes /api/tags, prefers qwen3:4b, and streams /api/chat with num_ctx=8192', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: 'llama3.2:3b' }, { name: 'qwen3:4b' }] }), { status: 200 }))
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { options?: { num_ctx?: number } };
        expect(body.options?.num_ctx).toBe(OLLAMA_NUM_CTX);
        return makeStreamResponse([
          '{"message":{"content":"Cześć "},"done":false}\n',
          '{"message":{"content":"lokalnie!"},"done":true,"done_reason":"stop","eval_count":5}\n',
        ], 200, 'application/x-ndjson');
      });
    vi.stubGlobal('fetch', fetchMock);

    expect(pickBestOllamaModel(['llama3.2:3b', 'qwen3:4b'])).toBe('qwen3:4b');
    const models = await fetchOllamaModels();
    expect(models[0].id).toBe('qwen3:4b');
    expect(models[0].isFree).toBe(true);
    expect(models[0].pricingInput).toBe(0);

    let text = '';
    const res = await streamOllama('qwen3:4b', [{ role: 'user', content: 'hi' }], { temperature: 0.3, maxTokens: 512 }, (d) => { text += d; }, new AbortController().signal);
    expect(text).toBe('Cześć lokalnie!');
    expect(res.finishReason).toBe('stop');
  });
});

describe('Smart Router Free Pool chain ordering', () => {
  beforeEach(() => resetHealthRanker());

  it('orders Gemini/Groq -> openrouter/free -> antigravity -> ollama', () => {
    const list = buildFastDefaultCandidates({
      includeGroq: true,
      includeAntigravity: true,
      includeOllama: true,
      includeOpenRouterFreeAuto: true,
    });
    const providers = list.map((c) => c.provider);
    expect(providers.indexOf('gemini')).toBeLessThan(providers.indexOf('groq'));
    expect(providers.indexOf('groq')).toBeLessThan(providers.indexOf('openrouter'));
    expect(providers.indexOf('openrouter')).toBeLessThan(providers.indexOf('antigravity'));
    expect(providers.indexOf('antigravity')).toBeLessThan(providers.indexOf('ollama'));

    const ranked = rankCandidates([
      { provider: 'ollama', modelId: 'qwen3:4b' },
      { provider: 'antigravity', modelId: 'default' },
      { provider: 'openrouter', modelId: 'openrouter/free' },
      { provider: 'groq', modelId: 'openai/gpt-oss-120b' },
    ]);
    expect(ranked.map((r) => r.provider)).toEqual(['groq', 'openrouter', 'antigravity', 'ollama']);
  });
});
