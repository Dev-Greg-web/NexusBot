import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { runDesktopControlPreflight } from '../../shared/desktop-control/desktopControlPreflight.ts';
import * as notebooklmService from '../../modules/integrations/notebooklm/notebooklmService.ts';
import * as geminiService from '../../modules/integrations/gemini/geminiService.ts';
import * as videoEditingService from '../../modules/media/video/videoEditingService.ts';

const activeWindowTool: NormalizedComputerTool = {
  name: 'computer_active_window', source: 'desk_mcp', description: 'Read active window',
  inputSchema: { type: 'object' }, requiredPermission: 'computer.observe', mutating: false, sensitive: false,
};
const focusTool: NormalizedComputerTool = {
  name: 'computer_focus', source: 'desk_mcp', description: 'Focus window',
  inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
  requiredPermission: 'computer.windows', mutating: true, sensitive: false,
};
const launchTool: NormalizedComputerTool = {
  name: 'computer_launch', source: 'desk_mcp', description: 'Launch app',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  requiredPermission: 'computer.windows', mutating: true, sensitive: false,
};
const typeTool: NormalizedComputerTool = {
  name: 'computer_type', source: 'desk_mcp', description: 'Type text',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  requiredPermission: 'computer.keyboard', mutating: true, sensitive: false,
};

const agent = {
  id: 'audit001-agent', name: 'Audit001 Test', description: '', category: 'General',
  icon: 'cloud', color: 'blue', avatarColor: '#123456', instructions: '', role: 'specialist',
  proactive: false, capabilities: [], tools: [],
  permissions: { 'computer.observe': true, 'computer.windows': true, 'computer.keyboard': true, 'computer.files.read': true, 'computer.files.write': true },
  createdAt: '', updatedAt: '',
} as unknown as AgentRecord;

