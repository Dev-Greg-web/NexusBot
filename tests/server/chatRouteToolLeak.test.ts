import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));

import { routeChatStream } from '../../modules/router/router.ts';
import { handleChat } from '../../apps/backend/routes/chatRoute.ts';

describe('chat SSE Computer Use redaction', () => {
  afterEach(() => vi.resetAllMocks());

  it('does not send a valid-but-unauthorized tool tag to SSE clients', async () => {
    const rawCall = '<computertool name="presentationcreate" args=\'{"outputPath":"C:/work/deck.pptx","spec":{"title":"T"},"applyEffects":true} \' />';
    vi.mocked(routeChatStream).mockImplementation(async (_request, emit) => {
      emit({ type: 'meta', provider: 'gemini', modelId: 'test-model', mode: 'manual' });
      emit({ type: 'delta', text: 'Preparing the file. ' });
      emit({ type: 'delta', text: rawCall.slice(0, 17) });
      emit({ type: 'delta', text: rawCall.slice(17) });
      emit({ type: 'done', provider: 'gemini', modelId: 'test-model', finishReason: 'stop' });
    });
    const chunks: string[] = [];
    const request = new EventEmitter() as IncomingMessage;
    const response = {
      writableEnded: false,
      writeHead: vi.fn(),
      flushHeaders: vi.fn(),
      write: (chunk: string) => { chunks.push(chunk); return true; },
      end: () => { (response as { writableEnded: boolean }).writableEnded = true; },
    } as unknown as ServerResponse;

    await handleChat(request, response, {
      botId: `missing-tool-agent-${Date.now()}`,
      botName: 'Missing agent',
      primary: { provider: 'gemini', modelId: 'test-model' },
      messages: [{ role: 'user', content: 'Create a presentation.' }],
    });

    const wire = chunks.join('');
    expect(wire).toContain('Preparing the file. ');
    expect(wire).toContain('Computer Use call rejected');
    expect(wire).not.toContain('<computertool');
    expect(wire).not.toContain('presentationcreate');
  });

  it('ends a malformed tag response without a second model call or raw tag output', async () => {
    vi.mocked(routeChatStream).mockImplementation(async (_request, emit) => {
      emit({ type: 'delta', text: '<computer_tool name="presentation_create" args="{bad}" />' });
    });
    const chunks: string[] = [];
    const request = new EventEmitter() as IncomingMessage;
    const response = {
      writableEnded: false, writeHead: vi.fn(), flushHeaders: vi.fn(),
      write: (chunk: string) => { chunks.push(chunk); return true; },
      end: () => { (response as { writableEnded: boolean }).writableEnded = true; },
    } as unknown as ServerResponse;
    await handleChat(request, response, {
      botId: `malformed-agent-${Date.now()}`, botName: 'Missing agent',
      primary: { provider: 'gemini', modelId: 'test-model' },
      messages: [{ role: 'user', content: 'Create a presentation.' }],
    });
    expect(routeChatStream).toHaveBeenCalledTimes(1);
    expect(chunks.join('')).toContain('Computer Use call rejected');
    expect(chunks.join('')).not.toContain('<computer_tool');
  });
});
