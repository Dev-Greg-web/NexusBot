import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { RouteRequest, RouterEvent } from '../../modules/router/router.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { runComputerUseLoop } from '../../modules/computer-use/computerUseLoop.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import {
  continueProseOnlyWorkflow,
  MAX_PROSE_CONTINUATIONS,
  taskRequiresToolExecution,
  withActiveModel,
} from '../../modules/computer-use/workflowContinuation.ts';

vi.mock('../../modules/tools/webSearch.ts', () => ({
  searchWeb: vi.fn().mockResolvedValue([
    { title: 'Mock Result', url: 'https://example.com', domain: 'example.com', snippet: 'Mock snippet', content: 'Mock verified content.' },
  ]),
  formatSearchResults: vi.fn().mockReturnValue('1. Mock Result\n   URL: https://example.com\n   Domain: example.com\n   Search snippet: Mock snippet'),
}));

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));

import { routeChatStream } from '../../modules/router/router.ts';
import { searchWeb, formatSearchResults } from '../../modules/tools/webSearch.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';

function makeAgent(id: string, overrides?: Partial<AgentRecord>): AgentRecord {
  return {
    id,
    name: 'Test Presentation Agent',
    description: 'Test agent',
    category: 'general',
    icon: 'cloud',
    color: 'blue',
    status: 'Ready',
    pinned: false,
    role: 'orchestrator',
    isSystem: false,
    proactive: true,
    instructions: 'Follow instructions.',
    avatarColor: '#38bdf8',
    capabilities: ['presentation', 'research', 'filesystem'],
    tools: ['presentation', 'research', 'filesystem'],
    permissions: {
      computerUse: true,
      readFiles: true,
      writeFiles: true,
      runShell: true,
      openApps: true,
      controlDesktop: true,
      readMemory: true,
      writeMemory: true,
      delegate: true,
    } as unknown as AgentRecord['permissions'],
    aiConfig: {
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.4, maxTokens: 8192 },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeMockRes() {
  const chunks: string[] = [];
  const res = {
    writableEnded: false,
    writeHead: vi.fn(),
    flushHeaders: vi.fn(),
    write: (chunk: string) => { chunks.push(chunk); return true; },
    end: () => { (res as { writableEnded: boolean }).writableEnded = true; },
  } as unknown as ServerResponse;
  return { res, chunks, wire: () => chunks.join('') };
}

function emitTextStream(
  emit: (ev: RouterEvent) => void,
  provider: 'gemini' | 'openrouter',
  modelId: string,
  text: string,
  mode: RouteRequest['mode'] = 'auto_fallback',
) {
  emit({ type: 'meta', provider, modelId, mode });
  emit({ type: 'delta', text });
  emit({ type: 'done', provider, modelId, finishReason: 'stop' });
}

describe('Autonomous workflow continuation after prose-only response', () => {
  const db = getDatabase();
  const agentRepo = new SqliteAgentRepository(db);
  let testAgentId = '';
  let testAgent: AgentRecord;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(searchWeb).mockResolvedValue([
      { title: 'Mock Result', url: 'https://example.com', domain: 'example.com', snippet: 'Mock snippet', content: 'Mock verified content.' },
    ]);
    vi.mocked(formatSearchResults).mockReturnValue('1. Mock Result\n   URL: https://example.com\n   Domain: example.com\n   Search snippet: Mock snippet');
    killSwitch.release();
    testAgentId = `wf-cont-agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    testAgent = agentRepo.create({
      id: testAgentId,
      name: 'Continuation Test Bot',
      instructions: 'You are a presentation assistant.',
      role: 'orchestrator',
      avatarColor: '#38bdf8',
      proactive: true,
      capabilities: ['presentation', 'research', 'filesystem'],
      tools: ['presentation', 'research', 'filesystem'],
      aiConfig: {
        mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 8192 },
      },
    });
    vi.spyOn(computerUseService, 'getSettings').mockReturnValue({
      ...computerUseService.getSettings(),
      mode: 'full_autonomous',
      agentAuthScope: 'all_agents',
      approvedDirs: [path.resolve('tmp')],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    killSwitch.release();
    computerUseService.resume();
    try { agentRepo.delete(testAgentId); } catch { /* ignore */ }
  });

  it('A: conversational prose-only response without tool requirement completes normally in 1 call', async () => {
    const plan = planToolRouting({ text: 'Wyjaśnij czym jest rekurencja w TypeScript.', agent: testAgent });
    const req = taskRequiresToolExecution({ agent: testAgent, routingPlan: plan });
    expect(req.required).toBe(false);

    vi.mocked(routeChatStream).mockImplementation(async (_r, emit) => {
      emitTextStream(emit, 'gemini', 'gemini-2.5-flash', 'Rekurencja to technika, w której funkcja wywołuje samą siebie.');
    });

    const { res, wire } = makeMockRes();
    await handleChat(new EventEmitter() as IncomingMessage, res, {
      botId: testAgentId,
      botName: testAgent.name,
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      messages: [{ role: 'user', content: 'Wyjaśnij czym jest rekurencja w TypeScript.' }],
    });

    expect(routeChatStream).toHaveBeenCalledTimes(1);
    expect(wire()).toContain('Rekurencja to technika');
    expect(wire()).not.toContain('NO_RESULT');
    expect(wire()).not.toContain('WORKFLOW_CONTINUATION');
  });

  it('B & D: prose-only response on tool task triggers controlled continuation and executes valid mocked tool call', async () => {
    const knownTools = new Set(['presentation_create', 'presentation_inspect', 'presentation_render_previews', 'shell_exec']);
    vi.spyOn(computerUseService, 'listTools').mockReturnValue(
      [...knownTools].map((name) => ({
        name,
        source: 'local_fs' as const,
        description: name,
        inputSchema: { type: 'object', properties: {} },
        requiredPermission: 'computer.files.write' as const,
        mutating: true,
        sensitive: false,
      })),
    );
    const outPath = path.resolve('tmp/cont-test-b.pptx');
    const execSpy = vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName, taskId }) => {
      if (toolName === 'presentation_create') {
        return {
          ok: true,
          status: 'verified',
          toolName,
          source: 'local_fs',
          durationMs: 1,
          verified: true,
          text: `Created ${outPath}`,
          raw: {
            outputPath: outPath,
            execution: {
              taskId,
              outputPath: outPath,
              executionId: 'exec-1',
              sha256: createHash('sha256').update('pptx').digest('hex'),
              createResult: { ok: true },
            },
          },
        };
      }
      if (toolName === 'presentation_inspect') {
        return { ok: true, status: 'verified', toolName, source: 'local_fs', durationMs: 1, verified: true, text: 'valid: true, slides: 3', raw: { valid: true, slideCount: 3 } };
      }
      return { ok: true, status: 'executed', toolName, source: 'local_fs', durationMs: 1, verified: true, text: 'ok' };
    });

    const createCall = `<computer_tool name="presentation_create" args='${JSON.stringify({
      outputPath: outPath,
      spec: { title: 'Test', plan: { topic: 'Test', coreThesis: 'Thesis' }, slides: [{ layout: 'hero', title: 'S1', content: 'C1' }] },
      applyEffects: true,
    })}' />`;
    const inspectCall = `<computer_tool name="presentation_inspect" args='${JSON.stringify({ filePath: outPath })}' />`;

    let callIdx = 0;
    vi.mocked(routeChatStream).mockImplementation(async (req, emit) => {
      callIdx++;
      if (callIdx === 1) {
        emitTextStream(emit, 'gemini', 'gemini-2.5-flash', 'Let me start by researching "ChatGPT Dots"...');
      } else if (callIdx === 2) {
        const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
        expect(lastUser).toContain('WORKFLOW_CONTINUATION');
        emitTextStream(emit, 'gemini', 'gemini-2.5-flash', createCall);
      } else if (callIdx === 3) {
        emitTextStream(emit, 'gemini', 'gemini-2.5-flash', inspectCall);
      } else {
        emitTextStream(emit, 'gemini', 'gemini-2.5-flash', 'Prezentacja została utworzona i zweryfikowana.');
      }
    });

    const { res, wire } = makeMockRes();
    await handleChat(new EventEmitter() as IncomingMessage, res, {
      botId: testAgentId,
      botName: testAgent.name,
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      messages: [{ role: 'user', content: 'Stwórz prezentację o AI' }],
    });

    expect(execSpy).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'presentation_create' }));
    expect(execSpy).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'presentation_inspect' }));
    expect(wire()).toContain('Workflow Continuation (1/2)');
    expect(wire()).toContain('Prezentacja została utworzona i zweryfikowana.');
  });

  it('C: consecutive prose-only responses stop after MAX_PROSE_CONTINUATIONS with NO_RESULT', async () => {
    const knownTools = new Set(['presentation_create']);
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit) => {
      emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', 'Still just thinking about it...');
    });

    const result = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: testAgentId,
        botName: testAgent.name,
        mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Utwórz prezentację' }],
      initialRawText: 'Let me start by planning...',
      requiredTools: ['presentation'],
      knownTools,
      activeProvider: 'openrouter',
      activeModelId: 'openai/gpt-4o-mini',
    });

    expect(result.status).toBe('no_result');
    expect(result.attempts).toBe(MAX_PROSE_CONTINUATIONS);
    expect(routeChatStream).toHaveBeenCalledTimes(MAX_PROSE_CONTINUATIONS);
    if (result.status === 'no_result') expect(result.reason).toContain('NO_RESULT');
  });

  it('E: fallback Gemini 503 -> OpenRouter preserves active provider/model across continuation', async () => {
    const knownTools = new Set(['presentation_create']);
    const seenPrimaries: Array<{ provider?: string; modelId?: string }> = [];

    const validCall = `<computer_tool name="presentation_create" args='${JSON.stringify({
      outputPath: 'C:/work/dots.pptx',
      spec: { title: 'ChatGPT Dots', plan: { topic: 'ChatGPT Dots', coreThesis: 'T' }, slides: [{ layout: 'hero', title: 'S1', content: 'C1' }] },
      applyEffects: true,
    })}' />`;

    vi.mocked(routeChatStream).mockImplementation(async (req, emit) => {
      seenPrimaries.push({ provider: req.primary?.provider, modelId: req.primary?.modelId });
      // Continuation turn runs directly with OpenRouter promoted as primary
      emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', validCall);
    });

    const routeConfig: Omit<RouteRequest, 'messages'> = {
      botId: testAgentId,
      botName: testAgent.name,
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.4, maxTokens: 4096 },
    };

    const promoted = withActiveModel(routeConfig, 'openrouter', 'openai/gpt-4o-mini');
    expect(promoted.primary).toEqual({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' });
    expect(promoted.fallbacks.some((f) => f.provider === 'gemini')).toBe(true);

    const cont = await continueProseOnlyWorkflow({
      routeConfig,
      messages: [{ role: 'user', content: 'Stwórz prezentację o ChatGPT Dots' }],
      initialRawText: 'Let me start by researching "ChatGPT Dots"...',
      requiredTools: ['presentation'],
      knownTools,
      activeProvider: 'openrouter',
      activeModelId: 'openai/gpt-4o-mini',
    });

    expect(cont.status).toBe('tool_calls');
    expect(cont.activeProvider).toBe('openrouter');
    expect(cont.activeModelId).toBe('openai/gpt-4o-mini');
    expect(seenPrimaries[0]).toEqual({ provider: 'openrouter', modelId: 'openai/gpt-4o-mini' });
  });

  it('F: empty presentation_inspect result does NOT mark workflow COMPLETED', async () => {
    const outPath = path.resolve('tmp/empty-inspect.pptx');
    const agent = makeAgent(testAgentId);
    vi.spyOn(computerUseService, 'listTools').mockReturnValue([
      { name: 'presentation_create', source: 'local_fs', description: 'create', inputSchema: { type: 'object' }, requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
      { name: 'presentation_inspect', source: 'local_fs', description: 'inspect', inputSchema: { type: 'object' }, requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
    ]);
    vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName, taskId }) => {
      if (toolName === 'presentation_create') {
        return {
          ok: true, status: 'verified', toolName, source: 'local_fs', durationMs: 1, verified: true, text: 'Created',
          raw: {
            outputPath: outPath,
            execution: {
              taskId, outputPath: outPath, executionId: 'e-1',
              sha256: createHash('sha256').update('x').digest('hex'),
              createResult: { ok: true },
            },
          },
        };
      }
      // Empty inspect result — must NOT be treated as verified!
      return { ok: true, status: 'executed', toolName, source: 'local_fs', durationMs: 1, verified: false, text: '', raw: undefined };
    });

    let turn = 0;
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit) => {
      turn++;
      if (turn === 1) {
        emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', `<computer_tool name="presentation_inspect" args='${JSON.stringify({ filePath: outPath })}' />`);
      } else {
        emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', 'Done.');
      }
    });

    const result = await runComputerUseLoop({
      agent,
      routeConfig: {
        botId: testAgentId, botName: agent.name, mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 4096 },
      },
      baseMessages: [{ role: 'user', content: 'Stwórz prezentację' }],
      initialAssistantText: `<computer_tool name="presentation_create" args='${JSON.stringify({ outputPath: outPath, spec: { title: 'T', slides: [] }, applyEffects: true })}' />`,
      usedProvider: 'openrouter',
      usedModelId: 'openai/gpt-4o-mini',
      emit: () => {},
      emitToolStep: () => {},
    });

    expect(result.outcome).toBe('FAILED');
    expect(result.failureReason).toContain('NO_RESULT');
  });

  it('G: invalid tool call returned after continuation yields invalid_tool_args for INVALID_TOOL_ARGUMENTS handling', async () => {
    const knownTools = new Set(['presentation_create']);
    vi.mocked(routeChatStream).mockImplementation(async (_req, emit) => {
      emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', '<computer_tool name="presentation_create" args="{invalid json" />');
    });

    const cont = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: testAgentId, botName: testAgent.name, mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Stwórz prezentację' }],
      initialRawText: 'Let me start...',
      requiredTools: ['presentation'],
      knownTools,
      activeProvider: 'openrouter',
      activeModelId: 'openai/gpt-4o-mini',
    });

    expect(cont.status).toBe('invalid_tool_args');
    if (cont.status === 'invalid_tool_args') {
      expect(cont.parsed.hasToolSyntax).toBe(true);
      expect(cont.parsed.errors.length).toBeGreaterThan(0);
    }
  });

  it('H: Emergency Stop immediately halts continuation without calling the model', async () => {
    killSwitch.activate('test emergency stop');
    const cont = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: testAgentId, botName: testAgent.name, mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Stwórz prezentację' }],
      initialRawText: 'Let me start...',
      requiredTools: ['presentation'],
      knownTools: new Set(['presentation_create']),
      activeProvider: 'openrouter',
      activeModelId: 'openai/gpt-4o-mini',
    });

    expect(cont.status).toBe('stopped');
    expect(cont.attempts).toBe(0);
    expect(routeChatStream).not.toHaveBeenCalled();
  });

  it('I: idempotency — continuation prompt instructs not to repeat completed tools when prior results exist', async () => {
    vi.mocked(routeChatStream).mockImplementation(async (req, emit) => {
      const prompt = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      expect(prompt).toContain('Nie powtarzaj już wykonanych kroków ani narzędzi');
      emitTextStream(emit, 'openrouter', 'openai/gpt-4o-mini', '<computer_tool name="presentation_inspect" args=\'{"filePath":"C:/work/a.pptx"}\' />');
    });

    const cont = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: testAgentId, botName: testAgent.name, mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.4, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Sprawdź prezentację' }],
      initialRawText: 'Sprawdzam prezentację...',
      requiredTools: ['presentation'],
      knownTools: new Set(['presentation_create', 'presentation_inspect']),
      hasPriorToolResults: true,
      activeProvider: 'openrouter',
      activeModelId: 'openai/gpt-4o-mini',
    });

    expect(cont.status).toBe('tool_calls');
  });

  it('J: research result stored in agent_messages is injected into chatRoute and preserved on continuation', async () => {
    const msgRepo = new SqliteAgentMessageRepository(db);
    const peerId = `wf-peer-${Date.now()}`;
    agentRepo.create({
      id: peerId, name: 'Researcher Bot', instructions: 'Research.',
      role: 'specialist', avatarColor: '#22c55e', proactive: false,
      capabilities: ['research'], tools: ['research'],
      aiConfig: testAgent.aiConfig,
    });
    try {
      msgRepo.sendMessage({
        fromAgentId: peerId,
        toAgentId: testAgentId,
        messageType: 'result',
        content: 'VERIFIED_RESEARCH_MARKER: ChatGPT Dots facts verified from official docs.',
      });

      const seenPrompts: string[] = [];
      vi.mocked(routeChatStream).mockImplementation(async (req, emit) => {
        seenPrompts.push(req.messages.map((m) => m.content).join('\n'));
        if (seenPrompts.length === 1) {
          emitTextStream(emit, 'gemini', 'gemini-2.5-flash', 'Let me start preparing the presentation...');
        } else if (seenPrompts.length === 2) {
          emitTextStream(emit, 'gemini', 'gemini-2.5-flash', '<computer_tool name="presentation_create" args=\'{"outputPath":"C:/work/dots.pptx","spec":{"title":"Dots","slides":[]},"applyEffects":true}\' />');
        } else {
          emitTextStream(emit, 'gemini', 'gemini-2.5-flash', 'Done.');
        }
      });

      vi.spyOn(computerUseService, 'listTools').mockReturnValue([
        { name: 'presentation_create', source: 'local_fs', description: 'create', inputSchema: { type: 'object' }, requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
      ]);
      vi.spyOn(computerUseService, 'executeTool').mockImplementation(async ({ toolName, taskId }) => ({
        ok: true, status: 'verified', toolName, source: 'local_fs', durationMs: 1, verified: true, text: 'Created',
        raw: { outputPath: path.resolve('C:/work/dots.pptx'), execution: { taskId, outputPath: path.resolve('C:/work/dots.pptx'), executionId: 'e', sha256: 'abc', createResult: { ok: true } } },
      }));

      const { res } = makeMockRes();
      await handleChat(new EventEmitter() as IncomingMessage, res, {
        botId: testAgentId,
        botName: testAgent.name,
        mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        messages: [{ role: 'user', content: 'Stwórz prezentację o ChatGPT Dots' }],
      });

      expect(seenPrompts.length).toBeGreaterThanOrEqual(2);
      expect(seenPrompts[0]).toContain('VERIFIED_RESEARCH_MARKER');
      expect(seenPrompts[1]).toContain('VERIFIED_RESEARCH_MARKER');
    } finally {
      try { agentRepo.delete(peerId); } catch { /* ignore */ }
    }
  }, 15000);
});
