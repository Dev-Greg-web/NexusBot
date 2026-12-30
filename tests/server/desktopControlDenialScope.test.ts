import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

const activeWindow: NormalizedComputerTool = { name: 'computer_active_window', source: 'desk_mcp', description: 'Read active window', inputSchema: { type: 'object' }, requiredPermission: 'computer.observe', mutating: false, sensitive: false };
const typeTool: NormalizedComputerTool = { name: 'computer_type', source: 'desk_mcp', description: 'Type text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, requiredPermission: 'computer.keyboard', mutating: true, sensitive: false };
const agent = { id: 'denial-scope-agent', name: 'Denial Scope Test', description: '', category: 'General', icon: 'cloud', color: 'blue', avatarColor: '#123456', instructions: '', role: 'specialist', proactive: false, capabilities: [], tools: [], permissions: { 'computer.observe': true, 'computer.keyboard': true }, createdAt: '', updatedAt: '' } as unknown as AgentRecord;

describe('desktop consent denial scope', () => {
  beforeEach(() => {
    computerUseService.reclaimDesktopControl('Reset desktop consent state for test.');
    initDatabase(); getDatabase(); killSwitch.release();
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(), mode: 'full_autonomous', agentAuthScope: 'selected', desktopControlMode: 'cooperative',
    });
    desktopControlArbiter.resetAfterEmergencyStop();
    desktopControlArbiter.setMode('cooperative');
    desktopControlArbiter.handleDeskMcpConnected();
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([activeWindow, typeTool]);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) => name === activeWindow.name ? activeWindow : name === typeTool.name ? typeTool : undefined);
    vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name) => name === activeWindow.name
      ? { isError: false, text: JSON.stringify({ title: 'Untitled - Notepad', windowId: 'test-window' }), images: [], raw: {} }
      : { isError: false, text: 'typed', images: [], raw: {} });
  });

  afterEach(() => {
    computerUseService.reclaimDesktopControl('Test cleanup.');
    vi.restoreAllMocks();
    computerUseService.clearActiveTask('denial-scope-task', 'CANCELLED');
    desktopControlArbiter.release(undefined, 'test cleanup');
    desktopControlArbiter.resetAfterEmergencyStop();
    killSwitch.release();
  });

  it('suppresses repeat prompts for the denied execution but asks again for a new execution', async () => {
    const taskId = `denial-scope-task-${Date.now()}`;
    const first = computerUseService.executeTool({ agent, toolName: typeTool.name, args: { text: 'first' }, taskId, executionId: 'run-1' });
    await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
    const request = computerUseService.getStatus().desktopControlRequest!;
    expect(request).toMatchObject({ taskId, executionId: 'run-1', toolName: typeTool.name });
    computerUseService.resolveDesktopControlRequest(request.id, 'deny');
    expect((await first).ok).toBe(false);

    const repeated = await computerUseService.executeTool({ agent, toolName: typeTool.name, args: { text: 'same execution' }, taskId, executionId: 'run-1' });
    expect(repeated.ok).toBe(false);
    expect(computerUseService.getStatus().desktopControlRequest).toBeNull();

    const next = computerUseService.executeTool({ agent, toolName: typeTool.name, args: { text: 'new execution' }, taskId, executionId: 'run-2' });
    await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
    const nextRequest = computerUseService.getStatus().desktopControlRequest!;
    expect(nextRequest).toMatchObject({ taskId, executionId: 'run-2', toolName: typeTool.name });
    computerUseService.resolveDesktopControlRequest(nextRequest.id, 'approve');
    expect((await next).ok).toBe(true);
  });
});
