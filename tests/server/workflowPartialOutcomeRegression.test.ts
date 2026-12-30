import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));

import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { runComputerUseLoop } from '../../modules/computer-use/computerUseLoop.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { routeChatStream, type RouterEvent } from '../../modules/router/router.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';
import { runSingleTask } from '../../modules/tasks/taskWorkerExecution.ts';

const ROUTE_CONFIG = {
  botId: 'po-agent',
  botName: 'PO Test Agent',
  mode: 'manual' as const,
  primary: { provider: 'gemini' as const, modelId: 'gemini-2.5-flash' },
  fallbacks: [],
  freePoolIds: [],
  useOpenRouterFreeAuto: false,
  params: { temperature: 0.2, maxTokens: 1024 },
};

function makeToolTag(name: string, args: Record<string, unknown>): string {
  return `<computer_tool name="${name}" args='${JSON.stringify(args)}' />`;
}

function makeMockRes() {
  const chunks: string[] = [];
  const res = { writableEnded: false, writeHead: vi.fn(), flushHeaders: vi.fn(), write: (chunk: string) => { chunks.push(chunk); return true; }, end: () => { (res as { writableEnded: boolean }).writableEnded = true; } } as unknown as ServerResponse;
  return { res, wire: () => chunks.join('') };
}

function makeMockReq(): IncomingMessage {
  return { on: () => undefined } as unknown as IncomingMessage;
}

