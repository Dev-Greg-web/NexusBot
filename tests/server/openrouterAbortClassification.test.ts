import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamOpenRouter } from '../../shared/providers/streamers.ts';
import { createStreamTimeoutController } from '../../shared/providers/timeout.ts';

const params = { temperature: 0.1, maxTokens: 32 };
const messages = [{ role: 'user' as const, content: 'hello' }];

afterEach(() => vi.unstubAllGlobals());

describe('OpenRouter abort classification', () => {
  it('classifies a user abort as cancelled and does not retry', async () => {
    const fetch = vi.fn((_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal;
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const user = new AbortController();
    user.abort();
    await expect(streamOpenRouter('key', 'openrouter/free', messages, params, () => {}, user.signal))
      .rejects.toMatchObject({ failureKind: 'cancelled', retryable: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps timeout distinct from user cancellation', async () => {
    vi.stubGlobal('fetch', (_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const timeout = createStreamTimeoutController(100, 10);
    try {
      await expect(streamOpenRouter('key', 'openrouter/free', messages, params, () => {}, timeout.signal))
        .rejects.toMatchObject({ failureKind: 'timeout', status: 504, retryable: true });
      expect(timeout.didTtftTimeout()).toBe(true);
      expect(timeout.wasExternallyAborted()).toBe(false);
    } finally { timeout.cleanup(); }
  });

  it('keeps a completed stream completed when user abort arrives afterward', async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"finish_reason":"stop","delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200 }));
    const user = new AbortController();
    const result = await streamOpenRouter('key', 'openrouter/free', messages, params, () => {}, user.signal);
    user.abort();
    expect(result.finishReason).toBe('stop');
  });

  it('keeps the first abort cause when user cancellation races with TTFT timeout', async () => {
    const user = new AbortController();
    const timeout = createStreamTimeoutController(100, 10, user.signal);
    vi.stubGlobal('fetch', (_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal;
      signal.addEventListener('abort', () => {
        user.abort();
        reject(signal.reason);
      }, { once: true });
    }));
    try {
      await expect(streamOpenRouter('key', 'openrouter/free', messages, params, () => {}, timeout.signal))
        .rejects.toMatchObject({ failureKind: 'timeout', status: 504 });
      expect(timeout.didTtftTimeout()).toBe(true);
      expect(timeout.wasExternallyAborted()).toBe(false);
    } finally { timeout.cleanup(); }
  });

  it('keeps the first abort cause when TTFT timer races after user cancellation', async () => {
    const user = new AbortController();
    const timeout = createStreamTimeoutController(100, 10, user.signal);
    vi.stubGlobal('fetch', (_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    user.abort();
    try {
      await expect(streamOpenRouter('key', 'openrouter/free', messages, params, () => {}, timeout.signal))
        .rejects.toMatchObject({ failureKind: 'cancelled', retryable: false });
      expect(timeout.didTtftTimeout()).toBe(false);
      expect(timeout.wasExternallyAborted()).toBe(true);
    } finally { timeout.cleanup(); }
  });
});
