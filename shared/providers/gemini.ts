import type { CatalogModel, TestConnectionResult } from '../contracts/types.ts';
import { fetchWithRetry, safeParseJsonResponse } from './apiRetry.ts';
import { deduplicatePreviewModels, isAllowedGeminiModel, isDeprecatedModel } from './deprecatedModels.ts';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiModelRaw {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
}

function mapGeminiError(status: number): string {
  if (status === 400) return 'Invalid request or API key format (400).';
  if (status === 401 || status === 403) return 'Invalid or unauthorized Gemini API key.';
  if (status === 429) return 'Gemini rate limit reached (429).';
  if (status >= 500) return `Gemini service temporarily unavailable (${status}).`;
  return `Gemini API returned HTTP ${status}.`;
}

export async function testGeminiConnection(apiKey: string): Promise<TestConnectionResult> {
  const start = Date.now();
  try {
    const res = await fetchWithRetry(`${GEMINI_BASE}/models`, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
    }, { idempotent: true, maxRetries: 1, timeoutMs: 10000, defaultBackoffMs: 400, module: 'gemini-catalog', provider: 'gemini' });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, message: mapGeminiError(res.status), latencyMs };
    }
    const json = await safeParseJsonResponse<{ models?: GeminiModelRaw[] }>(res, { module: 'gemini-catalog', provider: 'gemini' });
    const count = (json.models ?? []).filter((m) => {
      const id = (m.name ?? '').replace(/^(?:models\/)+/, '');
      const raw = m as { displayName?: string; description?: string };
      return m.supportedGenerationMethods?.includes('generateContent') && isAllowedGeminiModel(id) && !isDeprecatedModel(id, { displayName: raw.displayName, description: raw.description });
    }).length;
    return {
      ok: true,
      message: `Connected — ${count} generative models available.`,
      latencyMs,
      modelCount: count,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return {
      ok: false,
      message: isTimeout ? 'Connection timed out (10s).' : 'Network error reaching Gemini API.',
      latencyMs: Date.now() - start,
    };
  }
}

export async function fetchGeminiModels(apiKey: string): Promise<CatalogModel[]> {
  const res = await fetchWithRetry(`${GEMINI_BASE}/models`, {
    method: 'GET',
    headers: { 'x-goog-api-key': apiKey },
  }, { idempotent: true, maxRetries: 1, timeoutMs: 12000, defaultBackoffMs: 500, module: 'gemini-catalog', provider: 'gemini' });
  if (!res.ok) {
    throw new Error(mapGeminiError(res.status));
  }
  const json = await safeParseJsonResponse<{ models?: GeminiModelRaw[] }>(res, { module: 'gemini-catalog', provider: 'gemini' });
  const list = (json.models ?? [])
    .filter((m) => {
      if (!m.name || !m.supportedGenerationMethods?.includes('generateContent')) return false;
      const id = m.name.replace(/^(?:models\/)+/, '');
      const raw = m as { displayName?: string; description?: string };
      return isAllowedGeminiModel(id) && !isDeprecatedModel(id, { displayName: raw.displayName, description: raw.description });
    })
    .map((m) => {
      const id = (m.name ?? '').replace(/^(?:models\/)+/, '');
      const methods = m.supportedGenerationMethods ?? [];
      const caps = new Set<string>(methods);
      if (methods.includes('streamGenerateContent')) caps.add('streaming');
      caps.add('tools');
      if (/gemini-(?:1\.5|2\.0|2\.5|3|4|helium)/i.test(id)) caps.add('vision');
      if (/gemini-(?:2\.5|3|4|helium)|thinking/i.test(id)) caps.add('reasoning');
      return {
        provider: 'gemini' as const,
        id,
        displayName: m.displayName || id,
        pricingInput: null,
        pricingOutput: null,
        isFree: false,
        available: true,
        supportsStreaming: methods.includes('streamGenerateContent'),
        contextLength: m.inputTokenLimit,
        capabilities: [...caps],
        supportedGenerationMethods: methods,
      };
    });
  return deduplicatePreviewModels(list);
}
