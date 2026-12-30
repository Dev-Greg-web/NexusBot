import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseComputerToolCalls } from '../../modules/computer-use/computerUseLoop.ts';
import { classifyTool, evaluateAccess } from '../../modules/computer-use/computerUsePermissions.ts';
import type { ComputerUseSettings, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { executeLocalFsTool, isProtectedPath, validateApprovedPath } from '../../modules/computer-use/localFileService.ts';
import { executeLocalShellTool } from '../../modules/computer-use/localShellService.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-cu-test-'));

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function makeAgent(permissions: Record<string, boolean>, overrides?: Partial<AgentRecord>): AgentRecord {
  const now = new Date().toISOString();
  return {
    id: overrides?.id ?? 'agent-test',
    name: overrides?.name ?? 'Test Agent',
    description: '',
    category: 'Operations',
    icon: 'star',
    color: 'azure',
    instructions: '',
    aiConfig: {
      mode: 'manual',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.3, maxTokens: 1024 },
    },
    permissions,
    isSystem: overrides?.isSystem,
    role: overrides?.role,
    status: 'Ready',
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
}

function makeSettings(
  mode: ComputerUseSettings['mode'],
  overrides?: Partial<ComputerUseSettings>,
): ComputerUseSettings {
  return {
    mode,
    approvedDirs: [tmpDir],
    sensitiveApprovalRequired: true,
    emergencyHotkey: 'Ctrl+Shift+F12',
    allowAllUserDirs: false,
    agentAuthScope: 'selected',
    terminalEnabled: true,
    desktopControlMode: 'cooperative',
    desktopIdleThresholdMs: 2000,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeTool(name: string): NormalizedComputerTool {
  const cls = classifyTool(name);
  const source = name.startsWith('fs_') ? 'local_fs' : name.startsWith('shell_') ? 'local_shell' : 'desk_mcp';
  return {
    name,
    source,
    description: '',
    inputSchema: {},
    ...cls,
  };
}

describe('Computer Use permissions and FULL AUTONOMOUS mode', () => {
  it('blocks unauthorized agent lacking computer.* permission in selected scope', () => {
    const res = evaluateAccess({
      agent: makeAgent({}),
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous', { agentAuthScope: 'selected' }),
      emergencyStopped: false,
      paused: false,
    });
    expect(res.decision).toBe('deny');
  });

  it('enforces orchestrator_only and all_agents scopes', () => {
    const subagent = makeAgent({ 'computer.mouse': true }, { id: 'sub-1', name: 'Sub' });
    const orch = makeAgent({ 'computer.mouse': true }, { id: 'nexus-orchestrator', isSystem: true, role: 'system_orchestrator' });

    const onlyOrchSub = evaluateAccess({
      agent: subagent,
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous', { agentAuthScope: 'orchestrator_only' }),
      emergencyStopped: false,
      paused: false,
    });
    expect(onlyOrchSub.decision).toBe('deny');

    const onlyOrchSelf = evaluateAccess({
      agent: orch,
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous', { agentAuthScope: 'orchestrator_only' }),
      emergencyStopped: false,
      paused: false,
    });
    expect(onlyOrchSelf.decision).toBe('allow');

    const allAgentsNew = evaluateAccess({
      agent: makeAgent({}, { id: 'future-sub' }),
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous', { agentAuthScope: 'all_agents' }),
      emergencyStopped: false,
      paused: false,
    });
    expect(allAgentsNew.decision).toBe('allow');

    const allAgentsRevoked = evaluateAccess({
      agent: makeAgent({ 'computer.mouse': false }, { id: 'revoked-sub' }),
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous', { agentAuthScope: 'all_agents' }),
      emergencyStopped: false,
      paused: false,
    });
    expect(allAgentsRevoked.decision).toBe('deny');
  });

  it('allows ordinary desktop, file, delete, and shell actions in full_autonomous without prompts', () => {
    const agent = makeAgent({
      'computer.keyboard': true,
      'computer.windows': true,
      'computer.files.delete': true,
      'computer.terminal': true,
    });
    const settings = makeSettings('full_autonomous');

    expect(evaluateAccess({ agent, tool: makeTool('computer_launch'), args: { path: 'notepad.exe' }, settings, emergencyStopped: false, paused: false }).decision).toBe('allow');
    expect(evaluateAccess({ agent, tool: makeTool('computer_type'), args: { text: 'hello' }, settings, emergencyStopped: false, paused: false }).decision).toBe('allow');
    expect(evaluateAccess({ agent, tool: makeTool('fs_delete'), args: { path: path.join(tmpDir, 'tmp.txt') }, settings, emergencyStopped: false, paused: false }).decision).toBe('allow');
    expect(evaluateAccess({ agent, tool: makeTool('shell_exec'), args: { command: 'Write-Output ok' }, settings, emergencyStopped: false, paused: false }).decision).toBe('allow');

    // Consequential installer still requests approval
    expect(evaluateAccess({ agent, tool: makeTool('computer_launch'), args: { path: 'setup.exe' }, settings, emergencyStopped: false, paused: false }).decision).toBe('require_approval');
  });

  it('preserves observe_only and ask_before_action modes', () => {
    const agent = makeAgent({ 'computer.observe': true, 'computer.mouse': true, 'computer.keyboard': true });
    expect(evaluateAccess({ agent, tool: makeTool('computer_screenshot'), args: {}, settings: makeSettings('observe_only'), emergencyStopped: false, paused: false }).decision).toBe('allow');
    expect(evaluateAccess({ agent, tool: makeTool('computer_click'), args: { x: 10, y: 10 }, settings: makeSettings('observe_only'), emergencyStopped: false, paused: false }).decision).toBe('deny');
    expect(evaluateAccess({ agent, tool: makeTool('computer_type'), args: { text: 'hello' }, settings: makeSettings('ask_before_action'), emergencyStopped: false, paused: false }).decision).toBe('require_approval');
  });

  it('enforces emergency stop and blocks security bypasses even in full_autonomous', () => {
    const agent = makeAgent({ 'computer.mouse': true, 'computer.windows': true, 'computer.terminal': true });
    const stopped = evaluateAccess({
      agent,
      tool: makeTool('computer_click'),
      args: { x: 10, y: 10 },
      settings: makeSettings('full_autonomous'),
      emergencyStopped: true,
      paused: false,
    });
    expect(stopped.decision).toBe('deny');
    expect(stopped.reason).toMatch(/Emergency Stop/i);

    const uac = evaluateAccess({
      agent,
      tool: makeTool('computer_launch'),
      args: { path: 'powershell.exe', args: ['-Verb', 'RunAs'] },
      settings: makeSettings('full_autonomous'),
      emergencyStopped: false,
      paused: false,
      userApproved: true,
    });
    expect(uac.decision).toBe('deny');

    const defender = evaluateAccess({
      agent,
      tool: makeTool('shell_exec'),
      args: { command: 'Set-MpPreference -DisableRealtimeMonitoring $true' },
      settings: makeSettings('full_autonomous'),
      emergencyStopped: false,
      paused: false,
    });
    expect(defender.decision).toBe('deny');
  });
});

describe('Local filesystem security and shell tool', () => {
  it('blocks protected Windows system paths even with allowAllUserDirs enabled', () => {
    expect(isProtectedPath('C:\\Windows\\System32\\cmd.exe')).toBe(true);
    expect(isProtectedPath(path.join(tmpDir, '.nexus-master.key'))).toBe(true);
    expect(() => validateApprovedPath('C:\\Windows\\System32\\drivers\\etc\\hosts', [tmpDir], { allowAllUserDirs: true })).toThrow(/Access denied/i);
    expect(() => validateApprovedPath(path.join(tmpDir, '..', '..', 'outside.txt'), [tmpDir], { allowAllUserDirs: false })).toThrow(/Access denied/i);
    // allowAllUserDirs permits ordinary non-system path
    const userPath = path.join(os.homedir(), 'NEXUS_CHECK_ALLOW.txt');
    expect(validateApprovedPath(userPath, [tmpDir], { allowAllUserDirs: true })).toBeTruthy();
  });

  it('writes, reads, edits, deletes and verifies files', () => {
    const filePath = path.join(tmpDir, 'verify.txt');
    expect(executeLocalFsTool('fs_write_file', { path: filePath, content: 'NEXUS TEST' }, [tmpDir]).verified).toBe(true);
    expect(executeLocalFsTool('fs_read_file', { path: filePath }, [tmpDir]).text).toBe('NEXUS TEST');
    expect(executeLocalFsTool('fs_edit_file', { path: filePath, target: 'TEST', replacement: 'VERIFIED' }, [tmpDir]).verified).toBe(true);
    writeFileSync(path.join(tmpDir, 'todel.txt'), 'bye', 'utf8');
    expect(executeLocalFsTool('fs_delete', { path: path.join(tmpDir, 'todel.txt') }, [tmpDir]).verified).toBe(true);
  });

  it('executes ordinary PowerShell commands and blocks dangerous ones', async () => {
    const okRes = await executeLocalShellTool(
      'shell_exec',
      { command: 'Write-Output "NEXUS_SHELL_OK"', cwd: tmpDir },
      { approvedDirs: [tmpDir] },
    );
    expect(okRes.ok).toBe(true);
    expect(okRes.text).toContain('NEXUS_SHELL_OK');

    const badRes = await executeLocalShellTool(
      'shell_exec',
      { command: 'netsh advfirewall set allprofiles state off', cwd: tmpDir },
      { approvedDirs: [tmpDir] },
    );
    expect(badRes.ok).toBe(false);
    expect(badRes.status).toBe('blocked');
  });
});

describe('parseComputerToolCalls', () => {
  it('parses single-quoted JSON args from <computer_tool> tags', () => {
    const calls = parseComputerToolCalls(
      `Step 1:\n<computer_tool name="computer_screenshot" args='{"scale":0.5}' />\n<computer_tool name="shell_exec" args='{"command":"dir"}' />`,
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ name: 'computer_screenshot', args: { scale: 0.5 } });
    expect(calls[1]).toEqual({ name: 'shell_exec', args: { command: 'dir' } });
  });
});
