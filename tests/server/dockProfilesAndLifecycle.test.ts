import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import { isRunTerminal, markRunTerminal, registerActiveRun, unregisterActiveRun } from '../../shared/event-hub/activityWatchdog.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import * as streamers from '../../shared/providers/streamers.ts';
import * as secrets from '../../shared/security/secrets.ts';
import * as routerState from '../../modules/router/routerState.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';

function makeTempDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-dock-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new DatabaseSync(dbPath);
  runMigrations(db);
  return { dir, dbPath, db };
}

describe('Agent Dock IDLE / WORKING independent profiles & persistence', () => {
  const cleanup: string[] = [];

  afterEach(() => {
    while (cleanup.length) rmSync(cleanup.pop()!, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('persists idleProfile and workingProfile independently across restarts', () => {
    const { dir, dbPath, db } = makeTempDb();
    cleanup.push(dir);
    const repo1 = new SqliteActivityRepository(db);

    const afterIdle = repo1.updateCompanionSettings({
      idleProfile: { scale: 1.25, mascotScale: 1.0, opacity: 0.85, glowIntensity: 0.9, showClock: true, alwaysOnTop: true, autoHide: true, animationsEnabled: false },
    });
    expect(afterIdle.idleProfile.scale).toBe(1.25);
    expect(afterIdle.idleProfile.autoHide).toBe(true);
    expect(afterIdle.workingProfile.scale).toBe(1.0);
    expect(afterIdle.workingProfile.autoHide).toBe(false);

    const afterWorking = repo1.updateCompanionSettings({
      workingProfile: { scale: 1.5, mascotScale: 1.35, opacity: 0.98, glowIntensity: 1.6, showClock: true, alwaysOnTop: false, autoHide: false, animationsEnabled: true },
    });
    expect(afterWorking.idleProfile.scale).toBe(1.25);
    expect(afterWorking.idleProfile.showClock).toBe(true);
    expect(afterWorking.idleProfile.alwaysOnTop).toBe(true);
    expect(afterWorking.workingProfile.scale).toBe(1.5);
    expect(afterWorking.workingProfile.mascotScale).toBe(1.35);
    expect(afterWorking.workingProfile.glowIntensity).toBe(1.6);
    expect(afterWorking.workingProfile.alwaysOnTop).toBe(false);
    db.close();

    // Simulate app restart with a fresh DB handle and repository instance
    const db2 = new DatabaseSync(dbPath);
    const repo2 = new SqliteActivityRepository(db2);
    const reloaded = repo2.getCompanionSettings();
    expect(reloaded.idleProfile.scale).toBe(1.25);
    expect(reloaded.idleProfile.autoHide).toBe(true);
    expect(reloaded.idleProfile.animationsEnabled).toBe(false);
    expect(reloaded.workingProfile.scale).toBe(1.5);
    expect(reloaded.workingProfile.mascotScale).toBe(1.35);
    expect(reloaded.workingProfile.alwaysOnTop).toBe(false);
    db2.close();
  });

  it('migrates legacy flat companion_settings without losing existing preferences', () => {
    const { dir, db } = makeTempDb();
    cleanup.push(dir);
    db.prepare(`INSERT INTO companion_settings (id, settings_json, updated_at) VALUES (1, ?, ?)`).run(
      JSON.stringify({ scale: 1.4, mascotScale: 1.2, opacity: 0.88, glowIntensity: 1.3, showClockInIdle: false, alwaysOnTop: false, autoHide: true, animationsEnabled: false }),
      new Date().toISOString(),
    );
    const repo = new SqliteActivityRepository(db);
    const migrated = repo.getCompanionSettings();
    expect(migrated.idleProfile.scale).toBe(1.4);
    expect(migrated.idleProfile.mascotScale).toBe(1.2);
    expect(migrated.idleProfile.showClock).toBe(false);
    expect(migrated.idleProfile.alwaysOnTop).toBe(false);
    expect(migrated.idleProfile.autoHide).toBe(true);
    expect(migrated.workingProfile.scale).toBe(1.4);
    expect(migrated.workingProfile.mascotScale).toBe(1.2);
    expect(migrated.workingProfile.alwaysOnTop).toBe(false);
    db.close();
  });

  it('clamps out-of-range profile values safely', () => {
    const { dir, db } = makeTempDb();
    cleanup.push(dir);
    const repo = new SqliteActivityRepository(db);
    const saved = repo.updateCompanionSettings({
      idleProfile: { scale: 99, mascotScale: 0.1, opacity: 5, glowIntensity: 0, showClock: true, alwaysOnTop: true, autoHide: false, animationsEnabled: true },
    });
    expect(saved.idleProfile.scale).toBe(2.0);
    expect(saved.idleProfile.mascotScale).toBe(0.8);
    expect(saved.idleProfile.opacity).toBe(1.0);
    expect(saved.idleProfile.glowIntensity).toBe(0.5);
    db.close();
  });
});

describe('Agent lifecycle guards & empty MAX_TOKENS handling', () => {
  afterEach(() => vi.restoreAllMocks());

  it('drops stale WORKING events for a runId that already terminated', () => {
    const runId = `run-terminal-${Date.now()}`;
    registerActiveRun(runId, 'nexus-orchestrator');
    unregisterActiveRun(runId);
    markRunTerminal(runId, 'COMPLETED');
    expect(isRunTerminal(runId)).toBe(true);

    const dropped = emitTaskEvent({ type: 'agent.working', agentId: 'nexus-orchestrator', runId, state: 'WORKING', step: 'stale' });
    expect(dropped.seq).toBe(-1);
    expect(dropped.payload).toEqual({ droppedStale: true });
  });

  it('marks cooldown and returns explicit error on empty MAX_TOKENS response', async () => {
    vi.spyOn(secrets, 'getSecret').mockReturnValue('test-key');
    vi.spyOn(secrets, 'getUsableKeys').mockImplementation((provider) => [{ id: `test-${provider}`, label: 'test', value: 'test-key', priority: 0 }]);
    vi.spyOn(routerState, 'getRouterSettings').mockReturnValue({ defaultMode: 'manual', maxAttempts: 1, cooldownSeconds: 10, requestTimeoutMs: 5000 });
    const cdSpy = vi.spyOn(routerState, 'markCooldown').mockImplementation(() => {});
    vi.spyOn(streamers, 'streamGemini').mockResolvedValueOnce({ finishReason: 'length', rawFinishReason: 'MAX_TOKENS', truncated: true });

    const events: RouterEvent[] = [];
    await routeChatStream(
      { botId: 'b1', botName: 'B', mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-4-hydrogen' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 1024 }, messages: [{ role: 'user', content: 'hi' }] },
      (e) => events.push(e),
    );
    expect(cdSpy).toHaveBeenCalledWith('gemini:gemini-4-hydrogen', 'Empty MAX_TOKENS response', expect.any(Number));
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' ? err.message : '').toContain('empty response');
  });
});
