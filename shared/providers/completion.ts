export type NormalizedFinishReason =
  | 'stop'
  | 'length'
  | 'tool_calls'
  | 'content_filter'
  | 'error'
  | 'cancelled'
  | 'interrupted'
  | 'unknown';

export type StreamCompletionState =
  | 'completed'
  | 'length_limited'
  | 'interrupted'
  | 'failed'
  | 'aborted';

export type ProviderFailureKind =
  | 'malformed_function_call_empty'
  | 'malformed_function_call_partial'
  | 'invalid_function_call'
  | 'incomplete_computer_tool'
  | 'transport_error'
  | 'timeout'
  | 'http_429'
  | 'http_503'
  | 'provider_error'
  | 'cancelled'
  | 'emergency_stop';

export interface UsageMetadata {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface StreamResult {
  finishReason: NormalizedFinishReason;
  completionState?: StreamCompletionState;
  rawFinishReason?: string;
  usage?: UsageMetadata;
  truncated: boolean;
  resolvedModelId?: string;
  nativeToolCallDetected?: boolean;
  nativeToolCallNames?: string[];
  nativeToolDiagnostics?: Array<{ name: string; argumentNames: string[]; argumentTypes: string[] }>;
  candidateIndex?: number;
  partCount?: number;
}

export function normalizeGeminiFinishReason(raw?: string | null): NormalizedFinishReason {
  if (!raw) return 'unknown';
  const v = raw.trim().toUpperCase();
  if (v === 'STOP') return 'stop';
  if (v === 'MAX_TOKENS') return 'length';
  if (
    v === 'SAFETY' ||
    v === 'RECITATION' ||
    v === 'BLOCKLIST' ||
    v === 'PROHIBITED_CONTENT' ||
    v === 'SPII' ||
    v === 'IMAGE_SAFETY'
  ) {
    return 'content_filter';
  }
  if (v === 'MALFORMED_FUNCTION_CALL') return 'error';
  return 'unknown';
}

export function normalizeOpenRouterFinishReason(raw?: string | null): NormalizedFinishReason {
  if (!raw) return 'unknown';
  const v = raw.trim().toLowerCase();
  if (v === 'stop' || v === 'end_turn') return 'stop';
  if (v === 'length' || v === 'max_tokens') return 'length';
  if (v === 'tool_calls' || v === 'function_call') return 'tool_calls';
  if (v === 'content_filter' || v === 'safety') return 'content_filter';
  if (v === 'error' || v === 'malformed_function_call') return 'error';
  return 'unknown';
}

export function normalizeAntigravityExit(
  exitCode: number | null,
  aborted: boolean,
): NormalizedFinishReason {
  if (aborted) return 'cancelled';
  if (exitCode === 0) return 'stop';
  if (exitCode === null) return 'interrupted';
  return 'error';
}

export function isTruncatedFinishReason(reason: NormalizedFinishReason): boolean {
  return reason === 'length' || reason === 'interrupted' || reason === 'unknown';
}

export function resolveCompletionState(reason: NormalizedFinishReason): StreamCompletionState {
  if (reason === 'stop' || reason === 'tool_calls' || reason === 'content_filter') return 'completed';
  if (reason === 'length') return 'length_limited';
  if (reason === 'cancelled') return 'aborted';
  if (reason === 'error') return 'failed';
  return 'interrupted';
}

/**
 * Merges a continuation chunk onto existing text while stripping any exact
 * suffix/prefix overlap (8..400 chars) so continuations never duplicate text.
 */
export function mergeContinuationText(existing: string, incoming: string): {
  merged: string;
  added: string;
  overlapLen: number;
} {
  if (!existing) return { merged: incoming, added: incoming, overlapLen: 0 };
  if (!incoming) return { merged: existing, added: '', overlapLen: 0 };

  const maxOverlap = Math.min(400, existing.length, incoming.length);
  for (let len = maxOverlap; len >= 8; len--) {
    if (existing.endsWith(incoming.slice(0, len))) {
      const added = incoming.slice(len);
      return { merged: existing + added, added, overlapLen: len };
    }
  }
  return { merged: existing + incoming, added: incoming, overlapLen: 0 };
}
