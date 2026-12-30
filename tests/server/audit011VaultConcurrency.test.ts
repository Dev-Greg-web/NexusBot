import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addApiKey, listKeysMeta, markKeyCooldown, markKeyUsed, withVaultLock } from '../../shared/security/secrets.ts';
import { runWithKeyRotation } from '../../shared/security/keyRotation.ts';
import { ProviderCallError } from '../../shared/providers/sse.ts';

describe('AUDIT-011: secret vault concurrency & withVaultLock', () => {
  let tmpDir: string;
  let origVaultPath: string | undefined;
  let origKeyPath: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit011-'));
    origVaultPath = process.env.NEXUS_VAULT_PATH;
    origKeyPath = process.env.NEXUS_MASTER_KEY_PATH;
    process.env.NEXUS_VAULT_PATH = path.join(tmpDir, 'vault.enc.json');
    process.env.NEXUS_MASTER_KEY_PATH = path.join(tmpDir, 'master.key');
  });

  afterEach(() => {
    if (origVaultPath === undefined) delete process.env.NEXUS_VAULT_PATH;
    else process.env.NEXUS_VAULT_PATH = origVaultPath;
    if (origKeyPath === undefined) delete process.env.NEXUS_MASTER_KEY_PATH;
    else process.env.NEXUS_MASTER_KEY_PATH = origKeyPath;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('recovers withVaultLock chain after a thrown error', async () => {
    await expect(withVaultLock(() => { throw new Error('boom'); })).rejects.toThrow('boom');
    const next = await withVaultLock(() => 'recovered');
    expect(next).toBe('recovered');
  });

  it('preserves active cooldown when markKeyUsed finishes concurrently after 429', async () => {
    const added = addApiKey('openrouter', 'Key A', 'sk-or-test-key-111111');
    markKeyCooldown('openrouter', added.id, 60, 'Rate limited');
    markKeyUsed('openrouter', added.id);

    const meta = listKeysMeta('openrouter').find((k) => k.id === added.id);
    expect(meta?.status).toBe('cooldown');
    expect(meta?.cooldownUntil).toBeGreaterThan(Date.now());
    expect(meta?.lastUsedAt).toBeTruthy();
  });

  it('serializes concurrent runWithKeyRotation cooldown & usage updates without losing state', async () => {
    const k1 = addApiKey('openrouter', 'Key 1', 'sk-or-test-aaaa1111');
    const p1 = runWithKeyRotation(
      'openrouter',
      async () => {
        await new Promise((r) => setTimeout(r, 25));
        return 'ok';
      },
      () => false,
    );
    const p2 = runWithKeyRotation(
      'openrouter',
      async () => {
        throw new ProviderCallError('Too many requests', false, 429);
      },
      () => false,
    ).catch(() => '429');

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('ok');
    expect(r2).toBe('429');
    const meta = listKeysMeta('openrouter').find((k) => k.id === k1.id);
    expect(meta?.status).toBe('cooldown');
  });
});
