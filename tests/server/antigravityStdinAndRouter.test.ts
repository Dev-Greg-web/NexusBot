import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAntigravityInvocation } from '../../shared/providers/antigravity.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import * as secrets from '../../shared/security/secrets.ts';
import { clearKeyModelCooldownsForTests, isZeroQuota429, runWithKeyRotation } from '../../shared/security/keyRotation.ts';
import { rankCandidates, resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';

describe('Antigravity ENAMETOOLONG fix & Smart Router cooldown/fallback', () => {
  beforeEach(() => {
    clearKeyModelCooldownsForTests();
    resetHealthRanker();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes >40,000 char prompts via stream-json stdin instead of CLI argv', () => {
    const hugePrompt = 'A'.repeat(45_000);
    const inv = buildAntigravityInvocation(hugePrompt, 'default');
    expect(inv.args.join(' ').length).toBeLessThan(100);
    expect(inv.args).toContain('--input-format');
    expect(inv.args).toContain('--output-format');
    expect(inv.args).toContain('stream-json');
    const parsed = JSON.parse(inv.stdinPayload.trim());
    expect(parsed.event).toBe('user');
    expect(parsed.message?.role).toBe('user');
    expect(parsed.message?.content.length).toBe(45_000);
    expect(parsed.message?.content).toBe(hugePrompt);

    const withModel = buildAntigravityInvocation(hugePrompt, 'gemini-4-carbon');
    expect(withModel.args).toContain('--model');
    expect(withModel.args).toContain('gemini-4-carbon');
    expect(withModel.args.join(' ').length).toBeLessThan(120);
  });

  it('detects zero-quota 429 (limit: 0) and skips wasteful key rotation', async () => {
    expect(isZeroQuota429('Quota exceeded: limit: 0 for free_tier_requests')).toBe(true);
    expect(isZeroQuota429('Rate limit exceeded, retry in 20s')).toBe(false);

    vi.spyOn(secrets, 'getUsableKeys').mockReturnValue([
      { id: 'k1', label: 'Key 1', value: 'v1', priority: 0 },
      { id: 'k2', label: 'Key 2', value: 'v2', priority: 1 },
      { id: 'k3', label: 'Key 3', value: 'v3', priority: 2 },
    ]);

    const fn = vi.fn().mockRejectedValue(
      new ProviderCallError('Quota exceeded for metric: limit: 0', true, 429, undefined, 'http_429'),
    );

    await expect(
      runWithKeyRotation('gemini', fn, () => false, { modelId: 'gemini-4-carbon' }),
    ).rejects.toThrow(/limit: 0/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ranks openrouter/free before antigravity after concrete OpenRouter free models', () => {
    const ranked = rankCandidates([
      { provider: 'antigravity', modelId: 'default' },
      { provider: 'openrouter', modelId: 'openrouter/free' },
      { provider: 'openrouter', modelId: 'prime-intellect/intellect-4:free' },
    ]);
    expect(ranked[0]).toEqual({ provider: 'openrouter', modelId: 'prime-intellect/intellect-4:free' });
    expect(ranked[1]).toEqual({ provider: 'openrouter', modelId: 'openrouter/free' });
    expect(ranked[2]).toEqual({ provider: 'antigravity', modelId: 'default' });
  });
});
