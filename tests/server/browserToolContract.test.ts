import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = vi.hoisted(() => ({ routeChatStream: vi.fn() }));
const browserMock = vi.hoisted(() => ({ executeBrowserTool: vi.fn() }));

vi.mock('../../modules/router/router.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../modules/router/router.ts')>();
  return { ...actual, routeChatStream: routerMock.routeChatStream };
});

vi.mock('../../modules/browser/browserService.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../modules/browser/browserService.ts')>();
  return { ...actual, executeBrowserTool: browserMock.executeBrowserTool };
});

import { BROWSER_TOOLS, BROWSER_WEB_SEARCH_TOOL } from '../../modules/browser/browserTools.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildComputerUsePromptBlock } from '../../modules/computer-use/computerUsePrompt.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { safeParseToolArgs } from '../../modules/computer-use/toolArgsParser.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { getRegisteredTool } from '../../modules/tools/toolRegistry.ts';
import { classifyFailureOutcome } from '../../modules/orchestrator/orchestrationEngine.ts';
import { attemptSingleToolArgRepair } from '../../modules/tasks/taskToolRepair.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

const knownTools = new Set(['browser_web_search', 'browser_open_url']);
const searchSchema = BROWSER_WEB_SEARCH_TOOL.inputSchema;

function makeAgent(): AgentRecord {
  return {
    id: 'test-agent',
    name: 'Test Agent',
    role: 'specialist',
    isSystem: false,
    proactive: false,
    description: 'test',
    systemInstruction: 'test',
    avatar: { kind: 'clay', shape: 'circle', color: '#00bcd4' },
    capabilities: ['computer_use'],
    tools: ['research', 'browser'],
    permissions: { 'computer.observe': true },
    aiConfig: {
      mode: 'manual',
      primary: { provider: 'openrouter', modelId: 'openrouter/free' },
      fallbacks: [],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 4096 },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as AgentRecord;
}

describe('browser_web_search contract & regression (task-1798188713395-zg95k)', () => {
  beforeEach(() => {
    killSwitch.release();
    routerMock.routeChatStream.mockReset();
    browserMock.executeBrowserTool.mockReset();
  });

  // 1. Valid JSON object
  it('1. accepts a valid JSON object matching the schema', () => {
    const raw = '<computer_tool name="browser_web_search">{"query":"ChatGPT Dots","maxResults":5}</computer_tool>';
    const parsed = parseComputerToolCallsDetailed(raw, knownTools);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls).toEqual([{ name: 'browser_web_search', originalName: 'browser_web_search', args: { query: 'ChatGPT Dots', maxResults: 5 } }]);
    expect(validateToolArgs(searchSchema, parsed.calls[0].args).valid).toBe(true);
  });

  // 2. Arguments as valid JSON string in legacy args attribute
  it('2. accepts arguments passed as a valid JSON string inside args attribute', () => {
    const raw = `<computer_tool name="browser_web_search" args='{"query":"ChatGPT Dots"}' />`;
    const parsed = parseComputerToolCallsDetailed(raw, knownTools);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls[0].args).toEqual({ query: 'ChatGPT Dots' });
    expect(validateToolArgs(searchSchema, parsed.calls[0].args).valid).toBe(true);
  });

  // 3. Double-serialized JSON
  it('3. rejects double-serialized JSON with double_serialized diagnostic stage', () => {
    const doubleJson = JSON.stringify(JSON.stringify({ query: 'ChatGPT Dots' }));
    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="browser_web_search">${doubleJson}</computer_tool>`, knownTools);
    expect(parsed.calls).toEqual([]);
    expect(parsed.errorStage).toBe('double_serialized');
    expect(parsed.errors[0]).toContain('Double-serialized JSON');
  });

  // 4. Incomplete JSON from stream
  it('4. rejects incomplete streamed JSON without dispatching', () => {
    const raw = '<computer_tool name="browser_web_search">{"query":"ChatGPT Dots"';
    const parsed = parseComputerToolCallsDetailed(raw, knownTools);
    expect(parsed.calls).toEqual([]);
    expect(parsed.errors[0]).toMatch(/missing its closing tag|incomplete/i);
    const direct = safeParseToolArgs('{"query":"ChatGPT Dots"', { strictObject: true, toolName: 'browser_web_search' });
    expect(direct.args).toBeNull();
    expect(direct.errorDetail).toContain('incomplete');
  });

  // 5. JSON with extra text before or after object
  it('5. rejects JSON with stray text before or after the object', () => {
    const before = parseComputerToolCallsDetailed('<computer_tool name="browser_web_search">szukam: {"query":"ChatGPT Dots"}</computer_tool>', knownTools);
    const after = parseComputerToolCallsDetailed('<computer_tool name="browser_web_search">{"query":"ChatGPT Dots"} gotowe</computer_tool>', knownTools);
    expect(before.calls).toEqual([]);
    expect(before.errors[0]).toContain('requires exactly one JSON object');
    expect(after.calls).toEqual([]);
    expect(after.errors[0]).toContain('Unexpected non-whitespace character after JSON');
    expect(after.errorPosition).toBeGreaterThan(0);
  });

  // 6. Invalid quotes
  it('6. rejects invalid single or typographic quotes', () => {
    const single = parseComputerToolCallsDetailed(`<computer_tool name="browser_web_search">{'query':'ChatGPT Dots'}</computer_tool>`, knownTools);
    const typo = parseComputerToolCallsDetailed('<computer_tool name="browser_web_search">{"query":„ChatGPT Dots”}</computer_tool>', knownTools);
    expect(single.calls).toEqual([]);
    expect(single.errors.length).toBeGreaterThan(0);
    expect(typo.calls).toEqual([]);
    expect(typo.errors.length).toBeGreaterThan(0);
  });

  // 7. Missing required fields & 8. Unknown fields & 9. Empty arguments -> blocked BEFORE dispatcher
  it('7-9. rejects missing required fields, unknown fields, and empty arguments before reaching dispatcher', async () => {
    const agent = makeAgent();
    for (const badArgs of [{}, { query: '   ' }, { query: 'ChatGPT Dots', maxResults: 99 }, { query: 'ChatGPT Dots', unknownField: true }]) {
      const check = validateToolArgs(searchSchema, badArgs);
      expect(check.valid).toBe(false);
      const res = await computerUseService.executeTool({ agent, toolName: 'browser_web_search', args: badArgs, taskId: 'contract-test' });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('Schema validation failed');
    }
    expect(browserMock.executeBrowserTool).not.toHaveBeenCalled();

    const emptyTag = parseComputerToolCallsDetailed('<computer_tool name="browser_web_search"></computer_tool>', knownTools);
    expect(emptyTag.calls).toEqual([{ name: 'browser_web_search', originalName: 'browser_web_search', args: {} }]);
    expect(validateToolArgs(searchSchema, emptyTag.calls[0].args).valid).toBe(false);
  });

  // 10. Multiple JSON objects in response
  it('10. rejects multiple top-level JSON objects in one tool call', () => {
    const raw = '<computer_tool name="browser_web_search">{"query":"a"} {"query":"b"}</computer_tool>';
    const parsed = parseComputerToolCallsDetailed(raw, knownTools);
    expect(parsed.calls).toEqual([]);
    expect(parsed.errors[0]).toContain('Multiple top-level JSON values');
  });

  // 11. Single source of truth across registry, prompt, and validator
  it('11. keeps browser_web_search schema identical across registry, prompt, and dispatcher', () => {
    const research = getRegisteredTool('research')!;
    expect(research.inputSchema).toBe(searchSchema);
    expect(research.requiredParams).toBe(searchSchema.required);
    expect(searchSchema).toMatchObject({ type: 'object', additionalProperties: false, required: ['query'] });
    const prompt = buildComputerUsePromptBlock(makeAgent()) ?? '';
    expect(prompt).toContain(JSON.stringify(searchSchema));
  });

  // 12. Repeated INVALID_TOOL_ARGUMENTS stops after at most 1 repair attempt
  it('12. limits INVALID_TOOL_ARGUMENTS repair to 1 attempt and classifies it separately from retryable errors', async () => {
    const initial = '<computer_tool name="browser_web_search">{"query":„Dots”}</computer_tool>';
    const parsed = parseComputerToolCallsDetailed(initial, knownTools);
    expect(parsed.errors.length).toBeGreaterThan(0);

    routerMock.routeChatStream.mockImplementation(async (_req, emit) => {
      emit({ type: 'meta', provider: 'openrouter', modelId: 'openrouter/free' });
      emit({ type: 'delta', text: initial });
      emit({ type: 'done', finishReason: 'stop' });
    });

    const budget = { used: 0, max: 2 };
    const result = await attemptSingleToolArgRepair({
      routeConfig: {
        botId: 'test-agent', botName: 'Test Agent', mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'openrouter/free' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 4096 }, recoveryBudget: budget,
      },
      messages: [{ role: 'user', content: 'Szukaj ChatGPT Dots' }],
      rawOutput: initial, parsed, availableTools: BROWSER_TOOLS, knownTools,
      providerId: 'openrouter', modelId: 'openrouter/free',
      signal: new AbortController().signal,
    });

    expect(routerMock.routeChatStream).toHaveBeenCalledTimes(1);
    expect(budget.used).toBe(1);
    expect(result.repaired).toBe(false);
    expect(result.parsed.calls).toEqual([]);
    expect(classifyFailureOutcome(`INVALID_TOOL_ARGUMENTS: ${result.parsed.errors[0]}`)).toBe('INVALID_TOOL_ARGUMENTS');
  });

  // 13. OpenRouter timeout classified separately from INVALID_TOOL_ARGUMENTS
  it('13. classifies OpenRouter timeout separately from INVALID_TOOL_ARGUMENTS', () => {
    expect(classifyFailureOutcome('OpenRouter stream timed out (120s) for "openrouter/free".')).toBe('TIMEOUT');
    expect(classifyFailureOutcome('INVALID_TOOL_ARGUMENTS: Arguments for "browser_web_search" are not a valid JSON object.')).toBe('INVALID_TOOL_ARGUMENTS');
  });

  // 14. Valid call after controlled schema-guided repair reaches dispatcher
  it('14. dispatches browser_web_search only after controlled repair produces valid JSON matching schema', async () => {
    const broken = '<computer_tool name="browser_web_search">{"query":"ChatGPT Dots"} extra</computer_tool>';
    const parsedBroken = parseComputerToolCallsDetailed(broken, knownTools);
    expect(parsedBroken.calls).toEqual([]);

    const repairedRaw = '<computer_tool name="browser_web_search">{"query":"ChatGPT Dots","maxResults":5}</computer_tool>';
    routerMock.routeChatStream.mockImplementation(async (req, emit) => {
      const repairMsg = req.messages[req.messages.length - 1]?.content ?? '';
      expect(repairMsg).toContain(JSON.stringify(searchSchema));
      emit({ type: 'meta', provider: 'openrouter', modelId: 'openrouter/free' });
      emit({ type: 'delta', text: repairedRaw });
      emit({ type: 'done', finishReason: 'stop' });
    });

    const repair = await attemptSingleToolArgRepair({
      routeConfig: {
        botId: 'test-agent', botName: 'Test Agent', mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'openrouter/free' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 4096 }, recoveryBudget: { used: 0, max: 2 },
      },
      messages: [{ role: 'user', content: 'Szukaj ChatGPT Dots' }],
      rawOutput: broken, parsed: parsedBroken, availableTools: BROWSER_TOOLS, knownTools,
      providerId: 'openrouter', modelId: 'openrouter/free',
      signal: new AbortController().signal,
    });

    expect(repair.repaired).toBe(true);
    expect(repair.parsed.errors).toEqual([]);
    expect(repair.parsed.calls).toHaveLength(1);

    browserMock.executeBrowserTool.mockResolvedValue({
      ok: true, status: 'verified', toolName: 'browser_web_search', source: 'local_fs',
      text: '1. ChatGPT Dots', verified: true, durationMs: 5,
    });

    const dispatched = await computerUseService.executeTool({
      agent: makeAgent(), toolName: repair.parsed.calls[0].name, args: repair.parsed.calls[0].args, taskId: 'contract-test-repaired',
    });
    expect(dispatched.ok).toBe(true);
    expect(browserMock.executeBrowserTool).toHaveBeenCalledWith('browser_web_search', { query: 'ChatGPT Dots', maxResults: 5 });
  });
});
