import { getRuntimeConfig } from '../config/runtimeMode.ts';
import type { CatalogModel, ProviderStatus, TestConnectionResult } from '../contracts/types.ts';
import { resolveCompletionState, type StreamResult, type UsageMetadata } from './completion.ts';
import { ProviderCallError } from './sse.ts';
import type { ChatMessage, StreamParams, StreamTrace } from './streamers.ts';

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const RECOMMENDED_OLLAMA_MODEL = 'qwen3:4b';
export const OLLAMA_NUM_CTX = 8192; // Safe default for 6 GB VRAM + 16 GB DDR4

const STATUS_CACHE_TTL_MS = 30_000;
const PROBE_TIMEOUT_MS = 1_500;

let cachedStatus: { at: number; baseUrl: string; value: ProviderStatus; models: string[] } | null = null;

export function getOllamaBaseUrl(): string {
  const raw = process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL;
  return raw.replace(/\/+$/, '');
}

export function clearOllamaStatusCache(): void {
  cachedStatus = null;
}

export function isOllamaCachedReady(): boolean {
  return Boolean(
    cachedStatus &&
      Date.now() - cachedStatus.at < STATUS_CACHE_TTL_MS &&
      cachedStatus.value.status === 'connected' &&
      cachedStatus.models.length > 0,
  );
}

export function pickBestOllamaModel(installed: string[]): string | null {
  if (installed.length === 0) return null;
  const preferred = installed.find((m) => m.toLowerCase() === RECOMMENDED_OLLAMA_MODEL)
    ?? installed.find((m) => m.toLowerCase().startsWith('qwen3:4b'))
    ?? installed.find((m) => /qwen.*(3b|4b|7b)|llama.*(3b|8b)|gemma.*(2b|4b)/i.test(m));
  return preferred ?? installed[0];
}

export function getCachedOllamaBestModel(): string | null {
  return cachedStatus && cachedStatus.models.length > 0 ? pickBestOllamaModel(cachedStatus.models) : null;
}

interface OllamaTagEntry {
  name?: string;
  model?: string;
  size?: number;
}

