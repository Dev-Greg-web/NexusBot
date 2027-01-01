import type { ProviderId } from '../../shared/contracts/types.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { checkAgyAvailability, getAgyQuotaSettings } from './agyQuotaTracker.ts';

export type HealthErrorCategory = 'timeout' | 'rate_limit' | '503' | '404' | 'deprecated' | 'other';

export interface ProviderHealthMetric {
  key: string;
  provider: ProviderId;
  modelId: string;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  ewmaTtftMs: number;
  openUntilMs: number;
  lastUpdatedMs: number;
}

export interface AttemptOutcome {
  ok: boolean;
  ttftMs?: number;
  errorCategory?: HealthErrorCategory;
  nowMs?: number;
}

const TTL_MS = 15 * 60 * 1000;
const EWMA_ALPHA = 0.35;
const COOLDOWN_RATE_LIMIT_MS = 60_000;
const COOLDOWN_TRANSIENT_MS = 45_000;
const COOLDOWN_MISSING_MS = 15 * 60 * 1000;
const CIRCUIT_OPEN_THRESHOLD = 2;

const metrics = new Map<string, ProviderHealthMetric>();

function makeKey(provider: ProviderId, modelId: string): string {
  return `${provider}:${modelId.trim()}`;
}

function pruneExpired(nowMs: number): void {
  for (const [k, m] of metrics.entries()) {
    if (nowMs - m.lastUpdatedMs > TTL_MS && m.openUntilMs <= nowMs) {
      metrics.delete(k);
    }
  }
}

export function isGenericFreeRouter(provider: ProviderId, modelId: string): boolean {
  return provider === 'openrouter' && modelId.trim().toLowerCase() === 'openrouter/free';
}

export function classifyHealthErrorCategory(err: unknown, message = ''): HealthErrorCategory {
  const status = (err as { status?: number } | null | undefined)?.status;
  const hay = `${message} ${err instanceof Error ? err.message : ''}`.toLowerCase();
  if (status === 404 || /\b404\b|not found|missing model|deprecated|retired/.test(hay)) {
    return /deprecated|retired/.test(hay) ? 'deprecated' : '404';
  }
  if (status === 413 || status === 429 || /\b(?:413|429)\b|rate.?limit|quota|resource_exhausted|request too large|tokens per minute|payload too large/.test(hay)) return 'rate_limit';
  if (status === 503 || status === 502 || status === 504 || /\b503\b|unavailable|overloaded/.test(hay)) return '503';
  if (/timeout|timed out|ttft/.test(hay)) return 'timeout';
  return 'other';
}

export function recordAttempt(
  provider: ProviderId,
  modelId: string,
  outcome: AttemptOutcome,
): ProviderHealthMetric {
  const nowMs = outcome.nowMs ?? Date.now();
  pruneExpired(nowMs);
  const key = makeKey(provider, modelId);
  const existing = metrics.get(key) ?? {
    key,
    provider,
    modelId: modelId.trim(),
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    ewmaTtftMs: 1800,
    openUntilMs: 0,
    lastUpdatedMs: nowMs,
  };

  existing.lastUpdatedMs = nowMs;
  if (outcome.ok) {
    existing.successCount += 1;
    existing.consecutiveFailures = 0;
    existing.openUntilMs = 0;
    if (typeof outcome.ttftMs === 'number' && Number.isFinite(outcome.ttftMs) && outcome.ttftMs > 0) {
      existing.ewmaTtftMs =
        existing.successCount === 1
          ? Math.round(outcome.ttftMs)
          : Math.round(EWMA_ALPHA * outcome.ttftMs + (1 - EWMA_ALPHA) * existing.ewmaTtftMs);
    }
  } else {
    existing.failureCount += 1;
    existing.consecutiveFailures += 1;
    const cat = outcome.errorCategory ?? 'other';
    if (cat === '404' || cat === 'deprecated') {
      existing.openUntilMs = nowMs + COOLDOWN_MISSING_MS;
    } else if (existing.consecutiveFailures >= CIRCUIT_OPEN_THRESHOLD) {
      if (cat === 'rate_limit') existing.openUntilMs = nowMs + COOLDOWN_RATE_LIMIT_MS;
      else if (cat === 'timeout' || cat === '503') existing.openUntilMs = nowMs + COOLDOWN_TRANSIENT_MS;
    }
  }

  metrics.set(key, existing);
  return { ...existing };
}

export function getHealthSnapshot(provider: ProviderId, modelId: string, nowMs = Date.now()): ProviderHealthMetric | null {
  pruneExpired(nowMs);
  const m = metrics.get(makeKey(provider, modelId));
  return m ? { ...m } : null;
}

export function isCircuitOpen(provider: ProviderId, modelId: string, nowMs = Date.now()): boolean {
  const m = metrics.get(makeKey(provider, modelId));
  return Boolean(m && m.openUntilMs > nowMs);
}

export function listHealthMetrics(nowMs = Date.now()): ProviderHealthMetric[] {
  pruneExpired(nowMs);
  return [...metrics.values()].map((m) => ({ ...m }));
}

export function resetHealthRanker(): void {
  metrics.clear();
}

export function rankCandidates<T extends { provider: ProviderId; modelId: string }>(
  candidates: T[],
  nowMs = Date.now(),
): T[] {
  if (candidates.length <= 1) return [...candidates];
  pruneExpired(nowMs);

  const healthy = candidates.filter((c) => !isCircuitOpen(c.provider, c.modelId, nowMs));
  const pool = healthy.length > 0
    ? healthy
    : [...candidates].sort((a, b) => {
        const oa = metrics.get(makeKey(a.provider, a.modelId))?.openUntilMs ?? 0;
        const ob = metrics.get(makeKey(b.provider, b.modelId))?.openUntilMs ?? 0;
        return oa - ob;
      });

  const agyPriority =
    !getRuntimeConfig().isCloud &&
    getAgyQuotaSettings(nowMs).prioritizeAgyBeforeApi &&
    checkAgyAvailability(nowMs).allowed;

  const score = (c: T): number => {
    const m = metrics.get(makeKey(c.provider, c.modelId));
    const total = m ? m.successCount + m.failureCount : 0;
    const successRate = total > 0 ? m!.successCount / total : 0.85;
    const ttft = m ? m.ewmaTtftMs : 1800;
    // Strict Free Pool order: concrete cloud models -> openrouter/free -> antigravity -> ollama (local last resort)
    // When prioritizeAgyBeforeApi is enabled in local mode and agy is healthy, boost antigravity ahead of API keys.
    const genericPenalty = isGenericFreeRouter(c.provider, c.modelId)
      ? 10_000
      : c.provider === 'antigravity'
        ? (agyPriority ? -5_000 : 15_000)
        : c.provider === 'ollama'
          ? 25_000
          : 0;
    return successRate * 1000 - ttft * 0.15 - genericPenalty;
  };

  return [...pool].sort((a, b) => {
    const diff = score(b) - score(a);
    if (Math.abs(diff) > 1e-6) return diff;
    return 0;
  });
}