describe('AUDIT-001: FOCUS_CHANGED deadlock & desk-mcp requirement', () => {
  beforeEach(() => {
    computerUseService.reclaimDesktopControl('Reset for audit001');
    initDatabase();
    getDatabase();
    killSwitch.release();
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(),
      mode: 'full_autonomous',
      agentAuthScope: 'selected',
      desktopControlMode: 'cooperative',
    });
    desktopControlArbiter.resetAfterEmergencyStop();
    desktopControlArbiter.setMode('cooperative');
    desktopControlArbiter.handleDeskMcpConnected();
  });

  afterEach(() => {
    computerUseService.reclaimDesktopControl('Cleanup audit001');
    vi.restoreAllMocks();
    desktopControlArbiter.release(undefined, 'cleanup');
    desktopControlArbiter.resetAfterEmergencyStop();
    killSwitch.release();
  });

  it('allows approved computer_focus and computer_launch to recover after FOCUS_CHANGED without deadlock', async () => {
    const taskId = `audit001-focus-${Date.now()}`;
    const executionId = 'run-1';
    desktopControlArbiter.observeWindow(taskId, 'Notepad', 'win-a');
    expect(desktopControlArbiter.verifyWindow(taskId, 'Browser', 'win-b')).toBe(false);
    expect(desktopControlArbiter.snapshot().owner).toBe('PAUSED');

    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) => {
      if (name === 'computer_active_window') return activeWindowTool;
      if (name === 'computer_focus') return focusTool;
      if (name === 'computer_launch') return launchTool;
      if (name === 'computer_type') return typeTool;
      return undefined;
    });

    const callToolSpy = vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name) => {
      if (name === 'computer_active_window') {
        throw new Error('FOCUS_CHANGED: active window changed from "Notepad" to "Browser".');
      }
      return { isError: false, text: 'focused', images: [], raw: {} };
    });

    // Preflight must NOT deadlock for focus-changing tools when FOCUS_CHANGED fires
    const focusPreflight = await runDesktopControlPreflight({
      toolName: 'computer_focus',
      desktopTaskId: taskId,
      executionId,
      expectedEpoch: killSwitch.getEpoch(),
      signal: new AbortController().signal,
      fallbackActiveWindow: 'Notepad',
    });
    expect(focusPreflight.ok).toBe(true);

    // Preflight MUST still block non-focus-changing mutating tools like computer_type
    const typePreflight = await runDesktopControlPreflight({
      toolName: 'computer_type',
      desktopTaskId: taskId,
      executionId,
      expectedEpoch: killSwitch.getEpoch(),
      signal: new AbortController().signal,
      fallbackActiveWindow: 'Notepad',
    });
    expect(typePreflight.ok).toBe(false);
    if (!typePreflight.ok) expect(typePreflight.error).toContain('FOCUS_CHANGED');

    // Arbiter must allow explicitly authorized computer_focus even while requiresFocusValidation is true
    const authFocus = desktopControlArbiter.authorize(taskId, executionId, 'computer_focus');
    await expect(
      desktopControlArbiter.run(taskId, 'computer_focus', undefined, async () => {
        desktopControlArbiter.observeWindow(taskId, 'Notepad', 'win-a');
        return 'focused';
      }, authFocus, executionId),
    ).resolves.toBe('focused');

    // Same for computer_launch after another FOCUS_CHANGED
    expect(desktopControlArbiter.verifyWindow(taskId, 'OtherApp', 'win-c')).toBe(false);
    const authLaunch = desktopControlArbiter.authorize(taskId, executionId, 'computer_launch');
    await expect(
      desktopControlArbiter.run(taskId, 'computer_launch', undefined, async () => {
        desktopControlArbiter.observeWindow(taskId, 'Calculator', 'win-calc');
        return 'launched';
      }, authLaunch, executionId),
    ).resolves.toBe('launched');

    // Now computer_type with approval succeeds against the updated task window
    const authType = desktopControlArbiter.authorize(taskId, executionId, 'computer_type');
    await expect(
      desktopControlArbiter.run(taskId, 'computer_type', undefined, async () => 'typed', authType, executionId),
    ).resolves.toBe('typed');

    expect(callToolSpy).toHaveBeenCalled();
  });

  it('still blocks computer_type when requiresFocusValidation is true without prior focus/launch', async () => {
    const taskId = `audit001-block-${Date.now()}`;
    const executionId = 'run-block';
    desktopControlArbiter.observeWindow(taskId, 'Notepad', 'win-a');
    expect(desktopControlArbiter.verifyWindow(taskId, 'Browser', 'win-b')).toBe(false);
    const authType = desktopControlArbiter.authorize(taskId, executionId, 'computer_type');
    await expect(
      desktopControlArbiter.run(taskId, 'computer_type', undefined, async () => 'should-not-run', authType, executionId),
    ).rejects.toThrow('RESUME_REQUIRES_FOCUS_VALIDATION');
  });

  it('does not require desk-mcp for notebooklm_open, gemini_open_web, or davinci_project_action', async () => {
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(false);
    desktopControlArbiter.handleDeskMcpDisconnect('disconnected for test');

    const nbSpy = vi.spyOn(notebooklmService, 'executeNotebookLmTool').mockResolvedValue({
      ok: true, status: 'executed', toolName: 'notebooklm_open', source: 'local_fs', text: 'opened', verified: false, durationMs: 1,
    });
    const gemSpy = vi.spyOn(geminiService, 'executeGeminiTool').mockResolvedValue({
      ok: true, status: 'executed', toolName: 'gemini_open_web', source: 'local_fs', text: 'opened', verified: false, durationMs: 1,
    });
    const dvSpy = vi.spyOn(videoEditingService, 'executeVideoEditingTool').mockResolvedValue({
      ok: true, status: 'executed', toolName: 'davinci_project_action', source: 'local_fs', text: 'created', verified: false, durationMs: 1,
    });

    const r1 = await computerUseService.executeTool({ agent, toolName: 'notebooklm_open', args: {} });
    const r2 = await computerUseService.executeTool({ agent, toolName: 'gemini_open_web', args: {} });
    const r3 = await computerUseService.executeTool({ agent, toolName: 'davinci_project_action', args: { action: 'get_settings' } });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);
    expect(nbSpy).toHaveBeenCalledTimes(1);
    expect(gemSpy).toHaveBeenCalledTimes(1);
    expect(dvSpy).toHaveBeenCalledTimes(1);
    expect(r1.error ?? '').not.toMatch(/DESK_MCP_DISCONNECTED|FOCUS_PREFLIGHT_FAILED/);
    expect(r2.error ?? '').not.toMatch(/DESK_MCP_DISCONNECTED|FOCUS_PREFLIGHT_FAILED/);
    expect(r3.error ?? '').not.toMatch(/DESK_MCP_DISCONNECTED|FOCUS_PREFLIGHT_FAILED/);
  });

  it('still blocks API/OS tools when Emergency Stop is active', async () => {
    killSwitch.activate('audit001 stop test');
    const r = await computerUseService.executeTool({ agent, toolName: 'notebooklm_open', args: {} });
    expect(r.ok).toBe(false);
    expect(r.status).toBe('blocked');
    expect(r.error).toMatch(/Emergency Stop/i);
  });
});