async function probeTags(baseUrl: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<OllamaTagEntry[] | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { method: 'GET', signal: ctrl.signal });
    if (!res.ok) return null;
    const json = (await res.json()) as { models?: OllamaTagEntry[] };
    return Array.isArray(json.models) ? json.models : [];
  } catch {
    // Silent fallback when local Ollama server is offline (no console spam)
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getOllamaStatus(opts?: { forceRefresh?: boolean }): Promise<ProviderStatus> {
  if (!getRuntimeConfig().capabilities.localOllamaEnabled) {
    return {
      id: 'ollama',
      name: 'Ollama (Lokalnie)',
      authMethod: 'Local HTTP (niedostępne w chmurze)',
      status: 'not_connected',
      configured: false,
      source: 'none',
      message: 'Lokalna Ollama działa wyłącznie na komputerze użytkownika (niedostępna w trybie chmurowym).',
    };
  }
  const baseUrl = getOllamaBaseUrl();
  const now = Date.now();
  if (!opts?.forceRefresh && cachedStatus && cachedStatus.baseUrl === baseUrl && now - cachedStatus.at < STATUS_CACHE_TTL_MS) {
    return cachedStatus.value;
  }
  const tags = await probeTags(baseUrl);
  if (tags === null) {
    const value: ProviderStatus = {
      id: 'ollama',
      name: 'Ollama (Lokalnie)',
      authMethod: `Local HTTP (${baseUrl})`,
      status: 'not_connected',
      configured: false,
      source: 'none',
      message: `Ollama offline (${baseUrl}). Uruchom usługę Ollama i pobierz model ${RECOMMENDED_OLLAMA_MODEL} (bezpieczny pod 6 GB VRAM).`,
    };
    cachedStatus = { at: now, baseUrl, value, models: [] };
    return value;
  }
  const modelNames = tags.map((t) => String(t.name || t.model || '').trim()).filter(Boolean);
  const best = pickBestOllamaModel(modelNames);
  const value: ProviderStatus = {
    id: 'ollama',
    name: 'Ollama (Lokalnie)',
    authMethod: `Local HTTP (${baseUrl})`,
    status: modelNames.length > 0 ? 'connected' : 'not_connected',
    configured: modelNames.length > 0,
    source: 'cli',
    modelCount: modelNames.length || undefined,
    message: modelNames.length > 0
      ? `Online (${modelNames.length} model(e); domyślny: ${best}).`
      : `Ollama online, brak pobranych modeli. Polecany pod 6 GB VRAM: ollama pull ${RECOMMENDED_OLLAMA_MODEL}`,
  };
  cachedStatus = { at: now, baseUrl, value, models: modelNames };
  return value;
}

export async function fetchOllamaModels(opts?: { forceRefresh?: boolean }): Promise<CatalogModel[]> {
  if (!getRuntimeConfig().capabilities.localOllamaEnabled) return [];
  const baseUrl = getOllamaBaseUrl();
  const tags = await probeTags(baseUrl);
  if (!tags || tags.length === 0) return [];
  const models: CatalogModel[] = tags
    .map((t) => String(t.name || t.model || '').trim())
    .filter(Boolean)
    .map((id) => ({
      provider: 'ollama' as const,
      id,
      displayName: `${id} (local)`,
      pricingInput: 0,
      pricingOutput: 0,
      isFree: true,
      available: true,
      supportsStreaming: true,
      contextLength: OLLAMA_NUM_CTX,
      capabilities: ['text', 'streaming', 'local'],
    }));
  const best = pickBestOllamaModel(models.map((m) => m.id));
  models.sort((a, b) => (a.id === best ? -1 : b.id === best ? 1 : a.id.localeCompare(b.id)));
  if (opts?.forceRefresh) void getOllamaStatus({ forceRefresh: true });
  return models;
}

export async function testOllamaConnection(): Promise<TestConnectionResult> {
  const start = Date.now();
  const status = await getOllamaStatus({ forceRefresh: true });
  return {
    ok: status.status === 'connected',
    message: status.message ?? 'Ollama offline.',
    latencyMs: Date.now() - start,
    modelCount: status.modelCount,
  };
}

export async function streamOllama(
  modelId: string,
  messages: ChatMessage[],
  params: StreamParams,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onActivity?: () => void,
  streamTrace?: StreamTrace,
): Promise<StreamResult> {
  const baseUrl = getOllamaBaseUrl();
  const resolvedModel = modelId && modelId !== 'default'
    ? modelId
    : (getCachedOllamaBestModel() ?? RECOMMENDED_OLLAMA_MODEL);
  console.log(`[ollama] model=${resolvedModel} num_ctx=${OLLAMA_NUM_CTX} url=${baseUrl}`);

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: resolvedModel,
        stream: true,
        options: {
          num_ctx: OLLAMA_NUM_CTX,
          temperature: params.temperature,
          num_predict: Math.min(params.maxTokens || 2048, 4096),
        },
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal,
    });
  } catch (err) {
    if (signal.aborted) {
      const isTimeout = signal.reason instanceof Error && signal.reason.name === 'TimeoutError';
      throw new ProviderCallError(
        isTimeout ? `Ollama request timed out for "${resolvedModel}".` : `Ollama request cancelled for "${resolvedModel}".`,
        isTimeout, isTimeout ? 504 : undefined, undefined, isTimeout ? 'timeout' : 'cancelled',
      );
    }
    throw new ProviderCallError(err instanceof Error ? `Ollama offline: ${err.message}` : 'Ollama offline.', false, 503, undefined, 'transport_error');
  }

  if (streamTrace) streamTrace.httpStatus = res.status;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderCallError(body.trim() || `Ollama returned HTTP ${res.status}.`, res.status >= 500, res.status);
  }
  if (!res.body) throw new ProviderCallError('Ollama returned empty response body.', true, 502, undefined, 'transport_error');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let usage: UsageMetadata | undefined;
  let doneReason = 'stop';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (streamTrace) { streamTrace.dataChunks += 1; streamTrace.sseBytes += trimmed.length; }
        let chunk: {
          message?: { content?: string };
          done?: boolean;
          done_reason?: string;
          prompt_eval_count?: number;
          eval_count?: number;
        };
        try { chunk = JSON.parse(trimmed); } catch { continue; }
        if (chunk.message?.content) {
          onDelta(chunk.message.content);
          onActivity?.();
        }
        if (chunk.done) {
          doneReason = chunk.done_reason === 'length' ? 'length' : 'stop';
          if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
            usage = {
              promptTokens: chunk.prompt_eval_count,
              completionTokens: chunk.eval_count,
              totalTokens: (chunk.prompt_eval_count ?? 0) + (chunk.eval_count ?? 0),
            };
          }
        }
      }
    }
    const finishReason = doneReason === 'length' ? 'length' : 'stop';
    return {
      finishReason,
      completionState: resolveCompletionState(finishReason),
      rawFinishReason: doneReason,
      usage,
      truncated: finishReason === 'length',
      resolvedModelId: resolvedModel,
    };
  } catch (err) {
    if (signal.aborted) {
      const isTimeout = signal.reason instanceof Error && signal.reason.name === 'TimeoutError';
      throw new ProviderCallError(
        isTimeout ? `Ollama stream timed out for "${resolvedModel}".` : `Ollama request cancelled for "${resolvedModel}".`,
        isTimeout, isTimeout ? 504 : undefined, undefined, isTimeout ? 'timeout' : 'cancelled',
      );
    }
    throw new ProviderCallError(err instanceof Error ? `Ollama stream interrupted: ${err.message}` : 'Ollama stream interrupted.', true, undefined, undefined, 'transport_error');
  }
}
