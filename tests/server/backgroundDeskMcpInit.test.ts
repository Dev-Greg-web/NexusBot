import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import type { RouteRequest } from '../../modules/router/router.ts';

const routerMock = vi.hoisted(() => ({ routeChatStream: vi.fn() }));
vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: routerMock.routeChatStream }));

const { deskMcpManager } = await import('../../modules/computer-use/deskMcpManager.ts');
const { runSingleTask } = await import('../../modules/tasks/taskWorkerExecution.ts');

const FAKE_GUI_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'computer_screenshot',
    source: 'desk_mcp',
    description: 'Capture desktop screenshot.',
    inputSchema: { type: 'object', properties: {} },
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'computer_active_window',
    source: 'desk_mcp',
    description: 'Get active window title.',
    inputSchema: { type: 'object', properties: {} },
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
  },
];

function createAgent(id: string): AgentRecord {
  const now = new Date().toISOString();
  return {
    id,
    name: 'GuiInitBot',
    description: 'Test agent for desk-mcp init',
    category: 'Testing',
    icon: 'star',
    color: 'azure',
    avatarColor: '#22d3ee',
    instructions: 'Use GUI tools truthfully.',
    role: 'specialist',
    status: 'Ready',
    pinned: false,
    capabilities: ['computer_use', 'filesystem'],
    tools: ['computer_use', 'filesystem'],
    permissions: {
      computerUse: true,
      'computer.observe': true,
      'computer.files.read': true,
      'computer.files.write': true,
    },
    aiConfig: {
      mode: 'manual',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 4096 },
    },
    createdAt: now,
    updatedAt: now,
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
    idempotencyKey: `idem-desk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  });
  const leased = taskRepo.leaseNext('worker-desk', 60_000);
  if (!leased) throw new Error('Failed to lease test task.');
  return { taskRepo, ...leased };
}

describe('Background task proactive desk-mcp initialization', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    vi.clearAllMocks();
    if (killSwitch.isStopped()) killSwitch.release();
  });

  afterEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
    vi.restoreAllMocks();
  });

  it('Test B: starts desk-mcp before first model request for GUI task, injects GUI tools, and runs real ComputerUseService', async () => {
    let connected = false;
    const callOrder: string[] = [];
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isRunning').mockImplementation(() => connected);
    vi.spyOn(deskMcpManager, 'isConnected').mockImplementation(() => connected);
    const startSpy = vi.spyOn(deskMcpManager, 'start').mockImplementation(async () => {
      callOrder.push('desk_start');
      connected = true;
      return FAKE_GUI_TOOLS;
    });
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockImplementation(() => (connected ? FAKE_GUI_TOOLS : []));
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) => (connected ? FAKE_GUI_TOOLS.find((t) => t.name === name) : undefined));
    const callToolSpy = vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (toolName) => {
      callOrder.push(`desk_call:${toolName}`);
      return { text: 'Active window: Desktop', isError: false, images: [], raw: {} };
    });

    const capturedSystemPrompts: string[] = [];
    routerMock.routeChatStream.mockImplementation(async (req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
      callOrder.push('model_call');
      const sys = req.messages.find((m) => m.role === 'system')?.content ?? '';
      capturedSystemPrompts.push(sys);
      emit({ type: 'meta', provider: 'gemini', modelId: 'gemini-2.5-flash' });
      if (capturedSystemPrompts.length === 1) {
        emit({ type: 'delta', text: '<computer_tool name="computer_active_window">{}</computer_tool>' });
      } else {
        emit({ type: 'delta', text: 'Sprawdzono aktywne okno: Desktop.' });
      }
      emit({ type: 'done', finishReason: 'stop' });
    });

    const agent = createAgent('agent-gui-init');
    const { taskRepo, task, run } = leaseTask('@computer-use Sprawdź aktywne okno na ekranie.', agent);
    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-desk', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe('desk_start');
    expect(callOrder[1]).toBe('model_call');
    expect(callOrder).toContain('desk_call:computer_active_window');
    expect(capturedSystemPrompts[0]).toContain('computer_screenshot');
    expect(capturedSystemPrompts[0]).toContain('computer_active_window');
    expect(callToolSpy).toHaveBeenCalledTimes(1);
    expect(taskRepo.getById(task.id)!.status).toBe('completed');
  });

  it('does NOT start desk-mcp for a pure non-GUI text task', async () => {
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    const startSpy = vi.spyOn(deskMcpManager, 'start');

    routerMock.routeChatStream.mockImplementation(async (_req: RouteRequest, emit: (ev: Record<string, unknown>) => void) => {
      emit({ type: 'meta', provider: 'gemini', modelId: 'gemini-2.5-flash' });
      emit({ type: 'delta', text: 'Stolica Polski to Warszawa.' });
      emit({ type: 'done', finishReason: 'stop' });
    });

    const agent = createAgent('agent-non-gui');
    const { taskRepo, task, run } = leaseTask('Jaka jest stolica Polski?', agent);
    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-desk', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(startSpy).not.toHaveBeenCalled();
    expect(taskRepo.getById(task.id)!.status).toBe('completed');
  });

  it('fails GUI task without calling model when desk-mcp is not installed', async () => {
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);

    const agent = createAgent('agent-gui-missing');
    const { taskRepo, task, run } = leaseTask('@computer-use Otwórz Notatnik.', agent);
    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-desk', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    const finalTask = taskRepo.getById(task.id)!;
    expect(finalTask.status).not.toBe('completed');
    expect(finalTask.lastError).toContain('DESK_MCP_UNAVAILABLE');
  });

  it('fails GUI task without calling model when desk-mcp init fails', async () => {
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'start').mockRejectedValue(new Error('spawn ETIMEOUT'));

    const agent = createAgent('agent-gui-timeout');
    const { taskRepo, task, run } = leaseTask('@computer-use Otwórz Notatnik.', agent);
    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-desk', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    const finalTask = taskRepo.getById(task.id)!;
    expect(finalTask.status).not.toBe('completed');
    expect(finalTask.lastError).toContain('DESK_MCP_INIT_FAILED');
    expect(finalTask.lastError).toContain('ETIMEOUT');
  });

  it('fails GUI task without calling model when Emergency Stop is active', async () => {
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    const startSpy = vi.spyOn(deskMcpManager, 'start');
    killSwitch.activate('test emergency stop');

    const agent = createAgent('agent-gui-estop');
    const { taskRepo, task, run } = leaseTask('@computer-use Otwórz Notatnik.', agent);
    await runSingleTask(task, run, { activeTasks: new Map(), workerId: 'worker-desk', leaseMs: 60_000, heartbeatMs: 20_000 });

    expect(startSpy).not.toHaveBeenCalled();
    expect(routerMock.routeChatStream).not.toHaveBeenCalled();
    const finalTask = taskRepo.getById(task.id)!;
    expect(finalTask.status).not.toBe('completed');
    expect(finalTask.lastError).toContain('EMERGENCY_STOP');
  });
});
