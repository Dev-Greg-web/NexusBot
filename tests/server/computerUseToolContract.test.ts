import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { ALL_COMPUTER_USE_PERMISSIONS, type NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { buildComputerUsePromptBlock } from '../../modules/computer-use/computerUsePrompt.ts';
import { COMPUTER_TOOL_ALIASES, parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { parseComputerToolCallsWithDiscovery } from '../../modules/computer-use/computerUseToolDiscovery.ts';
import { runComputerUseLoop } from '../../modules/computer-use/computerUseLoop.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { AUDIO_TOOLS } from '../../modules/media/audio/audioTools.ts';
import { DOCUMENT_TOOLS } from '../../modules/documents/documentTools.ts';
import { GEMINI_TOOLS } from '../../modules/integrations/gemini/geminiTools.ts';
import { NOTEBOOKLM_TOOLS } from '../../modules/integrations/notebooklm/notebooklmTools.ts';
import { VIDEO_EDITING_TOOLS } from '../../modules/media/video/videoEditingTools.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

function makeAgent(): AgentRecord {
  const permissions = Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((p) => [p, true]));
  return {
    id: 'test-cu-contract-agent',
    name: 'CU Contract Tester',
    role: 'specialist',
    isSystem: false,
    proactive: false,
    description: 'Test agent',
    instructions: 'Test',
    color: '#22d3ee',
    mascot: 'cloud',
    capabilities: ['computer_use'],
    tools: [],
    permissions,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    aiConfig: { mode: 'manual', primaryProvider: 'gemini', primaryModelId: 'gemini-3.5-flash', fallbackChain: [] },
  } as unknown as AgentRecord;
}

const COMPUTER_TYPE_TOOL: NormalizedComputerTool = {
  name: 'computer_type',
  source: 'desk_mcp',
  title: 'Type text',
  description: 'Types text into the currently focused window.',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string' },
      inputMode: { type: 'string', enum: ['unicode', 'paste'] },
      delayMs: { type: 'integer', minimum: 0, maximum: 500 },
    },
    required: ['text'],
  },
  requiredPermission: 'computer.keyboard',
  mutating: true,
  sensitive: false,
};

