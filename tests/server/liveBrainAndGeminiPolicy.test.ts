import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { GeminiLiveAdapter, type GeminiLiveWsLike } from '../../modules/nexus-live/geminiLiveAdapter.ts';
import { routeLiveBrainTurn } from '../../modules/nexus-live/liveBrainRouter.ts';
import { LiveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { DEFAULT_LIVE_CONFIG } from '../../modules/nexus-live/liveTypes.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import type { RouteRequest } from '../../modules/router/router.ts';
import { TaskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';

class FakeSocket extends EventEmitter implements GeminiLiveWsLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', 1000, Buffer.from('closed'));
  }
  openNow(): void {
    this.readyState = 1;
    this.emit('open');
  }
}

const tempDirs: string[] = [];

function createEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-live-brain-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const usageRepo = new SqliteUsageRepository(db);
  const manager = new LiveSessionManager({
    usageRepo: () => usageRepo,
    resources: new TaskResourceCoordinator(),
  });
  manager.startOrRestore();
  return { db, usageRepo, manager };
}

function makeRequest(overrides: Partial<RouteRequest> = {}): RouteRequest {
  return {
    botId: 'live-bot',
    botName: 'Live Bot',
    mode: 'auto_fallback',
    primary: { provider: 'openrouter', modelId: 'paid/model' },
    fallbacks: [{ provider: 'openrouter', modelId: 'free/model' }],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: { temperature: 0.7, maxTokens: 512 },
    messages: [{ role: 'user', content: 'Cześć' }],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  if (killSwitch.isStopped()) killSwitch.release();
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('liveBrainRouter', () => {
  it('never falls back to paid in FREE_ONLY and only routes verified free candidates', async () => {
    const { manager } = createEnv();
    try {
      let seenPrimary: string | undefined;
      const result = await routeLiveBrainTurn({
        request: makeRequest(),
        config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY' },
        sessionManager: manager,
        deps: {
          getSecret: (p) => (p === 'openrouter' ? 'sk-or-test' : null),
          fetchOpenRouterModels: async () => [
            {
              provider: 'openrouter',
              id: 'paid/model',
              displayName: 'Paid',
              available: true,
              capabilities: [],
              supportsStreaming: true,
              pricingInput: 0.01,
              pricingOutput: 0.02,
              isFree: false,
            },
            {
              provider: 'openrouter',
              id: 'free/model',
              displayName: 'Free',
              available: true,
              capabilities: [],
              supportsStreaming: true,
              pricingInput: 0,
              pricingOutput: 0,
              isFree: true,
            },
          ],
          routeStream: async (req, emit) => {
            seenPrimary = req.primary?.modelId;
            emit({ type: 'delta', text: 'Hej!' });
            emit({
              type: 'done',
              provider: 'openrouter',
              modelId: 'free/model',
              usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            });
          },
        },
      });
      expect(result.ok).toBe(true);
      expect(seenPrimary).toBe('free/model');
      expect(result.text).toBe('Hej!');
      expect(result.blockedReasons?.length).toBe(1);
    } finally {
      manager.dispose();
    }
  });

  it('returns clear Polish error when no verified free model is available', async () => {
    const { manager } = createEnv();
    try {
      const routeStream = vi.fn();
      const result = await routeLiveBrainTurn({
        request: makeRequest({ fallbacks: [] }),
        config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY' },
        sessionManager: manager,
        deps: {
          getSecret: () => 'sk-or-test',
          fetchOpenRouterModels: async () => [
            {
              provider: 'openrouter',
              id: 'paid/model',
              displayName: 'Paid',
              available: true,
              capabilities: [],
              supportsStreaming: true,
              pricingInput: 0.01,
              pricingOutput: 0.02,
              isFree: false,
            },
          ],
          routeStream,
        },
      });
      expect(result.ok).toBe(false);
      expect(routeStream).not.toHaveBeenCalled();
      expect(result.error).toMatch(/FREE_ONLY/);
    } finally {
      manager.dispose();
    }
  });

  it('includes verified catalog free models in free_pool fallback with explicit ids first and deduplication', async () => {
    const { manager } = createEnv();
    try {
      let seenReq: RouteRequest | undefined;
      const result = await routeLiveBrainTurn({
        request: makeRequest({ mode: 'free_pool', primary: undefined, fallbacks: [], freePoolIds: ['free/b'], useOpenRouterFreeAuto: true }),
        config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY' },
        sessionManager: manager,
        deps: {
          getSecret: () => 'sk-or-test',
          fetchOpenRouterModels: async () => [
            { provider: 'openrouter', id: 'paid/x', displayName: 'Paid', available: true, capabilities: [], supportsStreaming: true, pricingInput: 0.01, pricingOutput: 0.02, isFree: false },
            { provider: 'openrouter', id: 'free/a', displayName: 'Free A', available: true, capabilities: [], supportsStreaming: true, pricingInput: 0, pricingOutput: 0, isFree: true },
            { provider: 'openrouter', id: 'free/b', displayName: 'Free B', available: true, capabilities: [], supportsStreaming: true, pricingInput: 0, pricingOutput: 0, isFree: true },
          ],
          routeStream: async (req, emit) => {
            seenReq = req;
            emit({ type: 'delta', text: 'OK' });
            emit({ type: 'done', provider: 'openrouter', modelId: 'free/b', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } });
          },
        },
      });
      expect(result.ok).toBe(true);
      expect(seenReq?.primary?.modelId).toBe('free/b');
      expect(seenReq?.fallbacks?.map((f) => f.modelId)).toEqual(['free/a']);
    } finally {
      manager.dispose();
    }
  });
});

describe('GeminiLiveAdapter policy & lifecycle', () => {
  it('blocks connect in FREE_ONLY and in HYBRID without opt-in/warning/caps', async () => {
    const events: string[] = [];
    const adapter = new GeminiLiveAdapter({
      getApiKey: () => 'gem-test-key',
      createSocket: () => {
        throw new Error('should not open socket');
      },
    });

    await expect(
      adapter.connect({
        config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'FREE_ONLY' },
        currentSessionSpendUsd: 0,
        onEvent: (e) => events.push(e.type),
      }),
    ).rejects.toThrow(/FREE_ONLY/);

    await expect(
      adapter.connect({
        config: { ...DEFAULT_LIVE_CONFIG, costPolicyMode: 'HYBRID', paidApiEnabled: true },
        currentSessionSpendUsd: 0,
        onEvent: (e) => events.push(e.type),
      }),
    ).rejects.toThrow(/UWAGA/);
    expect(events).toContain('error');
  });

  it('connects when gated properly, enforces hard duration timer, and disconnects on interrupt', async () => {
    vi.useFakeTimers();
    let sock!: FakeSocket;
    const events: Array<{ type: string; code?: string; reason?: string }> = [];
    const adapter = new GeminiLiveAdapter({
      getApiKey: () => 'gem-test-key',
      createSocket: () => {
        sock = new FakeSocket();
        return sock;
      },
    });

    const connectPromise = adapter.connect({
      config: {
        ...DEFAULT_LIVE_CONFIG,
        costPolicyMode: 'HYBRID',
        paidApiEnabled: true,
        geminiLiveOptIn: true,
        geminiLiveWarningAccepted: true,
        sessionSpendLimitUsd: 0.5,
        geminiMaxDurationSec: 30,
      },
      currentSessionSpendUsd: 0,
      onEvent: (e) => events.push(e),
    });
    sock.openNow();
    await connectPromise;
    expect(adapter.getTelemetry().connected).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(sock.closed).toBe(true);
    expect(events.some((e) => e.code === 'DURATION_LIMIT_EXCEEDED')).toBe(true);
  });

  it('disconnects cleanly when Emergency Stop activates', async () => {
    let sock!: FakeSocket;
    const adapter = new GeminiLiveAdapter({
      getApiKey: () => 'gem-test-key',
      createSocket: () => {
        sock = new FakeSocket();
        return sock;
      },
    });

    const connectPromise = adapter.connect({
      config: {
        ...DEFAULT_LIVE_CONFIG,
        costPolicyMode: 'HYBRID',
        paidApiEnabled: true,
        geminiLiveOptIn: true,
        geminiLiveWarningAccepted: true,
        sessionSpendLimitUsd: 1,
        geminiMaxDurationSec: 60,
      },
      currentSessionSpendUsd: 0,
      onEvent: () => {},
    });
    sock.openNow();
    await connectPromise;
    killSwitch.activate('test_gemini_estop');
    expect(sock.closed).toBe(true);
    expect(adapter.getTelemetry().connected).toBe(false);
  });
});
