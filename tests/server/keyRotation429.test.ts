import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ProviderCallError } from '../../shared/providers/sse.ts';

const markKeyCooldown = vi.fn();
const markKeyUsed = vi.fn();
const markKeyInvalid = vi.fn();

vi.mock('../../shared/security/secrets.ts', () => ({
  getUsableKeys: () => [{ id: 'k1', label: 'Primary', value: 'sk-test-1' }],
  listKeysMeta: () => [{ id: 'k1', label: 'Primary', enabled: true, status: 'ok' }],
  markKeyCooldown: (...args: unknown[]) => markKeyCooldown(...args),
  markKeyInvalid: (...args: unknown[]) => markKeyInvalid(...args),
  markKeyUsed: (...args: unknown[]) => markKeyUsed(...args),
  withVaultLock: async (fn: () => unknown) => fn(),
}));

import { runWithKeyRotation } from '../../shared/security/keyRotation.ts';

describe('runWithKeyRotation skipKeyCooldownOn429', () => {
  beforeEach(() => {
    markKeyCooldown.mockClear();
    markKeyUsed.mockClear();
    markKeyInvalid.mockClear();
  });

  it('does not lock the OpenRouter key on cooldown when skipKeyCooldownOn429 is true', async () => {
    await expect(
      runWithKeyRotation(
        'openrouter',
        async () => {
          throw new ProviderCallError('Rate limit exceeded', true, 429);
        },
        () => false,
        { skipKeyCooldownOn429: true },
      ),
    ).rejects.toThrow('Rate limit exceeded');

    expect(markKeyCooldown).not.toHaveBeenCalled();
  });

  it('still cools down the key on 429 when skipKeyCooldownOn429 is not set', async () => {
    await expect(
      runWithKeyRotation(
        'openrouter',
        async () => {
          throw new ProviderCallError('Rate limit exceeded', true, 429);
        },
        () => false,
      ),
    ).rejects.toThrow('Rate limit exceeded');

    expect(markKeyCooldown).toHaveBeenCalledOnce();
    expect(markKeyCooldown).toHaveBeenCalledWith('openrouter', 'k1', 60, 'Rate limit exceeded');
  });
});
