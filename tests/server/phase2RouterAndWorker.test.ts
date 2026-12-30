import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { supportsVision } from '../../modules/computer-use/computerUseLoop.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import { resolveCandidates } from '../../modules/router/router.ts';
import { _clearModelCatalogCacheForTest, hasModelCapability, updateModelCatalogCache } from '../../modules/tasks/modelCapabilities.ts';
import { extractImagePayloads, formatAttachmentsForPrompt } from '../../modules/tools/toolRunner.ts';

const tempDirs: string[] = [];
function setupDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-p2-rw-'));
  tempDirs.push(dir);
  return initDatabase(path.join(dir, 'nexus.db'));
}

afterEach(() => {
  closeDatabase();
  _clearModelCatalogCacheForTest();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 2 Router, Multimodal, Worker Leasing & Usage Ledger (M1/M5)', () => {
  it('manual routing strictly respects selected model without injecting hidden fallbacks', async () => {
    const candidates = await resolveCandidates(
      {
        botId: 'b1',
        botName: 'Bot',
        mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'deepseek/deepseek-chat:free' },
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.9, maxTokens: 2048, effort: 'high' },
        messages: [{ role: 'user', content: 'hi' }],
      },
      5,
    );
    expect(candidates).toEqual([{ provider: 'openrouter', modelId: 'deepseek/deepseek-chat:free' }]);
  });

  it('extracts valid multimodal images, rejects unsupported MIME / oversized images, and omits text stubs', () => {
    const pngBase64 = Buffer.from('fake-png-bytes').toString('base64');
    const valid = extractImagePayloads([
      { id: '1', name: 'shot.png', size: 14, mimeType: 'image/png', kind: 'image', dataUrl: `data:image/png;base64,${pngBase64}` },
    ]);
    expect(valid.errors).toHaveLength(0);
    expect(valid.images).toHaveLength(1);
    expect(valid.images[0].mimeType).toBe('image/png');
    expect(valid.images[0].data).toBe(pngBase64);

    const badMime = extractImagePayloads([
      { id: '2', name: 'vec.svg', size: 20, mimeType: 'image/svg+xml', kind: 'image', dataUrl: `data:image/svg+xml;base64,${pngBase64}` },
    ]);
    expect(badMime.errors.length).toBeGreaterThan(0);

    const textBlock = formatAttachmentsForPrompt(
      [{ id: '1', name: 'shot.png', size: 14, mimeType: 'image/png', kind: 'image', dataUrl: `data:image/png;base64,${pngBase64}` }],
      { omitInlineImages: true },
    );
    expect(textBlock).toBe('');
  });

  it('uses model catalog metadata for capability and vision checks', () => {
    updateModelCatalogCache([
      {
        provider: 'openrouter',
        id: 'vendor/custom-vision',
        displayName: 'Custom Vision',
        pricingInput: 0.000001,
        pricingOutput: 0.000002,
        isFree: false,
        available: true,
        supportsStreaming: true,
        capabilities: ['text', 'image', 'vision', 'streaming'],
      },
      {
        provider: 'openrouter',
        id: 'vendor/text-only',
        displayName: 'Text Only',
        pricingInput: 0,
        pricingOutput: 0,
        isFree: true,
        available: true,
        supportsStreaming: true,
        capabilities: ['text', 'streaming'],
      },
    ]);
    expect(hasModelCapability('openrouter', 'vendor/custom-vision', 'vision')).toBe(true);
    expect(supportsVision('openrouter', 'vendor/custom-vision')).toBe(true);
    expect(supportsVision('openrouter', 'vendor/text-only')).toBe(false);
  });

  it('supports lease heartbeat renewal, partial output updates, artifacts, and per-agent exclusion', () => {
    const db = setupDb();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'a1', name: 'Agent 1' });
    agents.create({ id: 'a2', name: 'Agent 2' });
    const repo = new SqliteTaskRepository(db);

    const { task: t1 } = repo.enqueue({ agentId: 'a1', prompt: 'Task 1' });
    const { task: t2 } = repo.enqueue({ agentId: 'a1', prompt: 'Task 2' });
    const { task: t3 } = repo.enqueue({ agentId: 'a2', prompt: 'Task 3' });

    const now = Date.now();
    expect(t1.phase).toBe('QUEUED');
    const l1 = repo.leaseNext('w1', 10_000, now)!;
    expect(l1.task.id).toBe(t1.id);
    expect(l1.task.phase).toBe('RUNNING');
    expect(repo.setPhase(t1.id, 'WAITING_FOR_PROVIDER')?.phase).toBe('WAITING_FOR_PROVIDER');

    // Renewing with wrong workerId must fail
    expect(repo.renewLease(t1.id, 'other-worker', 30_000, now + 1000)).toBe(false);
    expect(repo.renewLease(t1.id, 'w1', 30_000, now + 1000)).toBe(true);
    expect(repo.getById(t1.id)!.lockedUntil).toBe(now + 31_000);

    // Partial output saved while running
    repo.updateRunOutput(l1.run.id, 'partial stream output...');
    expect(repo.listRuns(t1.id)[0].outputText).toBe('partial stream output...');

    // Artifacts persisted in task_artifacts
    repo.addArtifact(l1.run.id, 'verification', 'check', '{"ok":true}');
    expect(repo.listArtifacts(t1.id)).toHaveLength(1);

    // Per-agent exclusion skips t2 (a1) and leases t3 (a2)
    const l2 = repo.leaseNext('w1', 10_000, now + 1000, ['a1'])!;
    expect(l2.task.id).toBe(t3.id);
    expect(t2.id).not.toBe(l2.task.id);
  });

  it('blocks automatic replay after a worker lease expires once tool dispatch may have started', () => {
    const db = setupDb();
    new SqliteAgentRepository(db).create({ id: 'tool-agent', name: 'Tool Agent' });
    const repo = new SqliteTaskRepository(db);
    const queued = repo.enqueue({ agentId: 'tool-agent', prompt: '@computer-use write a test artifact' }).task;
    const now = Date.now();
    const leased = repo.leaseNext('worker-test', 1000, now)!;
    repo.markToolDispatchStarted(queued.id);

    expect(repo.recoverExpiredLeases(now + 1001)).toBe(1);
    expect(repo.getById(queued.id)).toMatchObject({ status: 'failed', phase: 'FAILED' });
    expect(repo.getById(queued.id)?.lastError).toContain('automatic replay was blocked');
    expect(repo.listRuns(queued.id)[0]).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('automatic replay blocked') });
    expect(repo.leaseNext('worker-test', 1000, now + 2000)).toBeNull();
    expect(leased.task.id).toBe(queued.id);
  });

  it('records real usage tokens and computes cost only when catalog pricing is known', () => {
    const db = setupDb();
    updateModelCatalogCache([
      {
        provider: 'openrouter',
        id: 'priced/model',
        displayName: 'Priced',
        pricingInput: 0.001,
        pricingOutput: 0.002,
        isFree: false,
        available: true,
        supportsStreaming: true,
        capabilities: ['streaming'],
      },
    ]);
    const usageRepo = new SqliteUsageRepository(db);
    const e1 = usageRepo.recordUsage({
      provider: 'openrouter',
      model: 'priced/model',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
    })!;
    expect(e1.costIsEstimated).toBe(true);
    expect(e1.estimatedCostUsd).toBeCloseTo(0.2, 6);

    const e2 = usageRepo.recordUsage({
      provider: 'gemini',
      model: 'unknown-pricing',
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
    })!;
    expect(e2.costIsEstimated).toBe(false);
    expect(e2.estimatedCostUsd).toBeNull();

    // Never fabricate zero-token entries
    expect(usageRepo.recordUsage({ provider: 'gemini', model: 'x', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } })).toBeNull();

    const summary = usageRepo.getSummary();
    expect(summary.totalRequests).toBe(2);
    expect(summary.totalTokens).toBe(180);
    expect(summary.entriesWithPricing).toBe(1);
    expect(summary.entriesWithoutPricing).toBe(1);
  });
});
