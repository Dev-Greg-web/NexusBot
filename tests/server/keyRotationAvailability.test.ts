import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderCallError } from '../../shared/providers/sse.ts';
import { runWithKeyRotation } from '../../shared/security/keyRotation.ts';
import { addApiKey, listKeysMeta, markKeyCooldown } from '../../shared/security/secrets.ts';

const tempDirs: string[] = [];
const prevEnv = {
  vault: process.env.NEXUS_VAULT_PATH,
  master: process.env.NEXUS_MASTER_KEY_PATH,
  orKey: process.env.OPENROUTER_API_KEY,
};

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-key-rot-'));
  tempDirs.push(dir);
  process.env.NEXUS_VAULT_PATH = join(dir, 'vault.enc.json');
  process.env.NEXUS_MASTER_KEY_PATH = join(dir, 'master.key');
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => {
  vi.useRealTimers();
  if (prevEnv.vault === undefined) delete process.env.NEXUS_VAULT_PATH;
  else process.env.NEXUS_VAULT_PATH = prevEnv.vault;
  if (prevEnv.master === undefined) delete process.env.NEXUS_MASTER_KEY_PATH;
  else process.env.NEXUS_MASTER_KEY_PATH = prevEnv.master;
  if (prevEnv.orKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = prevEnv.orKey;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('runWithKeyRotation availability & diagnostics', () => {
  it('1. reports not configured when no key exists', async () => {
    await expect(runWithKeyRotation('openrouter', async () => 'ok', () => false))
      .rejects.toThrow('openrouter API key is not configured.');
  });

  it('2. uses a valid configured key and returns result', async () => {
    addApiKey('openrouter', 'Key1', 'sk-or-dummy-valid-1111');
    const res = await runWithKeyRotation('openrouter', async (key) => `used:${key.slice(-4)}`, () => false);
    expect(res).toBe('used:1111');
  });

  it('3. skips a key on cooldown and reports cooldown when no other key exists', async () => {
    const k1 = addApiKey('openrouter', 'Key1', 'sk-or-dummy-cool-1111');
    markKeyCooldown('openrouter', k1.id, 30, '429 rate limit');
    await expect(runWithKeyRotation('openrouter', async () => 'ok', () => false))
      .rejects.toThrow(/All openrouter API keys are on cooldown \(next retry in \d+s\)\./);
  });

  it('4. rotates to the next usable key when the first key returns 429', async () => {
    addApiKey('openrouter', 'Key1', 'sk-or-dummy-rot-1111');
    addApiKey('openrouter', 'Key2', 'sk-or-dummy-rot-2222');
    const seen: string[] = [];
    const res = await runWithKeyRotation('openrouter', async (key) => {
      seen.push(key.slice(-4));
      if (key.endsWith('1111')) throw new ProviderCallError('Rate limit', true, 429);
      return 'rotated-ok';
    }, () => false);
    expect(res).toBe('rotated-ok');
    expect(seen).toEqual(['1111', '2222']);
    expect(listKeysMeta('openrouter').find((k) => k.label === 'Key1')?.status).toBe('cooldown');
  });

  it('5. reports cooldown error when all keys are on cooldown', async () => {
    const k1 = addApiKey('openrouter', 'Key1', 'sk-or-dummy-all-1111');
    const k2 = addApiKey('openrouter', 'Key2', 'sk-or-dummy-all-2222');
    markKeyCooldown('openrouter', k1.id, 40, '429');
    markKeyCooldown('openrouter', k2.id, 20, '429');
    await expect(runWithKeyRotation('openrouter', async () => 'ok', () => false))
      .rejects.toThrow(/All openrouter API keys are on cooldown/);
  });

  it('6. marks key on cooldown on HTTP 429', async () => {
    addApiKey('openrouter', 'Key1', 'sk-or-dummy-429-1111');
    await expect(runWithKeyRotation('openrouter', async () => {
      throw new ProviderCallError('Too many requests', true, 429);
    }, () => false)).rejects.toThrow(/Too many requests/);
    expect(listKeysMeta('openrouter')[0].status).toBe('cooldown');
  });

  it('7. marks key invalid on HTTP 401/403 and rotates to next key', async () => {
    addApiKey('openrouter', 'Key1', 'sk-or-dummy-401-1111');
    addApiKey('openrouter', 'Key2', 'sk-or-dummy-403-2222');
    const res = await runWithKeyRotation('openrouter', async (key) => {
      if (key.endsWith('1111')) throw new ProviderCallError('Unauthorized', false, 401);
      return 'recovered-401';
    }, () => false);
    expect(res).toBe('recovered-401');
    expect(listKeysMeta('openrouter').find((k) => k.label === 'Key1')?.status).toBe('invalid');
  });

  it('8. recovers automatically after cooldown expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T16:00:00Z'));
    const k1 = addApiKey('openrouter', 'Key1', 'sk-or-dummy-exp-1111');
    markKeyCooldown('openrouter', k1.id, 10, '429');
    await expect(runWithKeyRotation('openrouter', async () => 'ok', () => false))
      .rejects.toThrow(/on cooldown/);
    vi.advanceTimersByTime(11_000);
    const res = await runWithKeyRotation('openrouter', async () => 'recovered', () => false);
    expect(res).toBe('recovered');
  });
});
