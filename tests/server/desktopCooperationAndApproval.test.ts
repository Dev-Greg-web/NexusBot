import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { desktopControlArbiter as sharedArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { operationLifecycle } from '../../modules/computer-use/operationLifecycle.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';
import { subscribeTaskEvents } from '../../shared/event-hub/eventHub.ts';
import { releaseTaskDesktop, tryAcquireTaskDesktop } from '../../modules/tasks/taskDesktopGate.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';

const activeWindowTool: NormalizedComputerTool = {
  name: 'computer_active_window',
  source: 'desk_mcp',
  description: 'active window',
  inputSchema: { type: 'object' },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

const clickTool: NormalizedComputerTool = {
  name: 'computer_click',
  source: 'desk_mcp',
  description: 'click',
  inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } },
  requiredPermission: 'computer.mouse',
  mutating: true,
  sensitive: false,
};

const launchTool: NormalizedComputerTool = {
  name: 'computer_launch',
  source: 'desk_mcp',
  description: 'launch',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  requiredPermission: 'computer.windows',
  mutating: true,
  sensitive: true,
};

const agent = {
  id: 'coop-agent',
  name: 'Coop Agent',
  description: '',
  category: 'General',
  icon: 'cloud',
  color: 'blue',
  avatarColor: '#123456',
  instructions: '',
  role: 'specialist',
  proactive: false,
  capabilities: [],
  tools: [],
  permissions: { 'computer.observe': true, 'computer.mouse': true, 'computer.windows': true },
  createdAt: '',
  updatedAt: '',
} as unknown as AgentRecord;

describe('Phase 0.4: desktop exclusion, cooperative wait, single ask_before_action approval & overlay completion', () => {
  beforeEach(() => {
    initDatabase();
    getDatabase();
    killSwitch.release();
    operationLifecycle.resetForTesting();
    screenshotFreshness.clearAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    releaseTaskDesktop('desk-task-a');
    releaseTaskDesktop('desk-task-b');
    killSwitch.release();
    operationLifecycle.resetForTesting();
    screenshotFreshness.clearAll();
  });

  it('mutually excludes concurrent desktop tasks via taskDesktopGate', () => {
    expect(tryAcquireTaskDesktop('desk-task-a')).toBe(true);
    expect(tryAcquireTaskDesktop('desk-task-b')).toBe(false);
    releaseTaskDesktop('desk-task-a');
    expect(tryAcquireTaskDesktop('desk-task-b')).toBe(true);
  });

  it('waits for cooperative idle threshold after recordHumanInput and aborts on AbortSignal', async () => {
    const arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 120 }),
    );
    arbiter.handleDeskMcpConnected();
    const auth = arbiter.authorize('t-coop', 'e1', 'computer_click');
    arbiter.recordHumanInput(Date.now());
    expect(arbiter.getCooperativeIdleWaitMs()).toBeGreaterThan(0);

    const start = Date.now();
    await arbiter.run('t-coop', 'computer_click', undefined, async () => 'ok', auth, 'e1');
    expect(Date.now() - start).toBeGreaterThanOrEqual(80);

    const auth2 = arbiter.authorize('t-coop', 'e2', 'computer_click');
    arbiter.recordHumanInput(Date.now());
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 15);
    await expect(arbiter.run('t-coop', 'computer_click', ctrl.signal, async () => 'bad', auth2, 'e2')).rejects.toThrow(/cancelled/i);
  });

  it('prompts ONCE in ask_before_action for non-sensitive click, emits overlay completion, and still requires approval for sensitive launch', async () => {
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(),
      mode: 'ask_before_action',
      agentAuthScope: 'selected',
      desktopControlMode: 'cooperative',
    });
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([activeWindowTool, clickTool, launchTool]);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) =>
      name === activeWindowTool.name ? activeWindowTool : name === clickTool.name ? clickTool : name === launchTool.name ? launchTool : undefined);
    vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name) => {
      if (name === activeWindowTool.name) return { isError: false, text: JSON.stringify({ title: 'TestApp', handle: 1001, pid: 400 }), images: [], raw: {} };
      return { isError: false, text: 'ok', images: [], raw: {} };
    });

    sharedArbiter.resetAfterEmergencyStop();
    sharedArbiter.setMode('cooperative');
    sharedArbiter.handleDeskMcpConnected();
    screenshotFreshness.recordCapture('t-single-ask', null);

    const overlayStatuses: string[] = [];
    const unsub = subscribeTaskEvents((evt) => {
      if (evt.type === 'computer.overlay' && evt.payload.action === 'click') overlayStatuses.push(String(evt.payload.status));
    });

    try {
      const clickPromise = computerUseService.executeTool({
        agent,
        toolName: clickTool.name,
        args: { x: 10, y: 20 },
        taskId: 't-single-ask',
        executionId: 'run-1',
      });
      await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
      expect(computerUseService.listPendingApprovals()).toHaveLength(0);
      const req = computerUseService.getStatus().desktopControlRequest!;
      expect(req.scope).toBe('single');
      computerUseService.resolveDesktopControlRequest(req.id, 'approve');
      const clickRes = await clickPromise;
      expect(clickRes.ok).toBe(true);
      expect(overlayStatuses).toContain('started');
      expect(overlayStatuses.some((s) => s === 'verified' || s === 'executed')).toBe(true);

      // Sensitive launch MUST still trigger explicit pendingApprovals
      const launchPromise = computerUseService.executeTool({
        agent,
        toolName: launchTool.name,
        args: { path: 'notepad.exe' },
        taskId: 't-single-ask',
        executionId: 'run-2',
      });
      await vi.waitFor(() => expect(computerUseService.listPendingApprovals()).toHaveLength(1));
      const appr = computerUseService.listPendingApprovals()[0];
      computerUseService.resolveApproval(appr.id, false);
      const launchRes = await launchPromise;
      expect(launchRes.ok).toBe(false);
    } finally {
      unsub();
    }
  });

  it('cancels pending operations and prunes terminal records on clearActiveTask', () => {
    const pending = operationLifecycle.create({
      taskId: 't-cleanup',
      toolName: 'computer_click',
      args: { x: 1, y: 1 },
      mutating: true,
    });
    operationLifecycle.markValidated(pending.operationId);
    computerUseService.setActiveTask('t-cleanup', 'cleanup test');
    computerUseService.clearActiveTask('t-cleanup', 'CANCELLED');
    expect(operationLifecycle.get(pending.operationId)).toBeNull();
  });
});
