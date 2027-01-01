export interface AgyStreamEvent {
  textDelta?: string;
  error?: string;
  status?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

/**
 * Parses a single NDJSON line emitted by `agy --input-format stream-json --output-format stream-json`.
 */
export function parseAgyStreamJsonLine(line: string): AgyStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const event = parsed.event;
    if (event === 'step_update' && parsed.step_update && typeof parsed.step_update === 'object') {
      const su = parsed.step_update as Record<string, unknown>;
      if (su.step_type === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta.length > 0) {
        return { textDelta: su.text_delta };
      }
      return null;
    }
    if (event === 'result' && parsed.result && typeof parsed.result === 'object') {
      const res = parsed.result as Record<string, unknown>;
      const u = res.usage && typeof res.usage === 'object' ? (res.usage as Record<string, unknown>) : undefined;
      return {
        status: typeof res.status === 'string' ? res.status : undefined,
        error: typeof res.error === 'string' && res.error.trim() ? res.error.trim() : undefined,
        usage: u
          ? {
              promptTokens: typeof u.input_tokens === 'number' ? u.input_tokens : undefined,
              completionTokens: typeof u.output_tokens === 'number' ? u.output_tokens : undefined,
              totalTokens: typeof u.total_tokens === 'number' ? u.total_tokens : undefined,
            }
          : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Infers an HTTP-like status code from `agy` stderr/stdout so the router and
 * quota tracker trigger cooldown and fallback cleanly.
 */
export function classifyAgyErrorStatus(text: string): number | undefined {
  const s = String(text ?? '');
  if (!s) return undefined;
  if (/\b429\b|resource_exhausted|quota|rate.?limit|daily limit|too many requests|limit exceeded|try again later/i.test(s)) {
    return 429;
  }
  if (/\b402\b|payment required|billing|insufficient credits/i.test(s)) return 402;
  if (/\b413\b|payload too large|context length|too long/i.test(s)) return 413;
  if (/\b403\b|forbidden|not signed in|currently not signed in|unauthorized|sign in/i.test(s)) return 403;
  return undefined;
}
