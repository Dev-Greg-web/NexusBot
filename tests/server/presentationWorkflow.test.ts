import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));

import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { runComputerUseLoop } from '../../modules/computer-use/computerUseLoop.ts';
import { routeChatStream } from '../../modules/router/router.ts';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';

let tempDir: string | undefined;

describe('Presentation workflow failure propagation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  });

  it('halts inspect/render calls and does not ask the model to continue after create runtime failure', async () => {
    const execute = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: false, status: 'error', toolName: 'presentation_create', source: 'local_fs', text: '',
      error: 'Presentation engine build failed: controlled test failure.', verified: false, durationMs: 1,
    });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ mode: 'full_autonomous' } as ReturnType<typeof computerUseService.getSettings>);
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => {});
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 'presentation-task', outcome: 'FAILED', skippedDueToEmergencyStop: false, verifiedFiles: [], apps: [], summary: '' });
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => {});

    const result = await runComputerUseLoop({
      agent: { id: 'a', name: 'Test' } as Parameters<typeof runComputerUseLoop>[0]['agent'],
      routeConfig: { botId: 'a', botName: 'Test', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
      baseMessages: [{ role: 'user', content: 'Make a deck' }],
      initialAssistantText: '<computer_tool name="presentation_create" args=\'{"outputPath":"C:/temp/current.pptx","spec":{}}\' /><computer_tool name="presentation_inspect" args=\'{"filePath":"C:/temp/current.pptx"}\' /><computer_tool name="presentation_render_previews" args=\'{"filePath":"C:/temp/current.pptx"}\' />',
      taskId: 'presentation-task', emit: () => {}, emitToolStep: () => {},
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0].toolName).toBe('presentation_create');
    expect(routeChatStream).not.toHaveBeenCalled();
    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toContain('controlled test failure');
  });

  it('does not complete when a fresh create is followed by no inspect/render stages', async () => {
    vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'executed', toolName: 'presentation_create', source: 'local_fs', text: 'built', verified: false, durationMs: 1,
      raw: { outputPath: 'C:/temp/current.pptx', execution: { taskId: 'presentation-task', outputPath: 'C:/temp/current.pptx', executionId: 'run-1', sha256: 'abc', createResult: { ok: true } } },
    });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ mode: 'full_autonomous' } as ReturnType<typeof computerUseService.getSettings>);
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => {});
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 'presentation-task', outcome: 'FAILED', skippedDueToEmergencyStop: false, verifiedFiles: [], apps: [], summary: '' });
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => {});

    const result = await runComputerUseLoop({
      agent: { id: 'a', name: 'Test' } as Parameters<typeof runComputerUseLoop>[0]['agent'],
      routeConfig: { botId: 'a', botName: 'Test', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
      baseMessages: [{ role: 'user', content: 'Make a deck' }],
      initialAssistantText: '<computer_tool name="presentation_create" args=\'{"outputPath":"C:/temp/current.pptx","spec":{}}\' />',
      taskId: 'presentation-task', emit: () => {}, emitToolStep: () => {},
    });
    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toMatch(/before presentation_inspect/);
  });

  it('does not execute an identical invalid create payload again during the one repair turn', async () => {
    const execute = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: false, status: 'error', toolName: 'presentation_create', source: 'local_fs', text: '',
      error: 'Presentation spec validation failed: comparison columns are missing points.', verified: false, durationMs: 1,
    });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ mode: 'full_autonomous' } as ReturnType<typeof computerUseService.getSettings>);
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => {});
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 'presentation-task', outcome: 'FAILED', skippedDueToEmergencyStop: false, verifiedFiles: [], apps: [], summary: '' });
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => {});
    const sameCall = '<computer_tool name="presentation_create" args=\'{"outputPath":"C:/temp/current.pptx","spec":{"title":"X"}}\' />';
    vi.mocked(routeChatStream).mockImplementation(async (_request, emit) => { emit({ type: 'delta', text: sameCall }); });

    const result = await runComputerUseLoop({
      agent: { id: 'a', name: 'Test' } as Parameters<typeof runComputerUseLoop>[0]['agent'],
      routeConfig: { botId: 'a', botName: 'Test', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
      baseMessages: [{ role: 'user', content: 'Make a deck' }], initialAssistantText: sameCall,
      taskId: 'presentation-task', emit: () => {}, emitToolStep: () => {},
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toMatch(/Repeated or out-of-order presentation_create/);
  });

  it('halts a repeated identical tool call in the same model response', async () => {
    const execute = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'executed', toolName: 'fs_read_file', source: 'local_fs', text: 'read once', verified: true, durationMs: 1,
    });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ mode: 'full_autonomous' } as ReturnType<typeof computerUseService.getSettings>);
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => {});
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 'repeat-task', outcome: 'FAILED', skippedDueToEmergencyStop: false, verifiedFiles: [], apps: [], summary: '' });
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => {});
    const read = '<computer_tool name="fs_read_file" args=\'{"path":"C:/temp/file.txt"} \' />';
    const result = await runComputerUseLoop({
      agent: { id: 'a', name: 'Test' } as Parameters<typeof runComputerUseLoop>[0]['agent'],
      routeConfig: { botId: 'a', botName: 'Test', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
      baseMessages: [{ role: 'user', content: 'Read this file.' }], initialAssistantText: `${read}${read}`,
      taskId: 'repeat-task', emit: () => {}, emitToolStep: () => {},
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(routeChatStream).not.toHaveBeenCalled();
    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toMatch(/Repeated or out-of-order fs_read_file/);
  });

  it('runs a two-slide comparison/split deck through Computerius create, inspect, render and vision review', async () => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-pres-e2e-'));
    initDatabase(path.join(tempDir, 'nexus.db'));
    computerUseService.updateSettings({ mode: 'full_autonomous', approvedDirs: [tempDir], allowAllUserDirs: false, agentAuthScope: 'all_agents' });
    const outputPath = path.join(tempDir, 'release-approach.pptx');
    const spec = {
      title: 'Release approach', plan: { topic: 'Release approach', coreThesis: 'A phased pilot controls uncertainty.', audience: 'Project leads' },
      slides: [
        { layout: 'comparison', title: 'Choose a release path', columns: [{ heading: 'Single launch', points: ['Fast access for everyone'] }, { heading: 'Phased pilot', points: ['Review outcomes before expanding'] }] },
        { layout: 'split', title: 'How to phase rollout', leftTitle: 'What to learn', leftBullets: ['Find onboarding friction'], rightTitle: 'How to respond', rightBullets: ['Fix issues before expansion'] },
      ], effects: { enabled: false, transition: 'none', entranceAnimations: 'none' },
    };
    const tool = (name: string, args: Record<string, unknown>) => `<computer_tool name="${name}" args='${JSON.stringify(args)}' />`;
    const initial = [
      tool('presentation_create', { outputPath, spec, applyEffects: false }),
      tool('presentation_inspect', { filePath: outputPath }),
      tool('presentation_render_previews', { filePath: outputPath }),
    ].join('\n');
    vi.mocked(routeChatStream).mockImplementation(async (_request, emit) => { emit({ type: 'delta', text: 'Visual review completed for both rendered slides.' }); });

    const result = await runComputerUseLoop({
      agent: { id: 'e2e-agent', name: 'E2E Agent', permissions: {} } as Parameters<typeof runComputerUseLoop>[0]['agent'],
      routeConfig: { botId: 'e2e-agent', botName: 'E2E Agent', mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
      baseMessages: [{ role: 'user', content: 'Create a comparison and split deck.' }],
      initialAssistantText: initial,
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', taskId: 'e2e-presentation-task', emit: () => {}, emitToolStep: () => {},
    });

    expect(result.outcome).toBe('COMPLETED');
    expect(result.executedCount).toBe(3);
    expect(routeChatStream).toHaveBeenCalledTimes(1);
    expect(existsSync(outputPath)).toBe(true);
    expect(result.finalText).toContain('Visual review completed');
  }, 60_000);
});
