import type { CatalogModel, TestConnectionResult } from '../contracts/types.ts';
import { fetchWithRetry, safeParseJsonResponse } from './apiRetry.ts';
import {
  isTruncatedFinishReason,
  normalizeOpenRouterFinishReason,
  resolveCompletionState,
  type StreamResult,
  type UsageMetadata,
} from './completion.ts';
import { classifyHttpError, ProviderCallError, readApiErrorMessage, readSseLines } from './sse.ts';
import type { ChatMessage, StreamParams, StreamTrace } from './streamers.ts';

const GROQ_BASE = 'https://api.groq.com/openai/v1';
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const CATALOG_AUTH_COOLDOWN_MS = 10 * 60 * 1000;
const NON_CHAT_MODEL_RE = /whisper|tts|playai|guard|prompt-guard|orpheus|embed/i;

export const PREFERRED_GROQ_MODELS: readonly string[] = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];

let cachedModels: { at: number; models: CatalogModel[] } | null = null;
let authCooldownUntil = 0;
let authCooldownLogged = false;

export function clearGroqModelsCache(): void {
  cachedModels = null;
  authCooldownUntil = 0;
  authCooldownLogged = false;
}

interface GroqModelRaw {
  id?: string;
  context_window?: number;
  active?: boolean;
}

export const GROQ_SAFE_PROMPT_TOKEN_LIMIT = 6500;

export function estimateGroqPromptTokens(messages: unknown): number {
  if (!Array.isArray(messages)) return 0;
  let totalChars = 0;
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const content = (msg as { content?: unknown }).content;
    if (typeof content === 'string') totalChars += content.length;
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (typeof part === 'string') totalChars += part.length;
        else if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          totalChars += (part as { text: string }).text.length;
        }
      }
    }
  }
  return Math.ceil(totalChars / 3.5);
}

function mapGroqError(status: number): string {
  if (status === 401 || status === 403) return 'Invalid or unauthorized Groq API key.';
  if (status === 413) return 'Groq request too large (413 TPM limit).';
  if (status === 429) return 'Groq rate limit reached (429).';
  if (status >= 500) return `Groq temporarily unavailable (${status}).`;
  return `Groq returned HTTP ${status}.`;
}

export async function testGroqConnection(apiKey: string): Promise<TestConnectionResult> {
  const start = Date.now();
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, message: 'Groq API key is not configured.', latencyMs: 0 };
  }
  try {
    const res = await fetchWithRetry(`${GROQ_BASE}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanKey}` },
    }, { idempotent: true, maxRetries: 1, timeoutMs: 10_000, defaultBackoffMs: 400, module: 'groq-catalog', provider: 'groq' });
    const latencyMs = Date.now() - start;
    if (!res.ok) return { ok: false, message: mapGroqError(res.status), latencyMs };
    const json = await safeParseJsonResponse<{ data?: GroqModelRaw[] }>(res, { module: 'groq-catalog', provider: 'groq' });
    const count = (json.data ?? []).filter((m) => m.id && m.active !== false && !NON_CHAT_MODEL_RE.test(m.id)).length;
    return { ok: true, message: `Connected to Groq API (${count} chat models).`, latencyMs, modelCount: count };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return { ok: false, message: isTimeout ? 'Connection timed out (10s).' : 'Network error reaching Groq.', latencyMs: Date.now() - start };
  }
}

export async function fetchGroqModels(
  apiKey: string,
  options?: { forceRefresh?: boolean },
): Promise<CatalogModel[]> {
  if (!options?.forceRefresh && cachedModels && Date.now() - cachedModels.at < CATALOG_CACHE_TTL_MS) {
    return cachedModels.models;
  }
  if (!options?.forceRefresh && Date.now() < authCooldownUntil) {
    throw new Error(mapGroqError(403));
  }
  const cleanKey = apiKey.trim();
  if (!cleanKey) return [];
  const res = await fetchWithRetry(`${GROQ_BASE}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${cleanKey}` },
  }, { idempotent: true, maxRetries: 1, timeoutMs: 12_000, defaultBackoffMs: 400, module: 'groq-catalog', provider: 'groq' });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      authCooldownUntil = Date.now() + CATALOG_AUTH_COOLDOWN_MS;
      if (!authCooldownLogged) {
        authCooldownLogged = true;
        console.warn(`[groq-catalog] Auth failed (HTTP ${res.status}); pausing catalog requests for 10 min.`);
      }
    }
    throw new Error(mapGroqError(res.status));
  }
  authCooldownUntil = 0;
  authCooldownLogged = false;
  const json = await safeParseJsonResponse<{ data?: GroqModelRaw[] }>(res, { module: 'groq-catalog', provider: 'groq' });
  const models: CatalogModel[] = (json.data ?? [])
    .filter((m): m is GroqModelRaw & { id: string } => Boolean(m.id) && m.active !== false && !NON_CHAT_MODEL_RE.test(m.id!))
    .map((m) => ({
      provider: 'groq' as const,
      id: m.id,
      displayName: m.id,
      pricingInput: 0,
      pricingOutput: 0,
      isFree: true,
      available: true,
      supportsStreaming: true,
      contextLength: m.context_window,
      capabilities: ['text', 'streaming'],
    }))
    .sort((a, b) => {
      const ia = PREFERRED_GROQ_MODELS.indexOf(a.id);
      const ib = PREFERRED_GROQ_MODELS.indexOf(b.id);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.id.localeCompare(b.id);
    });
  cachedModels = { at: Date.now(), models };
  return models;
}

