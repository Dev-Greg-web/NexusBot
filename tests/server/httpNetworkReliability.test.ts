import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyNetworkError,
  computeBackoffMs,
  fetchWithRetry,
  HttpReliabilityError,
  parseRetryAfterMs,
  safeParseJsonResponse,
} from '../../shared/providers/apiRetry.ts';
import { searchWeb } from '../../modules/tools/webSearch.ts';

describe('HTTP & Network reliability hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies transient, transport, auth, permanent, config, and provider errors accurately', () => {
    expect(classifyNetworkError(null, 401)).toEqual({ category: 'auth', retryable: false });
    expect(classifyNetworkError(null, 403)).toEqual({ category: 'auth', retryable: false });
    expect(classifyNetworkError(null, 400)).toEqual({ category: 'permanent', retryable: false });
    expect(classifyNetworkError(null, 404)).toEqual({ category: 'invalid_model', retryable: false });
    expect(classifyNetworkError(null, 429)).toEqual({ category: 'rate_limit', retryable: true });
    expect(classifyNetworkError(null, 503)).toEqual({ category: 'transient', retryable: true });
    expect(classifyNetworkError(null, 504)).toEqual({ category: 'timeout', retryable: true });
    expect(classifyNetworkError(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }))).toMatchObject({ category: 'transport', retryable: true, code: 'ECONNRESET' });
    expect(classifyNetworkError(Object.assign(new Error('getaddrinfo ENOTFOUND api.example.com'), { code: 'ENOTFOUND' }))).toMatchObject({ category: 'transport', retryable: true, code: 'ENOTFOUND' });
    expect(classifyNetworkError(Object.assign(new Error('temporary dns'), { code: 'EAI_AGAIN' }))).toMatchObject({ category: 'transport', retryable: true, code: 'EAI_AGAIN' });
    expect(classifyNetworkError(Object.assign(new Error('Aborted'), { name: 'AbortError' }))).toMatchObject({ category: 'cancelled', retryable: false });
    expect(classifyNetworkError(Object.assign(new Error('Timeout'), { name: 'TimeoutError' }))).toMatchObject({ category: 'timeout', retryable: true });
    expect(classifyNetworkError(new Error('Invalid URL'))).toMatchObject({ category: 'config', retryable: false });
  });

  it('parses Retry-After seconds & HTTP-date and computes exponential backoff with jitter', () => {
    expect(parseRetryAfterMs('1', 500, 4000)).toBe(1000);
    const futureDate = new Date(Date.now() + 2000).toUTCString();
    const parsedDate = parseRetryAfterMs(futureDate, 500, 4000);
    expect(parsedDate).toBeGreaterThanOrEqual(900);
    expect(parsedDate).toBeLessThanOrEqual(2100);
    expect(computeBackoffMs(0, 100, 1000, () => 0)).toBe(100);
    expect(computeBackoffMs(1, 100, 1000, () => 0.5)).toBe(230);
    expect(computeBackoffMs(5, 100, 500, () => 1)).toBe(500);
  });

  it('recovers after transient ECONNRESET and DNS EAI_AGAIN failures', async () => {
    const econnReset = Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
    const fetcher = vi.fn()
      .mockRejectedValueOnce(econnReset)
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    const res = await fetchWithRetry('https://example.test/data', { method: 'GET' }, {
      fetcher: fetcher as typeof fetch, maxRetries: 1, defaultBackoffMs: 10, jitterFn: () => 0, module: 'test', provider: 'mock',
    });
    expect(res.ok).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);

    const dnsErr = Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' });
    const dnsFetcher = vi.fn()
      .mockRejectedValueOnce(dnsErr)
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    const dnsRes = await fetchWithRetry('https://example.test/dns', { method: 'GET' }, {
      fetcher: dnsFetcher as typeof fetch, maxRetries: 1, defaultBackoffMs: 10, jitterFn: () => 0, module: 'test', provider: 'mock',
    });
    expect(dnsRes.ok).toBe(true);
    expect(dnsFetcher).toHaveBeenCalledTimes(2);
  });

  it('retries HTTP 429, 503, and 504 with bounded retries and returns recovered response', async () => {
    for (const status of [429, 503, 504]) {
      const headers = status === 429 ? { 'retry-after': '0.05' } : undefined;
      const fetcher = vi.fn()
        .mockResolvedValueOnce(new Response('busy', { status, headers }))
        .mockResolvedValueOnce(new Response('recovered', { status: 200 }));
      const res = await fetchWithRetry('https://example.test/api', { method: 'GET' }, {
        fetcher: fetcher as typeof fetch, maxRetries: 1, defaultBackoffMs: 10, jitterFn: () => 0, module: 'test', provider: 'mock',
      });
      expect(res.status).toBe(200);
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  });

  it('NEVER auto-retries non-idempotent POST requests without explicit idempotent flag', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('service down', { status: 503 }));
    const res = await fetchWithRetry('https://example.test/mutate', { method: 'POST', body: '{}' }, {
      fetcher: fetcher as typeof fetch, maxRetries: 2, defaultBackoffMs: 10, module: 'test', provider: 'mock',
    });
    expect(res.status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('NEVER auto-retries auth (401/403) or permanent (400/404) errors', async () => {
    for (const status of [400, 401, 403, 404]) {
      const fetcher = vi.fn().mockResolvedValue(new Response('fail', { status }));
      const res = await fetchWithRetry('https://example.test/item', { method: 'GET' }, {
        fetcher: fetcher as typeof fetch, maxRetries: 2, defaultBackoffMs: 10, module: 'test', provider: 'mock',
      });
      expect(res.status).toBe(status);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('enforces per-request timeout, overall deadline, and immediate AbortSignal cancellation', async () => {
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const abortedFetcher = vi.fn();
    await expect(fetchWithRetry('https://example.test/cancel', { method: 'GET', signal: abortCtrl.signal }, {
      fetcher: abortedFetcher as typeof fetch, maxRetries: 2, module: 'test', provider: 'mock',
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortedFetcher).not.toHaveBeenCalled();

    const slowFetcher = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Request timed out'), { name: 'TimeoutError' })), { once: true });
      }),
    );
    await expect(fetchWithRetry('https://example.test/slow', { method: 'GET' }, {
      fetcher: slowFetcher as typeof fetch, maxRetries: 0, timeoutMs: 40, deadlineMs: 120, module: 'test', provider: 'mock',
    })).rejects.toThrow(/timed out/i);
  });

  it('rejects invalid JSON and empty response bodies via safeParseJsonResponse', async () => {
    await expect(safeParseJsonResponse(new Response('{bad json', { status: 200 }), { module: 'test', provider: 'mock' }))
      .rejects.toBeInstanceOf(HttpReliabilityError);
    await expect(safeParseJsonResponse(new Response('   ', { status: 200 }), { module: 'test', provider: 'mock' }))
      .rejects.toMatchObject({ category: 'provider', retryable: false });
    await expect(safeParseJsonResponse<{ ok: boolean }>(new Response('{"ok":true}', { status: 200 }), { module: 'test', provider: 'mock' }))
      .resolves.toEqual({ ok: true });
  });

  it('recovers searchWeb from transient HTTP 503 and emits secret-free diagnostic log', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('<li class="b_algo"><h2><a href="https://example.org/ok">Recovered</a></h2><p>Snippet</p></li>', { status: 200, headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('<html><body>Verified content</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const results = await searchWeb('reliability test', fetcher as typeof fetch);
    expect(results[0].title).toBe('Recovered');
    expect(warnSpy).toHaveBeenCalledWith('[http-reliability]', expect.objectContaining({
      module: 'web-search',
      provider: 'bing',
      attempts: 2,
      status: 200,
    }));
  });
});