const ACTIVE_WINDOW_TOOL: NormalizedComputerTool = {
  name: 'computer_active_window',
  source: 'desk_mcp',
  title: 'Active window',
  description: 'Returns the active window title.',
  inputSchema: { type: 'object', properties: {} },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

describe('Computer Use tool contract (single source of truth)', () => {
  beforeEach(() => {
    initDatabase();
    getDatabase();
    killSwitch.release();
    desktopControlArbiter.resetAfterEmergencyStop();
    desktopControlArbiter.setMode('cooperative');
    computerUseService.updateSettings({
      mode: 'full_autonomous',
      terminalEnabled: true,
      desktopControlMode: 'cooperative',
      agentAuthScope: 'all_agents',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    desktopControlArbiter.release(undefined, 'test cleanup');
    desktopControlArbiter.resetAfterEmergencyStop();
  });

  it('1. registers all canonical tools without duplicates and matches getStatus().toolCount', () => {
    const tools = computerUseService.listTools();
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);

    const status = computerUseService.getStatus();
    expect(status.toolCount).toBe(tools.length);
    expect(status.deskMcpToolCount).toBe(tools.filter((t) => t.source === 'desk_mcp').length);
    expect(status.localFsToolCount).toBe(tools.filter((t) => t.source === 'local_fs').length);
    expect(status.localShellToolCount).toBe(tools.filter((t) => t.source === 'local_shell').length);
  });

  it('2. model instructions contain no unsupported tool names when desk-mcp is disconnected or connected', () => {
    const agent = makeAgent();

    // Disconnected state: no computer_* tool names should be recommended as callable
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([]);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    const disconnectedPrompt = buildComputerUsePromptBlock(agent) ?? '';
    const disconnectedKnown = new Set(computerUseService.listTools().map((t) => t.name));
    const disconnectedRefs = (disconnectedPrompt.match(/\bcomputer_[a-z0-9_]+\b/g) ?? []).filter((name) => name !== 'computer_tool');
    for (const ref of disconnectedRefs) {
      expect(disconnectedKnown.has(ref)).toBe(true);
    }

    // Connected state: every backticked tool name in desk-mcp section is registered
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL]);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    const connectedPrompt = buildComputerUsePromptBlock(agent) ?? '';
    const connectedKnown = new Set(computerUseService.listTools().map((t) => t.name));
    expect(connectedPrompt).toContain('`computer_type`');
    expect(connectedPrompt).toContain('`computer_active_window`');
    const deskRefs = (connectedPrompt.match(/\bcomputer_[a-z0-9_]+\b/g) ?? []).filter((name) => name !== 'computer_tool');
    for (const ref of deskRefs) {
      expect(connectedKnown.has(ref)).toBe(true);
    }
  });

  it('3. every registered local tool is recognized by the dispatcher instead of falling through to unknown', async () => {
    const agent = makeAgent();
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([]);

    // Probe real representative tools from previously-omitted suites
    const sampleTools = [DOCUMENT_TOOLS[0], AUDIO_TOOLS[0], NOTEBOOKLM_TOOLS[0], GEMINI_TOOLS[0], VIDEO_EDITING_TOOLS[0]].filter(Boolean);
    expect(sampleTools.length).toBeGreaterThanOrEqual(4);
    for (const tool of sampleTools) {
      const res = await computerUseService.executeTool({ agent, toolName: tool.name, args: {} });
      expect(res.error ?? '').not.toMatch(/is not available/i);
    }
  });

  it('4. every registered tool has a valid object schema and invalid args are rejected before dispatch', async () => {
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([COMPUTER_TYPE_TOOL]);
    for (const tool of computerUseService.listTools()) {
      expect(tool.inputSchema).toBeTruthy();
      expect(typeof tool.inputSchema).toBe('object');
      expect((tool.inputSchema as { type?: string }).type).toBe('object');
    }

    const validation = validateToolArgs(COMPUTER_TYPE_TOOL.inputSchema, { wrongField: 123 });
    expect(validation.valid).toBe(false);
    expect(validation.errors.length).toBeGreaterThan(0);

    const callSpy = vi.spyOn(deskMcpManager, 'callTool');
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) => (name === 'computer_type' ? COMPUTER_TYPE_TOOL : undefined));
    const res = await computerUseService.executeTool({
      agent: makeAgent(),
      toolName: 'computer_type',
      args: { wrongField: 123 },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Schema validation failed/i);
    expect(callSpy).not.toHaveBeenCalled();
  });

  it('5. rejects unknown tool names with a diagnostic listing available tools', () => {
    const known = new Set(['fs_read_file', 'computer_type']);
    const parsed = parseComputerToolCallsDetailed('<computer_tool name="nonexistent_tool">{}</computer_tool>', known);
    expect(parsed.calls).toEqual([]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]).toContain('Unknown Computer Use tool "nonexistent_tool".');
    expect(parsed.errors[0]).toContain('Available tools:');
    expect(parsed.errors[0]).toContain('computer_type');
    expect(parsed.errors[0]).toContain('fs_read_file');
  });

  it('6. accepts computer_type when discovered from desk-mcp (including lazy start in loop) and rejects with diagnostics if unavailable', async () => {
    // Unavailable case
    const noDeskParsed = parseComputerToolCallsDetailed(
      '<computer_tool name="computer_type">{"text":"hi"}</computer_tool>',
      new Set(['fs_read_file']),
    );
    expect(noDeskParsed.calls).toEqual([]);
    expect(noDeskParsed.errors[0]).toContain('Unknown Computer Use tool "computer_type".');
    expect(noDeskParsed.errors[0]).toContain('Available tools: fs_read_file');

    // Lazy start case inside runComputerUseLoop
    let connected = false;
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isConnected').mockImplementation(() => connected);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockImplementation(() => (connected ? [ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL] : []));
    const startSpy = vi.spyOn(deskMcpManager, 'start').mockImplementation(async () => {
      connected = true;
      return [ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL];
    });
    const controller = new AbortController();
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockImplementation(async () => {
      controller.abort();
      return {
        ok: true,
        status: 'executed',
        toolName: 'computer_type',
        source: 'desk_mcp',
        text: 'typed',
        verified: false,
        durationMs: 5,
      };
    });

    const result = await runComputerUseLoop({
      agent: makeAgent(),
      routeConfig: { mode: 'manual', primaryProvider: 'gemini', primaryModelId: 'gemini-3.5-flash', fallbackChain: [], apiKeys: {} } as never,
      baseMessages: [{ role: 'user', content: 'Type hi' }],
      initialAssistantText: '<computer_tool name="computer_type">{"text":"hi"}</computer_tool>',
      taskId: 'task-lazy-type',
      executionId: 'run-lazy-type',
      emit: () => {},
      emitToolStep: () => {},
      signal: controller.signal,
    });
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(execSpy).toHaveBeenCalledTimes(1);
    expect(execSpy.mock.calls[0][0].toolName).toBe('computer_type');
    expect(result.failureReason ?? '').not.toContain('Unknown Computer Use tool');
  });

  it('7. never dispatches after a parse or validation error', async () => {
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(false);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([]);
    const execSpy = vi.spyOn(computerUseService, 'executeTool');

    const result = await runComputerUseLoop({
      agent: makeAgent(),
      routeConfig: { mode: 'manual', primaryProvider: 'gemini', primaryModelId: 'gemini-3.5-flash', fallbackChain: [], apiKeys: {} } as never,
      baseMessages: [{ role: 'user', content: 'Bad tool' }],
      initialAssistantText: '<computer_tool name="computer_foobar">{"x":1}</computer_tool>',
      taskId: 'task-bad-tool',
      executionId: 'run-bad-tool',
      emit: () => {},
      emitToolStep: () => {},
    });

    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toContain('Unknown Computer Use tool "computer_foobar".');
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('8. & 9. blocks GUI mutation before consent and binds consent + dispatch to the exact same taskId/executionId', async () => {
    const agent = makeAgent();
    const taskId = 'task-consent-binding-1';
    const executionId = 'run-consent-binding-1';

    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL]);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) =>
      name === 'computer_type' ? COMPUTER_TYPE_TOOL : name === 'computer_active_window' ? ACTIVE_WINDOW_TOOL : undefined,
    );
    const callSpy = vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name, _args, options) => {
      if (name === 'computer_active_window') {
        return { isError: false, text: JSON.stringify({ title: 'Untitled - Notepad', windowId: 'hwnd-1' }), images: [], raw: {} };
      }
      expect(options?.taskId).toBe(taskId);
      expect(options?.executionId).toBe(executionId);
      expect(options?.controlAuthorization?.executionId).toBe(executionId);
      return { isError: false, text: 'typed ok', images: [], raw: {} };
    });

    // Denied consent -> zero computer_type dispatch
    const deniedPromise = computerUseService.executeTool({
      agent,
      toolName: 'computer_type',
      args: { text: 'should not type' },
      taskId,
      executionId,
    });
    await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
    const deniedReq = computerUseService.getStatus().desktopControlRequest!;
    expect(deniedReq.taskId).toBe(taskId);
    expect(deniedReq.executionId).toBe(executionId);
    computerUseService.resolveDesktopControlRequest(deniedReq.id, 'deny');
    const deniedRes = await deniedPromise;
    expect(deniedRes.ok).toBe(false);
    expect(callSpy.mock.calls.filter(([name]) => name === 'computer_type')).toHaveLength(0);

    // Approved consent on a fresh taskId -> dispatches with identical taskId/executionId
    const approvedTaskId = 'task-consent-binding-2';
    const approvedExecutionId = 'run-consent-binding-2';
    const approvedCallSpy = vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name, _args, options) => {
      if (name === 'computer_active_window') {
        return { isError: false, text: JSON.stringify({ title: 'Untitled - Notepad', windowId: 'hwnd-2' }), images: [], raw: {} };
      }
      expect(options?.taskId).toBe(approvedTaskId);
      expect(options?.executionId).toBe(approvedExecutionId);
      return { isError: false, text: 'typed ok', images: [], raw: {} };
    });
    const approvedPromise = computerUseService.executeTool({
      agent,
      toolName: 'computer_type',
      args: { text: 'approved text' },
      taskId: approvedTaskId,
      executionId: approvedExecutionId,
    });
    await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
    const approvedReq = computerUseService.getStatus().desktopControlRequest!;
    expect(approvedReq.taskId).toBe(approvedTaskId);
    expect(approvedReq.executionId).toBe(approvedExecutionId);
    computerUseService.resolveDesktopControlRequest(approvedReq.id, 'approve');
    const approvedRes = await approvedPromise;
    expect(approvedRes.ok).toBe(true);
    expect(approvedCallSpy.mock.calls.filter(([name]) => name === 'computer_type')).toHaveLength(1);
  });

  it('10. reclaim invalidates pending consent and blocks subsequent GUI operations', async () => {
    const agent = makeAgent();
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL]);
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) =>
      name === 'computer_type' ? COMPUTER_TYPE_TOOL : name === 'computer_active_window' ? ACTIVE_WINDOW_TOOL : undefined,
    );
    const callSpy = vi.spyOn(deskMcpManager, 'callTool').mockImplementation(async (name) => {
      if (name === 'computer_active_window') {
        return { isError: false, text: JSON.stringify({ title: 'Untitled - Notepad' }), images: [], raw: {} };
      }
      return { isError: false, text: 'should never run', images: [], raw: {} };
    });

    const pending = computerUseService.executeTool({
      agent,
      toolName: 'computer_type',
      args: { text: 'blocked by reclaim' },
      taskId: 'task-reclaim-test',
      executionId: 'run-reclaim-test',
    });
    await vi.waitFor(() => expect(computerUseService.getStatus().desktopControlRequest).toBeTruthy());
    computerUseService.reclaimDesktopControl('user grabbed control');
    const res = await pending;
    expect(res.ok).toBe(false);
    expect(callSpy.mock.calls.filter(([name]) => name === 'computer_type')).toHaveLength(0);
    expect(computerUseService.getStatus().desktopControlRequest).toBeNull();
  });

  it('11. provider failure does not mutate the tool registry', () => {
    const before = computerUseService.listTools().map((t) => t.name).sort();
    // Simulate a failed parse / rejection with provider-like unknown call
    const parsed = parseComputerToolCallsDetailed('<computer_tool name="provider_error_tool">{}</computer_tool>', new Set(before));
    expect(parsed.errors.length).toBeGreaterThan(0);
    const after = computerUseService.listTools().map((t) => t.name).sort();
    expect(after).toEqual(before);
  });

  it('12. explicit aliases map exclusively to canonical registered tools', () => {
    const canonicalNames = new Set(computerUseService.listTools().map((t) => t.name));
    for (const [alias, target] of Object.entries(COMPUTER_TOOL_ALIASES)) {
      expect(alias).toBe(alias.toLowerCase());
      expect(canonicalNames.has(target)).toBe(true);
    }
  });

  it('13. reproduces task-1798160005801-4s21i: aligns prompt, registry, validator, and dispatcher for computer_type while rejecting computer_use', async () => {
    const agent = makeAgent();
    let connected = false;
    vi.spyOn(deskMcpManager, 'isInstalled').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'isConnected').mockImplementation(() => connected);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockImplementation(() => (connected ? [ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL] : []));
    vi.spyOn(deskMcpManager, 'getTool').mockImplementation((name) =>
      connected ? (name === 'computer_type' ? COMPUTER_TYPE_TOOL : name === 'computer_active_window' ? ACTIVE_WINDOW_TOOL : undefined) : undefined,
    );
    const startSpy = vi.spyOn(deskMcpManager, 'start').mockImplementation(async () => {
      connected = true;
      return [ACTIVE_WINDOW_TOOL, COMPUTER_TYPE_TOOL];
    });

    // Exact payload from task-1798160005801-4s21i (shared helper used by taskWorkerExecution, chatRoute, and computerUseLoop)
    const liveCall = '<computer_tool name="computer_type">{"text":"NEXUS E2E handoff approved"}</computer_tool>';
    const discovery = await parseComputerToolCallsWithDiscovery(liveCall);
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(discovery.parsed.errors).toEqual([]);
    expect(discovery.parsed.calls).toEqual([
      { name: 'computer_type', originalName: 'computer_type', args: { text: 'NEXUS E2E handoff approved' } },
    ]);

    // Verify 4-layer alignment after discovery: prompt, registry, validator, dispatcher
    const registryNames = new Set(computerUseService.listTools().map((t) => t.name));
    expect([...discovery.knownTools].sort()).toEqual([...registryNames].sort());
    const promptAfter = buildComputerUsePromptBlock(agent) ?? '';
    expect(promptAfter).toContain('`computer_type`');
    expect(promptAfter).toContain('`computer_active_window`');

    // Verify retry hallucination ("computer_use" from attempts 2 & 3) is still explicitly rejected
    const hallucinated = await parseComputerToolCallsWithDiscovery('<computer_tool name="computer_use">{"text":"NEXUS E2E handoff approved"}</computer_tool>');
    expect(hallucinated.parsed.calls).toEqual([]);
    expect(hallucinated.parsed.errors[0]).toContain('Unknown Computer Use tool "computer_use".');
    expect(hallucinated.parsed.errors[0]).toContain('computer_type');
    // Contract does not mutate between attempt and retry
    expect([...hallucinated.knownTools].sort()).toEqual([...registryNames].sort());
  });
});
