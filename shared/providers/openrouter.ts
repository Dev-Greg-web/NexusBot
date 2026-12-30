import type { CatalogModel, TestConnectionResult } from '../contracts/types.ts';
import { isDeprecatedModel } from './deprecatedModels.ts';
import { fetchWithRetry, safeParseJsonResponse } from './apiRetry.ts';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedModels: { at: number; models: CatalogModel[] } | null = null;

export function clearOpenRouterModelsCache(): void {
  cachedModels = null;
}

export function isTextChatModel(model: CatalogModel): boolean {
  if (model.outputModalities && model.outputModalities.length > 0) {
    return model.outputModalities.includes('text');
  }
  return true;
}

export function isVerifiedFreeModel(model: CatalogModel): boolean {
  return (
    model.provider === 'openrouter' &&
    model.pricingInput === 0 &&
    model.pricingOutput === 0 &&
    model.isFree &&
    isTextChatModel(model)
  );
}

interface OpenRouterModelRaw {
  id?: string;
  name?: string;
  context_length?: number;
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
    request?: string | number;
    image?: string | number;
    audio?: string | number;
  };
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
  };
}

function parsePrice(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function isZeroOrUnsetPrice(raw: string | number | undefined): boolean {
  if (raw === undefined || raw === null || raw === '') return true;
  const num = Number(raw);
  return Number.isFinite(num) && num === 0;
}

function mapOpenRouterError(status: number): string {
  if (status === 401 || status === 403) return 'Invalid or unauthorized OpenRouter API key.';
  if (status === 402) return 'Insufficient OpenRouter credits (402).';
  if (status === 429) return 'OpenRouter rate limit reached (429).';
  if (status >= 500) return `OpenRouter temporarily unavailable (${status}).`;
  return `OpenRouter returned HTTP ${status}.`;
}

export async function testOpenRouterConnection(apiKey: string): Promise<TestConnectionResult> {
  const start = Date.now();
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, message: 'OpenRouter API key is not configured.', latencyMs: 0 };
  }
  try {
    const res = await fetchWithRetry(`${OPENROUTER_BASE}/auth/key`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanKey}` },
    }, { idempotent: true, maxRetries: 1, timeoutMs: 10000, defaultBackoffMs: 400, module: 'openrouter-catalog', provider: 'openrouter' });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, message: mapOpenRouterError(res.status), latencyMs };
    }
    const json = await safeParseJsonResponse<{
      data?: { label?: string; limit_remaining?: number | null };
    }>(res, { module: 'openrouter-catalog', provider: 'openrouter' });
    const label = json.data?.label || undefined;
    const limitRemaining =
      typeof json.data?.limit_remaining === 'number' ? json.data.limit_remaining : null;
    return {
      ok: true,
      message: label ? `Connected (${label}).` : 'Connected to OpenRouter API.',
      latencyMs,
      label,
      limitRemaining,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return {
      ok: false,
      message: isTimeout ? 'Connection timed out (10s).' : 'Network error reaching OpenRouter.',
      latencyMs: Date.now() - start,
    };
  }
}

export async function fetchOpenRouterModels(
  apiKey: string,
  options?: { forceRefresh?: boolean },
): Promise<CatalogModel[]> {
  if (
    !options?.forceRefresh &&
    cachedModels &&
    Date.now() - cachedModels.at < CATALOG_CACHE_TTL_MS
  ) {
    return cachedModels.models;
  }
  const cleanKey = apiKey.trim();
  const headers: Record<string, string> = cleanKey ? { Authorization: `Bearer ${cleanKey}` } : {};
  let res = await fetchWithRetry(`${OPENROUTER_BASE}/models`, {
    method: 'GET',
    headers,
  }, { idempotent: true, maxRetries: 1, timeoutMs: 15000, defaultBackoffMs: 500, module: 'openrouter-catalog', provider: 'openrouter' });
  // OpenRouter /models is public: if a stale/invalid key triggers 401/403, retry once without Authorization quietly
  if (cleanKey && (res.status === 401 || res.status === 403)) {
    res = await fetchWithRetry(`${OPENROUTER_BASE}/models`, {
      method: 'GET',
    }, { idempotent: true, maxRetries: 0, timeoutMs: 15000, defaultBackoffMs: 500, module: 'openrouter-catalog', provider: 'openrouter' });
  }
  if (!res.ok) {
    throw new Error(mapOpenRouterError(res.status));
  }
  const json = await safeParseJsonResponse<{ data?: OpenRouterModelRaw[] }>(res, { module: 'openrouter-catalog', provider: 'openrouter' });
  const models = (json.data ?? [])
    .filter((m) => {
      if (!m.id) return false;
      const raw = m as { name?: string; description?: string; status?: string; deprecated?: boolean };
      return !isDeprecatedModel(m.id, {
        name: raw.name,
        description: raw.description,
        status: raw.status,
        deprecated: raw.deprecated,
      });
    })
    .map((m) => {
      const pricingInput = parsePrice(m.pricing?.prompt);
      const pricingOutput = parsePrice(m.pricing?.completion);
      const hasExtraPaidPricing =
        !isZeroOrUnsetPrice(m.pricing?.request) ||
        !isZeroOrUnsetPrice(m.pricing?.image) ||
        !isZeroOrUnsetPrice(m.pricing?.audio);
      // Strict zero-cost check: ONLY verified finite 0 for input/output and no non-zero request/image/audio pricing qualifies as free.
      const isFree = pricingInput === 0 && pricingOutput === 0 && !hasExtraPaidPricing;

      const modalityParts = typeof m.architecture?.modality === 'string'
        ? m.architecture.modality.toLowerCase().split('->')
        : [];
      const rawInputModalities = m.architecture?.input_modalities
        ?? (modalityParts[0] ? modalityParts[0].split('+').map((x) => x.trim()).filter(Boolean) : []);
      const rawOutputModalities = m.architecture?.output_modalities
        ?? (modalityParts[1] ? modalityParts[1].split('+').map((x) => x.trim()).filter(Boolean) : undefined);

      const inputModalities = rawInputModalities.map((x) => x.toLowerCase());
      const outputModalities = rawOutputModalities
        ? rawOutputModalities.map((x) => x.toLowerCase())
        : undefined;
      const caps = new Set<string>(inputModalities);
      if (inputModalities.includes('image')) caps.add('vision');
      caps.add('streaming');
      return {
        provider: 'openrouter' as const,
        id: m.id ?? '',
        displayName: m.name || m.id || '',
        pricingInput,
        pricingOutput,
        isFree,
        available: true,
        supportsStreaming: true,
        contextLength: m.context_length,
        capabilities: [...caps],
        ...(inputModalities.length > 0 ? { inputModalities } : {}),
        ...(outputModalities && outputModalities.length > 0 ? { outputModalities } : {}),
      };
    });
  cachedModels = { at: Date.now(), models };
  return models;
}
