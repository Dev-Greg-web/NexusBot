import { describe, expect, it } from 'vitest';
import {
  isTruncatedFinishReason,
  mergeContinuationText,
  normalizeAntigravityExit,
  normalizeGeminiFinishReason,
  normalizeOpenRouterFinishReason,
  resolveCompletionState,
} from '../../shared/providers/completion.ts';
import { readSseLines } from '../../shared/providers/sse.ts';

function makeStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

describe('completion semantics', () => {
  it('maps normal Gemini and OpenRouter completion to completed', () => {
    const g = normalizeGeminiFinishReason('STOP');
    const o = normalizeOpenRouterFinishReason('stop');
    expect(g).toBe('stop');
    expect(o).toBe('stop');
    expect(resolveCompletionState(g)).toBe('completed');
    expect(resolveCompletionState(o)).toBe('completed');
    expect(isTruncatedFinishReason(g)).toBe(false);
  });

  it('maps explicit output limit to length_limited and truncated=true', () => {
    const g = normalizeGeminiFinishReason('MAX_TOKENS');
    const o = normalizeOpenRouterFinishReason('length');
    expect(resolveCompletionState(g)).toBe('length_limited');
    expect(resolveCompletionState(o)).toBe('length_limited');
    expect(isTruncatedFinishReason(g)).toBe(true);
    expect(isTruncatedFinishReason(o)).toBe(true);
  });

  it('treats missing/unknown finish reason as interrupted and truncated=true', () => {
    const g = normalizeGeminiFinishReason(undefined);
    const o = normalizeOpenRouterFinishReason(null);
    expect(g).toBe('unknown');
    expect(o).toBe('unknown');
    expect(resolveCompletionState(g)).toBe('interrupted');
    expect(resolveCompletionState(o)).toBe('interrupted');
    expect(isTruncatedFinishReason(g)).toBe(true);
    expect(isTruncatedFinishReason(o)).toBe(true);
  });

  it('maps Antigravity CLI exit codes accurately', () => {
    expect(resolveCompletionState(normalizeAntigravityExit(0, false))).toBe('completed');
    expect(resolveCompletionState(normalizeAntigravityExit(null, true))).toBe('aborted');
    expect(resolveCompletionState(normalizeAntigravityExit(null, false))).toBe('interrupted');
    expect(resolveCompletionState(normalizeAntigravityExit(1, false))).toBe('failed');
  });
});

describe('readSseLines buffering', () => {
  it('flushes final SSE frame without trailing newline', async () => {
    const events: string[] = [];
    await readSseLines(makeStream(['data: {"a":1}\n', 'data: {"a":2}']), (d) => events.push(d));
    expect(events).toEqual(['{"a":1}', '{"a":2}']);
  });

  it('reassembles SSE frame split across chunks', async () => {
    const events: string[] = [];
    await readSseLines(makeStream(['data: {"te', 'xt":"hello"}\n\n']), (d) => events.push(d));
    expect(events).toEqual(['{"text":"hello"}']);
  });

  it('delivers [DONE] marker cleanly', async () => {
    const events: string[] = [];
    await readSseLines(makeStream(['data: {"ok":true}\n', 'data: [DONE]']), (d) => events.push(d));
    expect(events).toEqual(['{"ok":true}', '[DONE]']);
  });

  it('handles upstream stream error without swallowing it', async () => {
    let pulled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!pulled) {
          pulled = true;
          controller.enqueue(new TextEncoder().encode('data: {"a":1}\n'));
          return;
        }
        controller.error(new Error('socket reset'));
      },
    });
    const events: string[] = [];
    await expect(readSseLines(stream, (d) => events.push(d))).rejects.toThrow('socket reset');
    expect(events).toEqual(['{"a":1}']);
  });
});

describe('mergeContinuationText deduplication', () => {
  it('strips overlapping prefix on continuation to prevent duplicate output', () => {
    const res = mergeContinuationText('for row in board:', 'in board:\n    print(row)');
    expect(res.overlapLen).toBeGreaterThanOrEqual(8);
    expect(res.merged).toBe('for row in board:\n    print(row)');
    expect(res.added).toBe('\n    print(row)');
  });

  it('appends cleanly when there is no overlap', () => {
    const res = mergeContinuationText('def foo():\n', '    return 42\n');
    expect(res.overlapLen).toBe(0);
    expect(res.merged).toBe('def foo():\n    return 42\n');
  });
});
