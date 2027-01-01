import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import { listCustomOpenAiEndpoints } from '../ai/customOpenAiEndpoints.ts';
import { getConnectorSecret } from '../../shared/security/secrets.ts';
import type { ModelRef } from './routerCandidates.ts';

export const CUSTOM_MODEL_PREFIX = 'custom/';

export interface ParsedCustomModelRef {
  endpointId: string;
  upstreamModel: string;
}

export function formatCustomModelId(endpointId: string, upstreamModel: string): string {
  return `${CUSTOM_MODEL_PREFIX}${endpointId}/${upstreamModel}`;
}

export function parseCustomModelRef(modelId: string): ParsedCustomModelRef | null {
  if (!modelId.startsWith(CUSTOM_MODEL_PREFIX)) return null;
  const rest = modelId.slice(CUSTOM_MODEL_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash >= rest.length - 1) return null;
  return {
    endpointId: rest.slice(0, slash),
    upstreamModel: rest.slice(slash + 1),
  };
}

export function resolveCustomEndpointCandidateRefs(): ModelRef[] {
  const endpoints = listCustomOpenAiEndpoints().filter((ep) => ep.enabled);
  const refs: ModelRef[] = [];
  for (const ep of endpoints) {
    const models = ep.models.length > 0 ? ep.models : (ep.defaultModel ? [ep.defaultModel] : []);
    for (const m of models) {
      refs.push({ provider: 'openrouter', modelId: formatCustomModelId(ep.id, m) });
    }
  }
  return refs;
}

export async function streamCustomOpenAiChat(opts: {
  endpointId: string;
  upstreamModel: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ ok: boolean; text: string; error?: string }> {
  const endpoint = listCustomOpenAiEndpoints().find((ep) => ep.id === opts.endpointId && ep.enabled);
  if (!endpoint) {
    return { ok: false, text: '', error: `Nie znaleziono aktywnego endpointu ${opts.endpointId}.` };
  }
  const apiKey = getConnectorSecret(`custom-openai-${endpoint.id}`, 'api_key');
  const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  try {
    if (getRuntimeConfig().isCloud) {
      await assertPublicHttpUrl(url);
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      redirect: getRuntimeConfig().isCloud ? 'manual' : 'follow',
      body: JSON.stringify({
        model: opts.upstreamModel,
        messages: opts.messages,
        stream: true,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 2048,
      }),
      signal: opts.signal,
    });
    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => '');
      const safeErr = apiKey ? errBody.split(apiKey).join('[REDACTED]') : errBody;
      return { ok: false, text: '', error: `HTTP ${res.status}: ${safeErr.slice(0, 180)}` };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            fullText += delta;
            opts.onDelta(delta);
          }
        } catch {
          // Ignore malformed SSE chunk
        }
      }
    }
    return { ok: true, text: fullText };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Błąd strumienia OpenAI-compatible.';
    const safeMsg = apiKey ? rawMsg.split(apiKey).join('[REDACTED]') : rawMsg;
    return { ok: false, text: '', error: safeMsg };
  }
}
