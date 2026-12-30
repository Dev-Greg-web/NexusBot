import { describe, expect, it } from 'vitest';
import {
  isTruncatedFinishReason,
  mergeContinuationText,
  normalizeAntigravityExit,
  normalizeGeminiFinishReason,
  normalizeOpenRouterFinishReason,
} from '../../shared/providers/completion.ts';

describe('Completion normalization & safe continuation', () => {
  it('normalizes Gemini finish reasons accurately', () => {
    expect(normalizeGeminiFinishReason('STOP')).toBe('stop');
    expect(normalizeGeminiFinishReason('MAX_TOKENS')).toBe('length');
    expect(normalizeGeminiFinishReason('SAFETY')).toBe('content_filter');
    expect(normalizeGeminiFinishReason('RECITATION')).toBe('content_filter');
    expect(normalizeGeminiFinishReason('MALFORMED_FUNCTION_CALL')).toBe('error');
    expect(normalizeGeminiFinishReason('SOMETHING_NEW')).toBe('unknown');
    expect(normalizeGeminiFinishReason(undefined)).toBe('unknown');
  });

  it('normalizes OpenRouter finish reasons accurately', () => {
    expect(normalizeOpenRouterFinishReason('stop')).toBe('stop');
    expect(normalizeOpenRouterFinishReason('end_turn')).toBe('stop');
    expect(normalizeOpenRouterFinishReason('length')).toBe('length');
    expect(normalizeOpenRouterFinishReason('max_tokens')).toBe('length');
    expect(normalizeOpenRouterFinishReason('tool_calls')).toBe('tool_calls');
    expect(normalizeOpenRouterFinishReason('content_filter')).toBe('content_filter');
    expect(normalizeOpenRouterFinishReason('error')).toBe('error');
    expect(normalizeOpenRouterFinishReason(null)).toBe('unknown');
  });

  it('normalizes Antigravity CLI exit codes accurately', () => {
    expect(normalizeAntigravityExit(0, false)).toBe('stop');
    expect(normalizeAntigravityExit(null, false)).toBe('interrupted');
    expect(normalizeAntigravityExit(1, false)).toBe('error');
    expect(normalizeAntigravityExit(0, true)).toBe('cancelled');
  });

  it('marks length and interrupted as truncated, not normal stop', () => {
    expect(isTruncatedFinishReason('length')).toBe(true);
    expect(isTruncatedFinishReason('interrupted')).toBe(true);
    expect(isTruncatedFinishReason('stop')).toBe(false);
    expect(isTruncatedFinishReason('tool_calls')).toBe(false);
    expect(isTruncatedFinishReason('cancelled')).toBe(false);
  });

  it('merges continuation segments without duplicating overlapping text', () => {
    const first = 'def play_game():\n    board = [" "] * 9\n    return board';
    const second = 'board = [" "] * 9\n    return board\n\nplay_game()';
    const res = mergeContinuationText(first, second);
    expect(res.overlapLen).toBeGreaterThan(0);
    expect(res.added).toBe('\n\nplay_game()');
    expect(res.merged).toBe('def play_game():\n    board = [" "] * 9\n    return board\n\nplay_game()');
  });

  it('handles non-overlapping continuation and empty segments', () => {
    expect(mergeContinuationText('Hello ', 'world!')).toEqual({
      merged: 'Hello world!',
      added: 'world!',
      overlapLen: 0,
    });
    expect(mergeContinuationText('', 'start')).toEqual({
      merged: 'start',
      added: 'start',
      overlapLen: 0,
    });
    expect(mergeContinuationText('existing', '')).toEqual({
      merged: 'existing',
      added: '',
      overlapLen: 0,
    });
  });
});
