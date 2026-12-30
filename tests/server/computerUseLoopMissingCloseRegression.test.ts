import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { RouteRequest } from '../../modules/router/router.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

const routerMock = vi.hoisted(() => ({ routeChatStream: vi.fn() }));
vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: routerMock.routeChatStream }));

const { computerUseService } = await import('../../modules/computer-use/computerUseService.ts');
const { runComputerUseLoop } = await import('../../modules/computer-use/computerUseLoop.ts');

const agent: AgentRecord = {
  id: 'tag-repair-agent', name: 'TagRepairBot', description: 'test', category: 'Testing', icon: 'star', color: 'azure', avatarColor: '#22d3ee',
  instructions: 'Use tools safely.', role: 'specialist', status: 'Ready', pinned: false, capabilities: ['browser'], tools: ['browser'],
  permissions: { computerUse: true, 'computer.files.read': true, 'computer.files.write': true, 'computer.desktop.view': false },
  aiConfig: { mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 4096 } },
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
};

const routeConfig: Omit<RouteRequest, 'messages'> = {
  botId: agent.id, botName: agent.name, mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
  fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 4096 },
};

function stream(text: string) {
  return async (_req: RouteRequest, emit: (event: Record<string, unknown>) => void) => {
    emit({ type: 'meta', provider: 'openrouter', modelId: 'openrouter/free' });
    emit({ type: 'delta', text });
    emit({ type: 'done', finishReason: 'stop', rawFinishReason: 'stop' });
  };
}

describe('Computer Use loop missing-close regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (killSwitch.isStopped()) killSwitch.release();
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({ ...computerUseService.getSettings() });
    vi.spyOn(computerUseService, 'waitWhilePaused').mockResolvedValue(true);
    vi.spyOn(computerUseService, 'setActiveTask').mockImplementation(() => undefined);
    vi.spyOn(computerUseService, 'clearActiveTask').mockImplementation(() => undefined);
    vi.spyOn(computerUseService, 'finalizeTaskLifecycle').mockResolvedValue({ taskId: 'test', outcome: 'COMPLETED', skippedDueToEmergencyStop: false, summary: 'ok', apps: [], verifiedFiles: [] });
  });
  afterEach(() => { if (killSwitch.isStopped()) killSwitch.release(); vi.restoreAllMocks(); });

  it('repairs a complete tool body missing only its closing tag on a later loop turn', async () => {
    const execute = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs', text: 'OK', verified: true, durationMs: 1,
    });
    routerMock.routeChatStream
      .mockImplementationOnce(stream('<computer_tool name="browser_web_search">{"query":"second","maxResults":2}'))
      .mockImplementationOnce(stream('Wyszukiwanie zakończone.'));

    const result = await runComputerUseLoop({
      agent, routeConfig, baseMessages: [{ role: 'user', content: 'Wykonaj dwa wyszukiwania.' }],
      initialAssistantText: '<computer_tool name="browser_web_search">{"query":"first","maxResults":2}</computer_tool>',
      usedProvider: 'gemini', usedModelId: 'gemini-2.5-flash', emit: () => undefined, emitToolStep: () => undefined,
    });

    expect(result.outcome).toBe('COMPLETED');
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls.map((call) => call[0]?.args?.query)).toEqual(['first', 'second']);
    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(2);
  });
});
