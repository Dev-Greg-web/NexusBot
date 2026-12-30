import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { evaluateLiveModelAccess, GEMINI_LIVE_WARNING_TEXT } from '../../modules/nexus-live/liveCostPolicy.ts';
import { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { DEFAULT_LIVE_CONFIG } from '../../modules/nexus-live/liveTypes.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import { _clearModelCatalogCacheForTest, updateModelCatalogCache } from '../../modules/tasks/modelCapabilities.ts';
import { TaskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';

const tempDirs: string[] = [];

function createTestEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-live-session-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const usageRepo = new SqliteUsageRepository(db);
  const resources = new TaskResourceCoordinator();
  const manager = new LiveSessionManager({
    usageRepo: () => usageRepo,
    resources,
  });
  return { dir, db, usageRepo, resources, manager };
}

afterEach(() => {
  if (killSwitch.isStopped()) killSwitch.release();
  _clearModelCatalogCacheForTest();
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('LiveSessionManager state machine & safety', () => {
  it('starts, restores existing ACTIVE session, retries from ERROR, and creates new after ENDED', () => {
    const { manager } = createTestEnv();
    try {
      expect(manager.getSnapshot().state).toBe('IDLE');
      const first = manager.startOrRestore();
      expect(first.state).toBe('ACTIVE');
      expect(first.sessionId).toBeTruthy();

      const restored = manager.startOrRestore();
      expect(restored.sessionId).toBe(first.sessionId);

      manager.setState('ERROR', 'test_error');
      const stillErr = manager.startOrRestore();
      expect(stillErr.state).toBe('ERROR');

      const retried = manager.retry();
      expect(retried.state).toBe('ACTIVE');
      expect(retried.lastError).toBeNull();
      expect(retried.sessionId).toBe(first.sessionId);

      const stopped = manager.stop('done');
      expect(stopped.state).toBe('ENDED');

      const second = manager.startOrRestore();
      expect(second.state).toBe('ACTIVE');
      expect(second.sessionId).not.toBe(first.sessionId);
    } finally {
      manager.dispose();
    }
  });

  it('barge-in aborts in-flight turn and increments bargeIns metric', () => {
    const { manager } = createTestEnv();
    try {
      manager.startOrRestore();
      const turn = manager.beginTurn();
      expect(turn.signal.aborted).toBe(false);
      const snap = manager.bargeIn('user_spoke');
      expect(turn.signal.aborted).toBe(true);
      expect(snap.metrics.bargeIns).toBe(1);
    } finally {
      manager.dispose();
    }
  });

  it('Emergency Stop revokes desktop consent, aborts turn, sets PAUSED, and releases desktop lock', () => {
    const { manager, resources } = createTestEnv();
    try {
      manager.startOrRestore();
      const consent = manager.setDesktopConsent(true);
      expect(consent.ok).toBe(true);
      expect(resources.isResourceHeld('desktop')).toBe(true);

      const turn = manager.beginTurn();
      killSwitch.activate('test_estop');

      const snap = manager.getSnapshot();
      expect(snap.state).toBe('PAUSED');
      expect(snap.desktopConsentGranted).toBe(false);
      expect(resources.isResourceHeld('desktop')).toBe(false);
      expect(turn.signal.aborted).toBe(true);
    } finally {
      killSwitch.release();
      manager.dispose();
    }
  });

  it('records usage via SqliteUsageRepository and tracks estimated spend', () => {
    const { manager, usageRepo } = createTestEnv();
    try {
      updateModelCatalogCache([
        {
          provider: 'openrouter',
          id: 'test/paid',
          displayName: 'Paid',
          available: true,
          capabilities: [],
          supportsStreaming: true,
          pricingInput: 0.001,
          pricingOutput: 0.002,
          isFree: false,
        },
      ]);
      manager.startOrRestore();
      const spend = manager.recordModelUsage({
        provider: 'openrouter',
        model: 'test/paid',
        usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        processingMs: 120,
      });
      expect(spend).toBeGreaterThan(0);
      expect(manager.getSnapshot().estimatedSpendUsd).toBe(spend);
      expect(usageRepo.listLedger(10).length).toBe(1);
    } finally {
      manager.dispose();
    }
  });
});

describe('Live cost policy', () => {
  it('blocks paid, unknown price, and Gemini Live in FREE_ONLY', () => {
    const cfg = { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY' as const };
    expect(
      evaluateLiveModelAccess({
        config: cfg,
        provider: 'openrouter',
        modelId: 'meta/free',
        pricingInput: 0,
        pricingOutput: 0,
        isFree: true,
        currentSessionSpendUsd: 0,
      }).allowed,
    ).toBe(true);

    expect(
      evaluateLiveModelAccess({
        config: cfg,
        provider: 'openrouter',
        modelId: 'openai/gpt-4o',
        pricingInput: 0.005,
        pricingOutput: 0.015,
        isFree: false,
        currentSessionSpendUsd: 0,
      }).code,
    ).toBe('FREE_ONLY_PAID_BLOCKED');

    expect(
      evaluateLiveModelAccess({
        config: cfg,
        provider: 'openrouter',
        modelId: 'unknown/model',
        pricingInput: null,
        pricingOutput: null,
        isFree: false,
        currentSessionSpendUsd: 0,
      }).code,
    ).toBe('FREE_ONLY_UNKNOWN_PRICE');

    expect(
      evaluateLiveModelAccess({
        config: cfg,
        provider: 'gemini',
        modelId: 'gemini-2.0-flash-live-001',
        pricingInput: 0,
        pricingOutput: 0,
        isFree: true,
        currentSessionSpendUsd: 0,
        isRealtime: true,
      }).code,
    ).toBe('FREE_ONLY_GEMINI_LIVE_BLOCKED');
  });

  it('requires opt-in, warning, paidApiEnabled, and caps for Gemini Live in HYBRID', () => {
    const base = {
      ...DEFAULT_LIVE_CONFIG,
      costPolicyMode: 'HYBRID' as const,
      paidApiEnabled: true,
      sessionSpendLimitUsd: 1,
      geminiMaxDurationSec: 60,
    };
    const blocked = evaluateLiveModelAccess({
      config: base,
      provider: 'gemini',
      modelId: 'gemini-2.0-flash-live-001',
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
      currentSessionSpendUsd: 0,
      isRealtime: true,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.code).toBe('HYBRID_OPT_IN_REQUIRED');
    expect(blocked.reason).toBe(GEMINI_LIVE_WARNING_TEXT);

    const allowed = evaluateLiveModelAccess({
      config: { ...base, geminiLiveOptIn: true, geminiLiveWarningAccepted: true },
      provider: 'gemini',
      modelId: 'gemini-2.0-flash-live-001',
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
      currentSessionSpendUsd: 0,
      isRealtime: true,
    });
    expect(allowed.allowed).toBe(true);
  });
});