describe('Workflow partial outcome aggregation regression', () => {
  let tempDir = '';
  let pptxPath = '';
  let agentId = '';

  const agent = () => ({
    id: agentId, name: 'PO Test Agent', instructions: 'Test agent', role: 'orchestrator' as const, avatarColor: '#06b6d4', proactive: false,
    capabilities: ['presentation', 'filesystem'], tools: ['presentation', 'filesystem'],
    permissions: Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((p) => [p, true])),
    aiConfig: { mode: 'manual' as const, primary: { provider: 'gemini' as const, modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 1024 } },
  }) as unknown as Parameters<typeof runComputerUseLoop>[0]['agent'];

  beforeEach(() => {
    vi.clearAllMocks();
    killSwitch.release();
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-po-reg-'));
    pptxPath = path.join(tempDir, 'prezentacja_ChatGPT_dots.pptx');
    writeFileSync(pptxPath, Buffer.from('PK\x03\x04mock-pptx-bytes'));
    agentId = `po-agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    new SqliteAgentRepository(getDatabase()).create(agent());
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ ...computerUseService.getSettings(), mode: 'full_autonomous', agentAuthScope: 'all_agents', approvedDirs: [tempDir] });
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => {});
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 't', outcome: 'COMPLETED', skippedDueToEmergencyStop: false, verifiedFiles: [], apps: [], summary: '' });
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    killSwitch.release();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  function mockPresentationSequence(taskId: string, opts?: { inspectOk?: boolean; createOk?: boolean; renderResult?: 'ok' | 'fail' | 'partial' }) {
    const createOk = opts?.createOk ?? true;
    const inspectOk = opts?.inspectOk ?? true;
    const renderResult = opts?.renderResult ?? 'partial';
    return vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName }) => {
      if (toolName === 'presentation_create') {
        if (!createOk) return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Presentation engine build failed.', verified: false, durationMs: 1 };
        return {
          ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Created 30 slides (7 layouts).', verified: false, durationMs: 1,
          raw: { outputPath: pptxPath, slideCount: 30, execution: { taskId, outputPath: pptxPath, executionId: 'exec-1', sha256: 'abc123', createResult: { ok: true, slideCount: 30 } } },
        };
      }
      if (toolName === 'presentation_inspect') {
        if (!inspectOk) return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'OOXML structural inspection failed.', verified: false, durationMs: 1 };
        return {
          ok: true, status: 'verified', toolName, source: 'local_fs', text: 'VERIFIED: valid=true, slideCount=30, issues=[], warnings=[]', verified: true, durationMs: 1,
          raw: { valid: true, ooxmlValid: true, slideCount: 30, issues: [], warnings: [], effectsSaved: { transitionsCount: 30, animationsCount: 30 } },
        };
      }
      if (toolName === 'presentation_render_previews') {
        if (renderResult === 'fail') {
          return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Renderer crashed unexpectedly.', verified: false, durationMs: 1, raw: { visualQaStatus: 'FAILED' } };
        }
        const indices = renderResult === 'ok' ? [1, 2, 3] : [1, 2];
        const total = renderResult === 'ok' ? 3 : 30;
        return {
          ok: true, status: 'executed', toolName, source: 'local_fs', text: `Rendered ${indices.length}/${total} PNGs.`, verified: false, durationMs: 1,
          images: indices.map(() => ({ mimeType: 'image/png', data: 'cG5n' })),
          raw: { visualQaStatus: renderResult === 'ok' ? 'PASSED' : 'PARTIALLY_VERIFIED', pngCount: indices.length, totalSlides: total, attachedSlideIndices: indices },
        };
      }
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: `Unexpected tool ${toolName}`, verified: false, durationMs: 1 };
    });
  }

  it('1. preserves verified artifact as PARTIALLY_COMPLETED when later Computer Use turn fails (loop + chatRoute + taskWorker)', async () => {
    const taskId = 'po-case-1';
    const executeSpy = mockPresentationSequence(taskId, { renderResult: 'partial' });
    const initial = [
      makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: Array.from({ length: 30 }, () => ({})) } }),
      makeToolTag('presentation_inspect', { filePath: pptxPath }),
      makeToolTag('presentation_render_previews', { filePath: pptxPath }),
    ].join('\n');
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit: (ev: RouterEvent) => void) => {
      emit({ type: 'error', message: 'Computer Use follow-up provider timeout.' });
    });

    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: initial, taskId, usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash',
      emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('PARTIALLY_COMPLETED');
    expect(loopRes.stageSummary?.artifactVerified).toBe(true);
    expect(loopRes.stageSummary?.verified).toBe(false);
    expect(loopRes.stageSummary?.workflowError).toContain('provider timeout');
    expect(loopRes.stageSummary?.summaryNote).toContain('PARTIALLY_COMPLETED');
    expect(loopRes.stageSummary?.summaryNote).toContain(pptxPath);
    expect(executeSpy).toHaveBeenCalledTimes(3);

    // chatRoute must NOT emit false "failed before verification" error
    let turn = 0;
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit: (ev: RouterEvent) => void) => {
      turn += 1;
      if (turn === 1) { emit({ type: 'delta', text: initial }); emit({ type: 'done', provider: 'gemini', modelId: 'gemini-2.5-flash', finishReason: 'stop' }); }
      else emit({ type: 'error', message: 'Computer Use follow-up provider timeout.' });
    });
    executeSpy.mockImplementation(async ({ toolName, taskId: tid }) => {
      if (toolName === 'presentation_create') return { ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Created 30 slides.', verified: false, durationMs: 1, raw: { outputPath: pptxPath, slideCount: 30, execution: { taskId: tid, outputPath: pptxPath, executionId: 'e2', sha256: 'def', createResult: { ok: true, slideCount: 30 } } } };
      if (toolName === 'presentation_inspect') return { ok: true, status: 'verified', toolName, source: 'local_fs', text: 'VERIFIED', verified: true, durationMs: 1, raw: { valid: true, ooxmlValid: true, slideCount: 30, effectsSaved: { transitionsCount: 30, animationsCount: 30 } } };
      return { ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Rendered 2/30.', verified: false, durationMs: 1, images: [{ mimeType: 'image/png', data: 'cG5n' }], raw: { visualQaStatus: 'PARTIALLY_VERIFIED', pngCount: 2, totalSlides: 30, attachedSlideIndices: [1, 2] } };
    });
    const { res, wire } = makeMockRes();
    await handleChat(makeMockReq(), res, { botId: agentId, botName: 'PO Test Agent', mode: 'manual', primary: ROUTE_CONFIG.primary, messages: [{ role: 'user', content: 'Stwórz prezentację' }] });
    const sse = wire();
    expect(sse).not.toContain('Computer Use workflow failed before verification.');
    expect(sse).toContain('PARTIALLY_COMPLETED');
    expect(sse).toContain('provider timeout');

    // taskWorkerExecution must keep artifact verification_status === 'passed', avoid retry/fail, and keep task.verified === false
    const db = getDatabase();
    const taskRepo = new SqliteTaskRepository(db);
    const { task } = taskRepo.enqueue({ agentId, prompt: 'Stwórz prezentację', maxAttempts: 2 });
    const leased = taskRepo.leaseById(task.id, 'w-po', 60_000, Date.now())!;
    turn = 0;
    await runSingleTask(leased.task, leased.run, { activeTasks: new Map(), workerId: 'w-po', leaseMs: 60_000, heartbeatMs: 10_000 });
    const after = taskRepo.getById(task.id)!;
    expect(after.status).toBe('completed');
    expect(after.verified).toBe(false);
    expect(after.attempt).toBe(1);
    const art = taskRepo.listArtifacts(task.id).find((a) => a.uri === pptxPath);
    expect(art?.verificationStatus).toBe('passed');
  }, 15_000);

  it('2. does not mark VERIFIED when artifact is created without inspection', async () => {
    mockPresentationSequence('po-case-2');
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: [{}] } }),
      taskId: 'po-case-2', emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('FAILED');
    expect(loopRes.stageSummary?.verified).toBe(false);
    expect(loopRes.stageSummary?.artifactVerified).toBe(false);
  });

  it('3. fails when presentation_inspect fails', async () => {
    mockPresentationSequence('po-case-3', { inspectOk: false });
    const initial = [
      makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: [{}] } }),
      makeToolTag('presentation_inspect', { filePath: pptxPath }),
    ].join('\n');
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: initial, taskId: 'po-case-3', emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('FAILED');
    expect(loopRes.stageSummary?.artifactVerified).toBe(false);
    expect(loopRes.stageSummary?.verified).toBe(false);
  });

  it('4. fails when presentation_create fails', async () => {
    mockPresentationSequence('po-case-4', { createOk: false });
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: [{}] } }),
      taskId: 'po-case-4', emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('FAILED');
    expect(loopRes.stageSummary?.artifactVerified).toBe(false);
  });

  it('5. returns COMPLETED and verified=true when all required stages succeed', async () => {
    vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName }) => {
      if (toolName === 'presentation_create') return { ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Created 3 slides.', verified: false, durationMs: 1, raw: { outputPath: pptxPath, slideCount: 3, execution: { taskId: 'po-case-5', outputPath: pptxPath, executionId: 'e5', sha256: 'abc', createResult: { ok: true, slideCount: 3 } } } };
      if (toolName === 'presentation_inspect') return { ok: true, status: 'verified', toolName, source: 'local_fs', text: 'VERIFIED', verified: true, durationMs: 1, raw: { valid: true, ooxmlValid: true, slideCount: 3 } };
      return { ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Rendered 3/3.', verified: false, durationMs: 1, images: [1, 2, 3].map(() => ({ mimeType: 'image/png', data: 'cG5n' })), raw: { visualQaStatus: 'PASSED', pngCount: 3, totalSlides: 3, attachedSlideIndices: [1, 2, 3] } };
    });
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit: (ev: RouterEvent) => void) => {
      emit({ type: 'delta', text: 'All slides inspected and visually verified.' });
      emit({ type: 'done', provider: 'gemini', modelId: 'gemini-2.5-flash', finishReason: 'stop' });
    });
    const initial = [
      makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: [{}, {}, {}] } }),
      makeToolTag('presentation_inspect', { filePath: pptxPath }),
      makeToolTag('presentation_render_previews', { filePath: pptxPath }),
    ].join('\n');
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build 3-slide deck' }],
      initialAssistantText: initial, taskId: 'po-case-5', usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash',
      emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('COMPLETED');
    expect(loopRes.stageSummary?.verified).toBe(true);
    expect(loopRes.stageSummary?.artifactVerified).toBe(true);
  });

  it('6. preserves CANCELLED semantics on user abort even after create and inspect', async () => {
    mockPresentationSequence('po-case-6');
    const controller = new AbortController();
    vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName }) => {
      if (toolName === 'presentation_create') return { ok: true, status: 'executed', toolName, source: 'local_fs', text: 'Created.', verified: false, durationMs: 1, raw: { outputPath: pptxPath, slideCount: 30, execution: { taskId: 'po-case-6', outputPath: pptxPath, executionId: 'e6', sha256: 'abc', createResult: { ok: true, slideCount: 30 } } } };
      controller.abort();
      return { ok: true, status: 'verified', toolName, source: 'local_fs', text: 'VERIFIED', verified: true, durationMs: 1, raw: { valid: true, ooxmlValid: true, slideCount: 30 } };
    });
    const initial = [
      makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: Array.from({ length: 30 }, () => ({})) } }),
      makeToolTag('presentation_inspect', { filePath: pptxPath }),
    ].join('\n');
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: initial, taskId: 'po-case-6', emit: () => {}, emitToolStep: () => {}, signal: controller.signal,
    });
    expect(loopRes.outcome).toBe('CANCELLED');
  });

  it('7. fails when Computer Use error occurs before any artifact is created', async () => {
    vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: false, status: 'error', toolName: 'fs_read_file', source: 'local_fs', text: '', error: 'Computer Use error before artifact.', verified: false, durationMs: 1,
    });
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit: (ev: RouterEvent) => void) => {
      emit({ type: 'error', message: 'Computer Use workflow aborted before creating any artifact.' });
    });
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Read then build' }],
      initialAssistantText: makeToolTag('fs_read_file', { path: path.join(tempDir, 'missing.txt') }),
      taskId: 'po-case-7', emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('FAILED');
    expect(loopRes.stageSummary?.artifactVerified).toBe(false);
  });

  it('8. preserves artifact verification as PARTIALLY_COMPLETED when final render stage fails', async () => {
    mockPresentationSequence('po-case-8', { renderResult: 'fail' });
    const initial = [
      makeToolTag('presentation_create', { outputPath: pptxPath, spec: { slides: Array.from({ length: 30 }, () => ({})) } }),
      makeToolTag('presentation_inspect', { filePath: pptxPath }),
      makeToolTag('presentation_render_previews', { filePath: pptxPath }),
    ].join('\n');
    const loopRes = await runComputerUseLoop({
      agent: agent(), routeConfig: { ...ROUTE_CONFIG, botId: agentId }, baseMessages: [{ role: 'user', content: 'Build deck' }],
      initialAssistantText: initial, taskId: 'po-case-8', emit: () => {}, emitToolStep: () => {},
    });
    expect(loopRes.outcome).toBe('PARTIALLY_COMPLETED');
    expect(loopRes.stageSummary?.artifactVerified).toBe(true);
    expect(loopRes.stageSummary?.verified).toBe(false);
    expect(loopRes.stageSummary?.failedStages[0]?.toolName).toBe('presentation_render_previews');
  });

  it('9. guards completeRun and failRun idempotently against duplicate terminal delivery', () => {
    const repo = new SqliteTaskRepository(getDatabase());
    const { task } = repo.enqueue({ agentId, prompt: 'Idempotency check' });
    const leased = repo.leaseById(task.id, 'w-idem', 60_000, Date.now())!;
    const completed = repo.completeRun(task.id, leased.run.id, 'done', 'gemini', 'gemini-2.5-flash');
    expect(completed?.status).toBe('completed');
    expect(repo.completeRun(task.id, leased.run.id, 'duplicate')).toBeNull();
    expect(repo.failRun(task.id, leased.run.id, 'late error', false)).toBeNull();
    expect(repo.getById(task.id)?.status).toBe('completed');
  });
});
