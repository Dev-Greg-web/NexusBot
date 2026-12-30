import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { sanitizeDsmlForRepairHistory } from '../../modules/computer-use/dsmlDetection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { RouteRequest } from '../../modules/router/router.ts';

const routerMock = vi.hoisted(() => ({ routeChatStream: vi.fn() }));
vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: routerMock.routeChatStream }));

const { computerUseService } = await import('../../modules/computer-use/computerUseService.ts');
const { runSingleTask } = await import('../../modules/tasks/taskWorkerExecution.ts');

function createTestAgent(overrides?: Partial<AgentRecord>): AgentRecord {
  const now = new Date().toISOString();
  return {
    id: overrides?.id ?? 'agent-dsml-qa',
    name: 'DsmlQaBot',
    description: 'Background Computer Use DSML regression test agent',
    category: 'Testing',
    icon: 'star',
    color: 'azure',
    avatarColor: '#22d3ee',
    instructions: 'Use registered tools safely.',
    role: 'specialist',
    status: 'Ready',
    pinned: false,
    capabilities: ['filesystem', 'browser'],
    tools: ['filesystem', 'browser'],
    permissions: {
      computerUse: true,
      'computer.files.read': true,
      'computer.files.write': true,
      'computer.desktop.view': true,
    },
    aiConfig: overrides?.aiConfig ?? {
      mode: 'auto_fallback',
      primary: { provider: 'openrouter', modelId: 'deepseek/primary' },
      fallbacks: [{ provider: 'gemini', modelId: 'gemini-2.5-flash' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 4096 },
    },
    createdAt: now,
    updatedAt: now,
  };
}

function makeStream(provider: 'gemini' | 'openrouter', modelId: string, text: string, error?: string) {
  return async (_req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
    emit({ type: 'meta', provider, modelId });
    if (error) { emit({ type: 'error', message: error }); return; }
    emit({ type: 'delta', text });
    emit({ type: 'done', finishReason: 'stop' });
  };
}

function leaseTask(prompt: string, agent: AgentRecord) {
  const db = getDatabase();
  const agentRepo = new SqliteAgentRepository(db);
  if (!agentRepo.getById(agent.id)) agentRepo.create(agent);
  const taskRepo = new SqliteTaskRepository(db);
  taskRepo.enqueue({
    agentId: agent.id,
    prompt,
    idempotencyKey: `idem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  });
  const leased = taskRepo.leaseNext('worker-test', 60_000);
  if (!leased) throw new Error('Failed to lease test task.');
  return { taskRepo, ...leased };
}

describe('Background Computer Use DSML detection, repair & fallback', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    vi.clearAllMocks();
    if (killSwitch.isStopped()) killSwitch.release();
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({
      taskId: 'test', outcome: 'COMPLETED', skippedDueToEmergencyStop: false, summary: 'ok', apps: [], verifiedFiles: [],
    });
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => undefined);
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
    vi.restoreAllMocks();
  });

  it('classifies raw DSML outside code blocks as syntax error and ignores DSML inside fenced code', () => {
    const rawDsml = 'Sprawdzam plik:\n<｜DSML｜function_calls><｜DSML｜invoke name="fs_read_file"><｜DSML｜parameter name="path">C:/a.txt</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>';
    const parsed = parseComputerToolCallsDetailed(rawDsml, new Set(['fs_read_file']));
    expect(parsed.calls).toEqual([]);
    expect(parsed.hasToolSyntax).toBe(true);
    expect(parsed.dsmlSyntaxDetected).toBe(true);
    expect(parsed.errors[0]).toMatch(/DSML/i);

    const fenced = 'Przykład w dokumentacji:\n```xml\n<|DSML|function_calls><|DSML|invoke name="x"></|DSML|invoke></|DSML|function_calls>\n```';
    const parsedFenced = parseComputerToolCallsDetailed(fenced, new Set(['fs_read_file']));
    expect(parsedFenced.errors).toEqual([]);
    expect(parsedFenced.dsmlSyntaxDetected).toBeUndefined();
    expect(parsedFenced.hasToolSyntax).toBe(false);

    const sanitized = sanitizeDsmlForRepairHistory(rawDsml);
    expect(sanitized).toContain('Sprawdzam plik:');
    expect(sanitized).not.toContain('DSML｜function_calls');
    expect(sanitized).toContain('Removed invalid native DSML');
  });

  it('Test A: runs full Background Task with DSML repair, history sanitization, controlled fallback and clean completion', async () => {
    const agent = createTestAgent({ id: 'agent-dsml-full' });
    const { taskRepo, task, run } = leaseTask('Wyszukaj NEXUS w sieci i podsumuj.', agent);
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'Wynik wyszukiwania OK', verified: true, durationMs: 5,
    });

    const dsmlOutput = 'Kontynuuję:\n<｜DSML｜function_calls><｜DSML｜invoke name="browser_web_search"><｜DSML｜parameter name="query">NEXUS</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>';
    const capturedRequests: RouteRequest[] = [];

    routerMock.routeChatStream.mockImplementation(async (req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
      capturedRequests.push(req);
      const n = capturedRequests.length;
      if (n === 1) return makeStream('openrouter', 'deepseek/primary', '<computer_tool name="browser_web_search">{"query":"step1"}</computer_tool>')(req, emit);
      if (n === 2) return makeStream('openrouter', 'deepseek/primary', dsmlOutput)(req, emit);
      if (n === 3) return makeStream('openrouter', 'deepseek/primary', dsmlOutput)(req, emit); // repair 1 fails with DSML again
      if (n === 4) return makeStream('gemini', 'gemini-2.5-flash', '<computer_tool name="browser_web_search">{"query":"step2-fixed"}</computer_tool>')(req, emit); // fallback succeeds
      return makeStream('gemini', 'gemini-2.5-flash', 'Zadanie zakończone i zweryfikowane.')(req, emit); // final turn on fallback model
    });

    const activeTasks = new Map();
    await runSingleTask(task, run, { activeTasks, workerId: 'worker-test', leaseMs: 60_000, heartbeatMs: 20_000 });

    const finalTask = taskRepo.getById(task.id)!;
    expect(finalTask.status).toBe('completed');
    expect(capturedRequests).toHaveLength(5);
    expect(execSpy).toHaveBeenCalledTimes(2); // step1 + step2-fixed; DSML NEVER dispatched
    expect(execSpy.mock.calls[0][0].args).toEqual({ query: 'step1' });
    expect(execSpy.mock.calls[1][0].args).toEqual({ query: 'step2-fixed' });

    // Repair 1 (call 3): sanitized assistant message + repair 1/2 + available tools + forbids DSML
    const r1Msgs = capturedRequests[2].messages;
    const r1Assistant = r1Msgs[r1Msgs.length - 2];
    const r1User = r1Msgs[r1Msgs.length - 1];
    expect(r1Assistant.content).not.toContain('｜DSML｜');
    expect(r1Assistant.content).toContain('Removed invalid native DSML');
    expect(r1User.content).toContain('repair 1/2');
    expect(r1User.content).toContain('browser_web_search');
    expect(r1User.content).toMatch(/Do NOT emit native DSML/i);

    // Repair 2 (call 4): controlled fallback isolated to gemini/gemini-2.5-flash with repair 2/2
    expect(capturedRequests[3].primary).toEqual({ provider: 'gemini', modelId: 'gemini-2.5-flash' });
    expect(capturedRequests[3].mode).toBe('manual');
    expect(capturedRequests[3].messages[capturedRequests[3].messages.length - 1].content).toContain('repair 2/2');
    expect(capturedRequests[3].messages[capturedRequests[3].messages.length - 2].content).not.toContain('｜DSML｜');

    // Follow-up turn (call 5) uses promoted fallback model
    expect(capturedRequests[4].primary).toEqual({ provider: 'gemini', modelId: 'gemini-2.5-flash' });
  });

  it('does NOT fallback on DSML in manual mode', async () => {
    const agent = createTestAgent({
      id: 'agent-dsml-manual',
      aiConfig: {
        mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'deepseek/primary' },
        fallbacks: [{ provider: 'gemini', modelId: 'gemini-2.5-flash' }],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 4096 },
      },
    });
    const { taskRepo, task, run } = leaseTask('Wyszukaj coś.', agent);
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    const dsml = '<|DSML|function_calls><|DSML|invoke name="browser_web_search"></|DSML|invoke></|DSML|function_calls>';
    routerMock.routeChatStream.mockImplementation(makeStream('openrouter', 'deepseek/primary', dsml));

    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-test', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(taskRepo.getById(task.id)!.status).toBe('failed');
    expect(taskRepo.getById(task.id)!.lastError).toMatch(/INVALID_TOOL_ARGUMENTS/);
    expect(execSpy).not.toHaveBeenCalled();
    // Initial + 1 repair attempt (no fallback in manual mode)
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(2);
  });

  it('surfaces error from fallback model instead of hiding it', async () => {
    const agent = createTestAgent({ id: 'agent-dsml-fb-err' });
    const { taskRepo, task, run } = leaseTask('Wyszukaj coś.', agent);
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    const dsml = '<|DSML|function_calls><|DSML|invoke name="browser_web_search"></|DSML|invoke></|DSML|function_calls>';
    let n = 0;
    routerMock.routeChatStream.mockImplementation(async (req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
      n += 1;
      if (n <= 2) return makeStream('openrouter', 'deepseek/primary', dsml)(req, emit);
      return makeStream('gemini', 'gemini-2.5-flash', '', 'Fallback provider HTTP 503')(req, emit);
    });

    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-test', leaseMs: 60_000, heartbeatMs: 20_000 });

    const finalTask = taskRepo.getById(task.id)!;
    expect(['failed', 'retry_wait']).toContain(finalTask.status);
    expect(finalTask.lastError).toContain('Fallback provider HTTP 503');
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('halts cleanly when Emergency Stop triggers during DSML repair', async () => {
    const agent = createTestAgent({ id: 'agent-dsml-estop' });
    const { taskRepo, task, run } = leaseTask('Wyszukaj coś.', agent);
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    const dsml = '<|DSML|function_calls><|DSML|invoke name="browser_web_search"></|DSML|invoke></|DSML|function_calls>';
    let n = 0;
    routerMock.routeChatStream.mockImplementation(async (req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
      n += 1;
      if (n === 1) return makeStream('openrouter', 'deepseek/primary', dsml)(req, emit);
      killSwitch.activate('stop during repair');
      return makeStream('openrouter', 'deepseek/primary', '<computer_tool name="browser_web_search">{"query":"nope"}</computer_tool>')(req, emit);
    });

    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-test', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(taskRepo.getById(task.id)!.status).not.toBe('completed');
    expect(execSpy).not.toHaveBeenCalled();
  });
});
