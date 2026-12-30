import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';

const activeWindow: NormalizedComputerTool = { name: 'computer_active_window', source: 'desk_mcp', description: 'active window', inputSchema: { type: 'object' }, requiredPermission: 'computer.observe', mutating: false, sensitive: false };
const launchTool: NormalizedComputerTool = { name: 'computer_launch', source: 'desk_mcp', description: 'launch app', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }, requiredPermission: 'computer.windows', mutating: true, sensitive: false };
const typeTool: NormalizedComputerTool = { name: 'computer_type', source: 'desk_mcp', description: 'type text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, requiredPermission: 'computer.keyboard', mutating: true, sensitive: false };
const agent = { id: 'persist-agent', name: 'Persistent Agent', description: '', category: 'General', icon: 'cloud', color: 'blue', avatarColor: '#123456', instructions: '', role: 'specialist', proactive: false, capabilities: [], tools: [], permissions: { 'computer.observe': true, 'computer.windows': true, 'computer.keyboard': true }, createdAt: '', updatedAt: '' } as unknown as AgentRecord;

describe('Persistent task-level desktop control', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    killSwitch.release();
  });

  it('keeps task lease alive across multiple tools and heartbeats, then releases on completion or timeout', async () => {
    vi.useFakeTimers();
    const arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }),
      { leaseMs: 120, heartbeatMs: 40, taskMaxDurationMs: 500 },
    );
    arbiter.handleDeskMcpConnected();
    const auth = arbiter.authorizeTask('task-p1', 'run-1', 500);
    arbiter.acquireTaskLease('task-p1', auth, 500);
    expect(arbiter.hasActiveTaskControl('task-p1')).toBe(true);

    // First tool runs and keeps lease alive
    await arbiter.run('task-p1', 'computer_launch', undefined, async () => 'launched', auth, 'run-1');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'AI', taskId: 'task-p1', scope: 'task' });

    // Lease stays renewed while model thinks
    await vi.advanceTimersByTimeAsync(220);
    expect(arbiter.hasActiveTaskControl('task-p1')).toBe(true);

    // Second tool runs without re-authorizing
    await arbiter.run('task-p1', 'computer_type', undefined, async () => 'typed', auth, 'run-2');
    expect(arbiter.snapshot().owner).toBe('AI');

    // Hard timeout releases the task lease automatically
    await vi.advanceTimersByTimeAsync(350);
    expect(arbiter.hasActiveTaskControl('task-p1')).toBe(false);
    expect(arbiter.snapshot().owner).toBe('IDLE');
  });

  it('aborts and blocks subsequent actions on reclaim or Emergency Stop', async () => {
    const arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }),
      { leaseMs: 5000, heartbeatMs: 1000, taskMaxDurationMs: 60000 },
    );
    arbiter.handleDeskMcpConnected();
    const auth = arbiter.authorizeTask('task-r1', 'run-1');
    arbiter.acquireTaskLease('task-r1', auth);
    arbiter.reclaimByUser('manual reclaim');
    expect(arbiter.hasActiveTaskControl('task-r1')).toBe(false);
    expect(arbiter.snapshot().owner).toBe('USER');
    await expect(arbiter.run('task-r1', 'computer_type', undefined, async () => 'bad', auth, 'run-2')).rejects.toThrow('GUI_PERMISSION_INVALID');

    arbiter.emergencyStop();
    expect(arbiter.snapshot().owner).toBe('STOPPED');
    await expect(arbiter.run('task-r1', 'computer_type', undefined, async () => 'bad', auth, 'run-3')).rejects.toThrow('EMERGENCY_STOP_ACTIVE');
  });

  describe('service integration: single prompt per task', () => {
    beforeEach(() => {
      initDatabase(); getDatabase(); killSwitch.release();
      vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
        ...computerUseService.getSettings(),
        mode: 'full_autonomous',
        agentAuthScope: 'selected',
        desktopControlMode: 'cooperative',
      });
      vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
      vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([activeWindow, launchTool, typeTool]);
      vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) =>
        name === activeWindow.name ? activeWindow : name === launchTool.name ? launchTool : name === typeTool.name ? typeTool : undefined);
      vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name) => {
        if (name === activeWindow.name) return { isError: false, text: JSON.stringify({ title: 'Untitled - Notepad', handle: 1001, pid: 400 }), images: [], raw: {} };
        if (name === launchTool.name) return { isError: false, text: JSON.stringify({ ok: true, pid: 400 }), images: [], raw: {} };
        return { isError: false, text: 'typed', images: [], raw: {} };
      });
    });

    it('asks for consent once for a task and executes subsequent GUI tools without prompting again', async () => {
      const taskId = `single-consent-task-${Date.now()}`;
      computerUseService.setActiveTask(taskId, 'Notepad E2E');
      const { desktopControlArbiter: sharedArbiter } = await import('../../shared/desktop-control/desktopControlArbiter.ts');
      sharedArbiter.resetAfterEmergencyStop();
      sharedArbiter.setMode('cooperative');
      sharedArbiter.handleDeskMcpConnected();

      const first = computerUseService.executeTool({ agent, toolName: launchTool.name, args: { path: 'notepad.exe' }, taskId, executionId: 'run-1' });
      await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
      const req = computerUseService.getStatus().desktopControlRequest!;
      expect(req.scope).toBe('task');
      computerUseService.resolveDesktopControlRequest(req.id, 'approve');
      const launchRes = await first;
      expect(launchRes.ok).toBe(true);

      // Second mutating tool executes immediately with NO pending request!
      const secondRes = await computerUseService.executeTool({ agent, toolName: typeTool.name, args: { text: 'HELLO' }, taskId, executionId: 'run-2' });
      expect(secondRes.ok).toBe(true);
      expect(computerUseService.getStatus().desktopControlRequest).toBeNull();
      expect(computerUseService.getStatus().desktopControl?.owner).toBe('AI');

      // Completing the task releases the desktop lease
      computerUseService.clearActiveTask(taskId, 'COMPLETED');
      expect(computerUseService.getStatus().desktopControl?.owner).toBe('IDLE');
    });
  });
});
