import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearOpenRouterModelsCache,
  fetchOpenRouterModels,
  isVerifiedFreeModel,
} from '../../shared/providers/openrouter.ts';
import type { CatalogModel } from '../../shared/contracts/types.ts';

afterEach(() => {
  clearOpenRouterModelsCache();
  vi.unstubAllGlobals();
});

describe('OpenRouter dynamic free model verification & caching', () => {
  it('classifies ONLY finite zero input AND output pricing as free (never trusts :free suffix)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            { id: 'vendor/actually-free:free', name: 'Free One', pricing: { prompt: '0', completion: '0' }, context_length: 128000 },
            { id: 'vendor/fake-free:free', name: 'Paid With Free Suffix', pricing: { prompt: '0.000001', completion: '0' } },
            { id: 'vendor/paid', name: 'Paid', pricing: { prompt: '0.000002', completion: '0.000004' } },
            { id: 'vendor/missing-price:free', name: 'Missing Price' },
            { id: 'vendor/partial-price:free', name: 'Partial Price', pricing: { prompt: '0' } },
          ],
        }),
      }),
    );

    const models = await fetchOpenRouterModels('test-key', { forceRefresh: true });
    const freeIds = models.filter(isVerifiedFreeModel).map((m) => m.id);
    expect(freeIds).toEqual(['vendor/actually-free:free']);
  });

  it('handles empty catalog cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) }));
    const models = await fetchOpenRouterModels('test-key', { forceRefresh: true });
    expect(models).toEqual([]);
  });

  it('surfaces endpoint errors on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    await expect(fetchOpenRouterModels('test-key', { forceRefresh: true })).rejects.toThrow('429');
  });

  it('caches results and bypasses cache on forceRefresh', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ id: 'm1', name: 'M1', pricing: { prompt: '0', completion: '0' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await fetchOpenRouterModels('k1');
    await fetchOpenRouterModels('k1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await fetchOpenRouterModels('k1', { forceRefresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never classifies non-openrouter or missing-price models as verified free', () => {
    const base: CatalogModel = {
      provider: 'openrouter',
      id: 'x:free',
      displayName: 'X',
      pricingInput: null,
      pricingOutput: null,
      isFree: true,
      available: true,
      supportsStreaming: true,
      capabilities: [],
    };
    expect(isVerifiedFreeModel(base)).toBe(false);
    expect(isVerifiedFreeModel({ ...base, provider: 'gemini', pricingInput: 0, pricingOutput: 0 })).toBe(false);
  });
});
