import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _setAgyQuotaStorePathForTest,
  checkAgyAvailability,
  clearAgyCooldown,
  getAgyQuotaStatus,
  recordAgyRequest,
  runWithAgyQuota,
  updateAgyQuotaSettings,
} from '../../modules/router/agyQuotaTracker.ts';
import { rankCandidates, resetHealthRanker } from '../../modules/router/providerHealthRanker.ts';
import { buildFastDefaultCandidates } from '../../modules/router/routerCandidates.ts';
import { getAntigravityStatus, testAntigravityConnection } from '../../shared/providers/antigravity.ts';
import { clearKeyCooldown, clearKeyModelCooldownsForTests } from '../../shared/security/keyRotation.ts';
import {
  addApiKey,
  listKeysMeta,
  markKeyCooldown,
  updateApiKeyMeta,
} from '../../shared/security/secrets.ts';

describe('AGY quota tracker, priority routing & key label masking', () => {
  const prevEnv = { ...process.env };
  let tempDir = '';

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'nexus-agy-quota-'));
    _setAgyQuotaStorePathForTest(path.join(tempDir, 'agy-quota-settings.json'));
    process.env.NEXUS_RUNTIME_MODE = 'local';
    process.env.NEXUS_SECRETS_PATH = path.join(tempDir, 'secrets.enc.json');
    process.env.NEXUS_MASTER_KEY_PATH = path.join(tempDir, 'master.key');
    resetHealthRanker();
    clearKeyModelCooldownsForTests();
  });

  afterEach(() => {
    _setAgyQuotaStorePathForTest(null);
    process.env = { ...prevEnv };
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('blocks agy when maxRequestsPerHour or maxRequestsPerDay is reached and rolls over cleanly', () => {
    const t0 = new Date(2027, 0, 2, 10, 15, 0).getTime();
    updateAgyQuotaSettings({ maxRequestsPerHour: 2, maxRequestsPerDay: 3, enabled: true }, t0);

    expect(checkAgyAvailability(t0).allowed).toBe(true);
    recordAgyRequest(t0);
    recordAgyRequest(t0);

    const hourlyBlocked = checkAgyAvailability(t0);
    expect(hourlyBlocked.allowed).toBe(false);
    if (!hourlyBlocked.allowed) expect(hourlyBlocked.code).toBe('hourly_limit');

    // Next hour resets hourly counter, daily counter stays 2/3
    const nextHour = t0 + 60 * 60 * 1000;
    expect(checkAgyAvailability(nextHour).allowed).toBe(true);
    recordAgyRequest(nextHour);

    const dailyBlocked = checkAgyAvailability(nextHour);
    expect(dailyBlocked.allowed).toBe(false);
    if (!dailyBlocked.allowed) expect(dailyBlocked.code).toBe('daily_limit');

    // Next day resets both counters
    const nextDay = new Date(2027, 0, 3, 1, 0, 0).getTime();
    expect(checkAgyAvailability(nextDay).allowed).toBe(true);
    expect(getAgyQuotaStatus(nextDay).usage.dayCount).toBe(0);
  });

  it('sets automatic cooldown after quota exceeded error and clears cleanly', async () => {
    const t0 = Date.now();
    updateAgyQuotaSettings({ cooldownMinutesOnLimit: 15, enabled: true }, t0);

    await expect(
      runWithAgyQuota(async () => {
        throw new Error('429 quota exceeded for antigravity account');
      }, t0),
    ).rejects.toThrow(/quota exceeded/i);

    const afterErr = checkAgyAvailability(t0 + 1000);
    expect(afterErr.allowed).toBe(false);
    if (!afterErr.allowed) expect(afterErr.code).toBe('cooldown');

    const cleared = clearAgyCooldown(t0 + 2000);
    expect(cleared.cooldownUntil).toBeNull();
    expect(checkAgyAvailability(t0 + 2000).allowed).toBe(true);
  });

  it('prioritizes agy before API keys in local mode and returns unavailable_in_cloud in cloud mode', async () => {
    updateAgyQuotaSettings({
      enabled: true,
      prioritizeAgyBeforeApi: true,
      preferredModel: 'gemini-4-hydrogen',
    });

    const localCandidates = buildFastDefaultCandidates({
      includeAntigravity: true,
      includeGroq: false,
      includeOllama: false,
    });
    expect(localCandidates[0]).toEqual({ provider: 'antigravity', modelId: 'gemini-4-hydrogen' });

    const rankedLocal = rankCandidates([
      { provider: 'gemini', modelId: 'gemini-helium' },
      { provider: 'antigravity', modelId: 'gemini-4-hydrogen' },
    ]);
    expect(rankedLocal[0].provider).toBe('antigravity');

    // Cloud mode skips agy and reports unavailable_in_cloud
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const cloudCandidates = buildFastDefaultCandidates({
      includeAntigravity: true,
      includeGroq: false,
      includeOllama: false,
    });
    expect(cloudCandidates.some((c) => c.provider === 'antigravity')).toBe(false);

    const avail = checkAgyAvailability();
    expect(avail.allowed).toBe(false);
    if (!avail.allowed) expect(avail.code).toBe('unavailable_in_cloud');

    const status = await getAntigravityStatus();
    expect(status.configured).toBe(false);
    expect(status.message).toContain('unavailable_in_cloud');

    const testRes = await testAntigravityConnection();
    expect(testRes.ok).toBe(false);
    expect(testRes.message).toContain('unavailable_in_cloud');
  });

  it('stores and updates key labels without leaking full secret and clears cooldown status', () => {
    const secret1 = 'AIzaSyTEST-SECRET-KEY-ONE-9876';
    const secret2 = 'AIzaSyTEST-SECRET-KEY-TWO-1234';
    const added1 = addApiKey('gemini', 'Konto Główne', secret1);
    addApiKey('gemini', 'Konto #2 — Hydrogen', secret2);

    const updated = updateApiKeyMeta('gemini', added1.id, { label: 'Konto Główne #1' });
    expect(updated.find((k) => k.id === added1.id)?.label).toBe('Konto Główne #1');

    markKeyCooldown('gemini', added1.id, 120, 'rate limit 429');
    const onCd = listKeysMeta('gemini').find((k) => k.id === added1.id);
    expect(onCd?.status).toBe('cooldown');
    expect(onCd?.cooldownUntil).toBeGreaterThan(Date.now());

    clearKeyCooldown('gemini', added1.id);
    const meta = listKeysMeta('gemini');
    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain(secret1);
    expect(serialized).not.toContain(secret2);
    expect(meta.find((k) => k.id === added1.id)?.status).toBe('active');
    expect(meta.find((k) => k.id === added1.id)?.maskedKey).toContain('9876');
    expect(meta.find((k) => k.label === 'Konto #2 — Hydrogen')?.maskedKey).toContain('1234');
  });
});
