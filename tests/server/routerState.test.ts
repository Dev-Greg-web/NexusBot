import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteRouterStateRepository } from '../../shared/database/repositories/sqliteRouterStateRepo.ts';

const tempDirs: string[] = [];
function makeDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-router-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('SqliteRouterStateRepository', () => {
  it('persists settings, cooldowns, and fallback history across DB reopen', () => {
    const dir = makeDir();
    const dbPath = join(dir, 'nexus.db');
    const db1 = initDatabase(dbPath);
    const repo1 = new SqliteRouterStateRepository(db1, join(dir, 'none.json'));

    repo1.updateSettings({ defaultMode: 'free_pool', maxAttempts: 6, cooldownSeconds: 120, requestTimeoutMs: 45000 });
    repo1.markCooldown('gemini:gemini-2.5-pro', '429 rate limit', 60);
    repo1.recordFallback({
      botId: 'b1',
      botName: 'Core',
      fromModel: 'gemini / gemini-2.5-pro',
      toModel: 'openrouter / openrouter/free',
      provider: 'openrouter',
      reason: '429 rate limit',
      status: 'success',
    });
    closeDatabase();

    const db2 = initDatabase(dbPath);
    const repo2 = new SqliteRouterStateRepository(db2, join(dir, 'none.json'));
    expect(repo2.getSettings()).toEqual({ defaultMode: 'free_pool', maxAttempts: 6, cooldownSeconds: 120, requestTimeoutMs: 45000 });
    expect(repo2.isOnCooldown('gemini:gemini-2.5-pro')).toBe(true);
    expect(repo2.getActiveCooldowns()).toHaveLength(1);
    expect(repo2.getFallbackHistory()).toHaveLength(1);
    expect(repo2.getFallbackHistory()[0].status).toBe('success');

    repo2.clearFallbackHistory();
    expect(repo2.getFallbackHistory()).toHaveLength(0);
  });

  it('auto-imports legacy .nexus-router-settings.json once when empty', () => {
    const dir = makeDir();
    const legacy = join(dir, '.nexus-router-settings.json');
    writeFileSync(legacy, JSON.stringify({ defaultMode: 'manual', maxAttempts: 2, cooldownSeconds: 30, requestTimeoutMs: 15000 }));
    const db = initDatabase(join(dir, 'nexus.db'));
    const repo = new SqliteRouterStateRepository(db, legacy);
    expect(repo.getSettings()).toEqual({ defaultMode: 'manual', maxAttempts: 2, cooldownSeconds: 30, requestTimeoutMs: 15000 });
  });

  it('removes expired cooldowns automatically', () => {
    const dir = makeDir();
    const db = initDatabase(join(dir, 'nexus.db'));
    const repo = new SqliteRouterStateRepository(db, join(dir, 'none.json'));
    repo.markCooldown('openrouter:m1', 'timeout', -5);
    expect(repo.isOnCooldown('openrouter:m1')).toBe(false);
    expect(repo.getActiveCooldowns()).toHaveLength(0);
  });

  it('binds botId and botName cleanly in SQLite when recording fallback transitions', () => {
    const dir = makeDir();
    const db = initDatabase(join(dir, 'nexus.db'));
    const repo = new SqliteRouterStateRepository(db, join(dir, 'none.json'));

    repo.recordFallback({
      botId: 'nexus-live',
      botName: 'NEXUS LIVE',
      fromModel: 'openrouter / free-a',
      toModel: 'openrouter / free-b',
      provider: 'openrouter',
      reason: '429 rate limit',
      status: 'failed',
    });
    repo.recordFallback({
      botId: 'nexus-live',
      botName: 'NEXUS LIVE',
      fromModel: 'openrouter / free-b',
      toModel: 'openrouter / openrouter/free',
      provider: 'openrouter',
      reason: '429 rate limit',
      status: 'success',
    });

    const history = repo.getFallbackHistory();
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      botId: 'nexus-live',
      botName: 'NEXUS LIVE',
      fromModel: 'openrouter / free-b',
      toModel: 'openrouter / openrouter/free',
      provider: 'openrouter',
      status: 'success',
    });
    expect(history[1]).toMatchObject({
      botId: 'nexus-live',
      botName: 'NEXUS LIVE',
      fromModel: 'openrouter / free-a',
      toModel: 'openrouter / free-b',
      provider: 'openrouter',
      status: 'failed',
    });
  });
});
