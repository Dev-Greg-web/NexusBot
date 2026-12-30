import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ stream: vi.fn(), execute: vi.fn(), stopped: false }));
vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: state.stream }));
vi.mock('../../apps/backend/routes/chatRouteContext.ts', () => ({
  loadChatContext: () => ({ agent: { id: 'test-agent', name: 'Test', role: 'specialist' }, persistAgent: false, msgRepo: { append: vi.fn() }, lastUser: { role: 'user', content: 'read file' }, lastUserText: 'read file', memoryBlock: null, privateMemBlock: null, peerInboxBlock: null, registryBlock: null, orchBlock: null }),
}));
vi.mock('../../apps/backend/routes/chatRoutePrompt.ts', () => ({
  createRouteConfig: () => ({ botId: 'test-agent', botName: 'Test', mode: 'manual', primary: { provider: 'gemini', modelId: 'test' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.2, maxTokens: 512 } }),
  prepareChatMessages: async () => ({ messages: [{ role: 'user', content: 'read file' }], systemMessages: [], routingPlan: {}, explicitComputerUse: true, presentationRequirements: undefined }),
}));
vi.mock('../../apps/backend/routes/chatRouteSkills.ts', () => ({ tryHandleSlashSkill: async () => ({ handled: false }) }));
vi.mock('../../modules/computer-use/computerUseLoop.ts', () => ({ runComputerUseLoop: state.execute }));

import { handleChat } from '../../apps/backend/routes/chatRoute.ts';

function makeResponse() {
  const chunks: string[] = [];
  const response = {
    writableEnded: false,
    writeHead: vi.fn(), flushHeaders: vi.fn(),
    write: (chunk: string) => { chunks.push(chunk); return true; },
    end: () => { (response as { writableEnded: boolean }).writableEnded = true; },
  } as unknown as ServerResponse;
  return { response, chunks };
}

describe('chat route invalid Computer Use attribute recovery', () => {
  afterEach(() => { state.stream.mockReset(); state.execute.mockReset(); });

  it('repairs an unsupported-attribute tag once and dispatches only the validated call', async () => {
    state.stream.mockImplementation(async (_request, emit) => {
      const call = state.stream.mock.calls.length === 1
        ? '<computer_tool name="fs_read_file" extra="bad">{"path":"C:/a.txt"}</computer_tool>'
        : '<computer_tool name="fs_read_file">{"path":"C:/a.txt"}</computer_tool>';
      emit({ type: 'meta', provider: 'gemini', modelId: 'test', mode: 'manual' });
      emit({ type: 'delta', text: call });
      emit({ type: 'done', provider: 'gemini', modelId: 'test', finishReason: 'stop' });
    });
    state.execute.mockResolvedValue({ outcome: 'COMPLETED', presentationReport: undefined });
    const { response } = makeResponse();
    await handleChat(new EventEmitter() as IncomingMessage, response, { botId: 'test-agent', botName: 'Test', primary: { provider: 'gemini', modelId: 'test' }, messages: [{ role: 'user', content: 'read file' }] });
    expect(state.stream).toHaveBeenCalledTimes(2);
    expect(state.execute).toHaveBeenCalledTimes(1);
    expect(state.execute.mock.calls[0][0].initialAssistantText).toContain('<computer_tool name="fs_read_file">');
  });

  it('stops after the shared two-repair limit and never dispatches invalid tags', async () => {
    state.stream.mockImplementation(async (_request, emit) => {
      emit({ type: 'delta', text: '<computer_tool name="fs_read_file" extra="bad">{"path":"C:/a.txt"}</computer_tool>' });
      emit({ type: 'done', provider: 'gemini', modelId: 'test', finishReason: 'stop' });
    });
    const { response, chunks } = makeResponse();
    await handleChat(new EventEmitter() as IncomingMessage, response, { botId: 'test-agent', botName: 'Test', primary: { provider: 'gemini', modelId: 'test' }, messages: [{ role: 'user', content: 'read file' }] });
    expect(state.stream).toHaveBeenCalledTimes(3);
    expect(state.execute).not.toHaveBeenCalled();
    expect(chunks.join('')).toContain('INVALID_TOOL_ARGUMENTS');
    expect(chunks.join('')).not.toContain('<computer_tool');
  });
});