export async function streamGroq(
  apiKey: string,
  modelId: string,
  messages: ChatMessage[],
  params: StreamParams,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onActivity?: () => void,
  streamTrace?: StreamTrace,
): Promise<StreamResult> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) throw new ProviderCallError('Groq API key is not configured.', false, 401);
  const estTokens = estimateGroqPromptTokens(messages);
  if (estTokens > GROQ_SAFE_PROMPT_TOKEN_LIMIT) {
    throw new ProviderCallError(
      `Groq skipped: estimated prompt (~${estTokens} tokens) exceeds safe TPM limit (${GROQ_SAFE_PROMPT_TOKEN_LIMIT}).`,
      true, 413, 'Prompt exceeds Groq TPM limit', 'http_429',
    );
  }
  console.log(`[groq] model=${modelId} maxOut=${params.maxTokens} estIn=${estTokens}`);
  const payload = {
    model: modelId,
    stream: true,
    temperature: params.temperature,
    max_tokens: params.maxTokens,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  };

  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cleanKey}` },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (signal.aborted) {
      const isTimeout = signal.reason instanceof Error && signal.reason.name === 'TimeoutError';
      throw new ProviderCallError(
        isTimeout ? `Groq stream timed out for "${modelId}".` : `Groq request cancelled for "${modelId}".`,
        isTimeout, isTimeout ? 504 : undefined, undefined, isTimeout ? 'timeout' : 'cancelled',
      );
    }
    throw new ProviderCallError(err instanceof Error ? `Groq network error: ${err.message}` : 'Groq network error.', true, undefined, undefined, 'transport_error');
  }

  if (streamTrace) streamTrace.httpStatus = res.status;
  if (!res.ok) {
    const errText = await readApiErrorMessage(res);
    throw classifyHttpError('Groq', res.status, errText);
  }
  if (!res.body) throw new ProviderCallError('Groq returned empty response body.', true, undefined, undefined, 'transport_error');

  let lastFinishReason: string | undefined;
  let usage: UsageMetadata | undefined;
  try {
    await readSseLines(
      res.body,
      (rawData) => {
        if (rawData === '[DONE]') return;
        if (streamTrace) { streamTrace.dataChunks += 1; streamTrace.sseBytes += rawData.length; }
        let chunk: {
          choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        try { chunk = JSON.parse(rawData); } catch { return; }
        const choice = chunk.choices?.[0];
        if (choice?.delta?.content) { onDelta(choice.delta.content); onActivity?.(); }
        if (choice?.finish_reason) lastFinishReason = choice.finish_reason;
        if (chunk.usage) {
          usage = {
            promptTokens: chunk.usage.prompt_tokens,
            completionTokens: chunk.usage.completion_tokens,
            totalTokens: chunk.usage.total_tokens,
          };
        }
      },
      (comment) => {
        if (streamTrace) { streamTrace.sseComments += 1; streamTrace.sseBytes += comment.length + 1; }
        onActivity?.();
      },
    );
    const normalized = normalizeOpenRouterFinishReason(lastFinishReason);
    const finishReason = normalized === 'unknown' ? 'stop' : normalized;
    return {
      finishReason,
      completionState: resolveCompletionState(finishReason),
      rawFinishReason: lastFinishReason,
      usage,
      truncated: isTruncatedFinishReason(finishReason),
    };
  } catch (err) {
    if (signal.aborted) {
      const isTimeout = signal.reason instanceof Error && signal.reason.name === 'TimeoutError';
      throw new ProviderCallError(
        isTimeout ? `Groq stream timed out for "${modelId}".` : `Groq request cancelled for "${modelId}".`,
        isTimeout, isTimeout ? 504 : undefined, undefined, isTimeout ? 'timeout' : 'cancelled',
      );
    }
    throw new ProviderCallError(err instanceof Error ? `Groq stream interrupted: ${err.message}` : 'Groq stream interrupted.', true, undefined, undefined, 'transport_error');
  }
}
