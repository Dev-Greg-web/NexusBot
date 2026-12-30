import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { RouteRequest } from '../../modules/router/router.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';

const routerMock = vi.hoisted(() => ({ routeChatStream: vi.fn() }));
vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: routerMock.routeChatStream }));

const { computerUseService } = await import('../../modules/computer-use/computerUseService.ts');
const { runComputerUseLoop } = await import('../../modules/computer-use/computerUseLoop.ts');
const createSchema = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!.inputSchema;

const testAgent: AgentRecord = {
  id: 'agent-loop-repair',
  name: 'LoopRepairBot',
  description: 'Test agent',
  category: 'Testing',
  icon: 'star',
  color: 'azure',
  avatarColor: '#22d3ee',
  instructions: 'Use tools safely.',
  role: 'specialist',
  status: 'Ready',
  pinned: false,
  capabilities: ['presentation'],
  tools: ['presentation'],
  permissions: {
    computerUse: true,
    'computer.files.read': true,
    'computer.files.write': true,
    'computer.desktop.view': false,
  },
  aiConfig: {
    mode: 'manual',
    primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
    fallbacks: [],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: { temperature: 0.2, maxTokens: 4096 },
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function makeRouteConfig(recoveryBudget?: { used: number; max: number }): Omit<RouteRequest, 'messages'> {
  return {
    botId: testAgent.id,
    botName: testAgent.name,
    mode: 'manual',
    primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
    fallbacks: [],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: { temperature: 0.2, maxTokens: 4096 },
    recoveryBudget,
  };
}

function validPresArgs() {
  return {
    outputPath: 'D:\\tmp\\repair-test.pptx',
    applyEffects: false,
    spec: {
      title: 'Naprawiona prezentacja',
      theme: 'executive_navy',
      plan: { topic: 'Regresja naprawy', coreThesis: 'Naprawiony payload przechodzi schemat.', language: 'pl' },
      slides: [{ layout: 'hero', title: 'Slajd tytułowy', subtitle: 'Polskie znaki: ąęćłńóśźż.' }],
    },
  };
}

function mockStream(text: string, error?: string) {
  return async (_req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
    emit({ type: 'meta', provider: 'gemini', modelId: 'gemini-2.5-flash' });
    if (error) { emit({ type: 'error', message: error }); return; }
    emit({ type: 'delta', text });
    emit({ type: 'done', finishReason: 'stop' });
  };
}

describe('computerUseLoop argument repair regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (killSwitch.isStopped()) killSwitch.release();
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(),
    });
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

  it('1. repairs invalid JSON inside the loop and dispatches the tool exactly once', async () => {
    const budget = { used: 0, max: 2 };
    const broken = '<computer_tool name="browser_web_search">{"query":"NEXUS"} extra</computer_tool>';
    const fixed = '<computer_tool name="browser_web_search">{"query":"NEXUS","maxResults":3}</computer_tool>';
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'Wyniki', verified: true, durationMs: 5,
    });
    routerMock.routeChatStream
      .mockImplementationOnce(mockStream(fixed))
      .mockImplementationOnce(mockStream('Gotowe, wyszukano wyniki.'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Szukaj NEXUS' }],
      initialAssistantText: broken, usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash',
      emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('COMPLETED');
    expect(budget.used).toBe(1);
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(2);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(execSpy.mock.calls[0][0].args).toEqual({ query: 'NEXUS', maxResults: 3 });
  });

  it('2. returns INVALID_TOOL_ARGUMENTS when repair call fails with provider error (0 dispatches)', async () => {
    const budget = { used: 0, max: 2 };
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    routerMock.routeChatStream.mockImplementationOnce(mockStream('', 'HTTP 503 Service Unavailable'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Szukaj' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"A"}}}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('FAILED');
    expect(res.failureReason).toMatch(/HTTP 503|INVALID_TOOL_ARGUMENTS/);
    expect(budget.used).toBe(1);
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(1);
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('3. blocks dispatch when repair returns still-invalid JSON', async () => {
    const budget = { used: 0, max: 2 };
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    routerMock.routeChatStream.mockImplementationOnce(mockStream('<computer_tool name="browser_web_search">{"query":"A"}}}</computer_tool>'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Szukaj' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"A"} stray</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('FAILED');
    expect(res.failureReason).toMatch(/INVALID_TOOL_ARGUMENTS/);
    expect(budget.used).toBe(1);
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('4. enforces shared recoveryBudget across two invalid calls in one task', async () => {
    const budget = { used: 0, max: 1 };
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'OK', verified: true, durationMs: 5,
    });
    routerMock.routeChatStream
      .mockImplementationOnce(mockStream('<computer_tool name="browser_web_search">{"query":"pierwszy"}</computer_tool>'))
      .mockImplementationOnce(mockStream('<computer_tool name="browser_web_search">{"query":"drugi"}}}</computer_tool>'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Dwa wyszukiwania' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"pierwszy"}}}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('FAILED');
    expect(budget.used).toBe(1);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(2);
    expect(res.failureReason).toMatch(/INVALID_TOOL_ARGUMENTS/);
  });

  it('5. blocks repair and dispatch when AbortSignal is already aborted', async () => {
    const budget = { used: 0, max: 2 };
    const ctrl = new AbortController();
    ctrl.abort();
    const execSpy = vi.spyOn(computerUseService, 'executeTool');

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Test' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"A"}}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined, signal: ctrl.signal,
    });

    expect(res.outcome).toBe('CANCELLED');
    expect(budget.used).toBe(0);
    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('6. blocks repair and dispatch when Emergency Stop is active', async () => {
    const budget = { used: 0, max: 2 };
    killSwitch.activate('test stop');
    const execSpy = vi.spyOn(computerUseService, 'executeTool');

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Test' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"A"}}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('STOPPED');
    expect(budget.used).toBe(0);
    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('7. performs zero repair attempts when recoveryBudget is missing or exhausted', async () => {
    const execSpy = vi.spyOn(computerUseService, 'executeTool');
    for (const budget of [undefined, { used: 2, max: 2 }]) {
      const res = await runComputerUseLoop({
        agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Test' }],
        initialAssistantText: '<computer_tool name="browser_web_search">{"query":"A"}}}</computer_tool>',
        usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
      });
      expect(res.outcome).toBe('FAILED');
      expect(res.failureReason).toMatch(/INVALID_TOOL_ARGUMENTS/);
    }
    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('8. does not trigger repair on a valid tool call', async () => {
    const budget = { used: 0, max: 2 };
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'OK', verified: true, durationMs: 5,
    });
    routerMock.routeChatStream.mockImplementationOnce(mockStream('Zakończono.'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Szukaj' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"NEXUS"}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(res.outcome).toBe('COMPLETED');
    expect(budget.used).toBe(0);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(1);
  });

  it('9. validates repaired presentation_create payload against the real canonical schema', async () => {
    const budget = { used: 0, max: 2 };
    const args = validPresArgs();
    const broken = `<computer_tool name="presentation_create">${JSON.stringify(args)}}}</computer_tool>`;
    const fixed = `<computer_tool name="presentation_create">${JSON.stringify(args)}</computer_tool>`;
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ args: dispatchedArgs }) => {
      const check = validateToolArgs(createSchema, dispatchedArgs ?? {});
      expect(check.valid, check.errors.join(' ')).toBe(true);
      return { ok: true, status: 'verified', toolName: 'presentation_create', source: 'local_fs', text: 'OK', verified: true, durationMs: 5, raw: { outputPath: args.outputPath, slideCount: 1 } };
    });
    routerMock.routeChatStream
      .mockImplementationOnce(mockStream(fixed))
      .mockImplementationOnce(mockStream('Prezentacja gotowa.'));

    const res = await runComputerUseLoop({
      agent: testAgent, routeConfig: makeRouteConfig(budget), baseMessages: [{ role: 'user', content: 'Zrób prezentację' }],
      initialAssistantText: broken, usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash',
      emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(budget.used).toBe(1);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(execSpy.mock.calls[0][0].toolName).toBe('presentation_create');
    expect(validateToolArgs(createSchema, execSpy.mock.calls[0][0].args ?? {}).valid).toBe(true);
    expect(res.executedCount).toBe(1);
  });
});
