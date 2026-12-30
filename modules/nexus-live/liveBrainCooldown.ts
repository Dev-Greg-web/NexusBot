import type { ProviderId } from '../../shared/contracts/types.ts';

export const MAX_LIVE_CANDIDATES = 6;
const LIVE_COOLDOWN_MS = 60_000;
const liveModelCooldowns = new Map<string, number>();

export function markLiveModelCooldown(provider: ProviderId, modelId: string, durationMs = LIVE_COOLDOWN_MS): void {
  liveModelCooldowns.set(`${provider}:${modelId}`, Date.now() + durationMs);
}

export function isLiveModelInCooldown(provider: ProviderId, modelId: string, now = Date.now()): boolean {
  const until = liveModelCooldowns.get(`${provider}:${modelId}`);
  if (!until) return false;
  if (now >= until) {
    liveModelCooldowns.delete(`${provider}:${modelId}`);
    return false;
  }
  return true;
}

export function getLiveModelFamily(modelId: string): string {
  const lower = modelId.toLowerCase();
  if (lower.includes('gemma') || lower.includes('gemini')) return 'google';
  if (lower.includes('llama')) return 'meta';
  if (lower.includes('qwen')) return 'qwen';
  if (lower.includes('mistral') || lower.includes('mixtral')) return 'mistral';
  if (lower.includes('deepseek')) return 'deepseek';
  if (lower.includes('openrouter/free')) return 'auto';
  return lower.split('/')[0] || 'other';
}

export function diversifyModelsByFamily(ids: string[], scoreFn: (id: string) => number): string[] {
  const sorted = [...ids].sort((a, b) => scoreFn(a) - scoreFn(b));
  const buckets = new Map<string, string[]>();
  for (const id of sorted) {
    const fam = getLiveModelFamily(id);
    if (!buckets.has(fam)) buckets.set(fam, []);
    buckets.get(fam)!.push(id);
  }
  const result: string[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const bucket of buckets.values()) {
      const next = bucket.shift();
      if (next) {
        result.push(next);
        added = true;
      }
    }
  }
  return result;
}
