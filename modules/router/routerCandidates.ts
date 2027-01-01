import { fetchOpenRouterModels } from '../../shared/providers/openrouter.ts';
import { ProviderCallError } from '../../shared/providers/streamers.ts';
import { getActiveCooldowns, isOnCooldown } from './routerState.ts';
import { getSecret } from '../../shared/security/secrets.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { deprioritizeWeakToolModels, isComplexToolTask } from './modelSuitability.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL, GEMINI_4_FALLBACK_MODELS, isAllowedGeminiModel, isDeprecatedModelId } from '../../shared/providers/deprecatedModels.ts';
import { isAntigravityCachedReady } from '../../shared/providers/antigravity.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { checkAgyAvailability, getAgyQuotaSettings } from './agyQuotaTracker.ts';
import { getCachedOllamaBestModel, isOllamaCachedReady, RECOMMENDED_OLLAMA_MODEL } from '../../shared/providers/ollama.ts';
import { estimateGroqPromptTokens, GROQ_SAFE_PROMPT_TOKEN_LIMIT, PREFERRED_GROQ_MODELS } from '../../shared/providers/groq.ts';
import { rankCandidates } from './providerHealthRanker.ts';
import { resolveCustomEndpointCandidateRefs } from './customOpenAiAdapter.ts';

export const DEFAULT_FAST_OPENROUTER_FREE_MODELS: readonly string[] = [
  'google/gemma-4-31b-it:free',
  'openrouter/free',
];

export function buildFastDefaultCandidates(opts?: {
  includeAntigravity?: boolean;
  includeOpenRouterFreeAuto?: boolean;
  includeGroq?: boolean;
  includeOllama?: boolean;
}): ModelRef[] {
  const agySettings = getAgyQuotaSettings();
  const agyAvail = checkAgyAvailability();
  const agyUsable = !getRuntimeConfig().isCloud && agySettings.enabled && agyAvail.allowed;
  const includeAgy = agyUsable && (opts?.includeAntigravity ?? isAntigravityCachedReady());
  const agyModelId = agySettings.preferredModel && agySettings.preferredModel !== 'auto'
    ? agySettings.preferredModel
    : 'default';
  const includeGroq = opts?.includeGroq ?? Boolean(getSecret('groq'));
  const includeOllama = opts?.includeOllama ?? isOllamaCachedReady();
  const list: ModelRef[] = [];
  if (includeAgy && agySettings.prioritizeAgyBeforeApi) {
    list.push({ provider: 'antigravity', modelId: agyModelId });
  }
  list.push(...GEMINI_4_FALLBACK_MODELS.map((modelId) => ({ provider: 'gemini' as const, modelId })));
  if (includeGroq) {
    for (const modelId of PREFERRED_GROQ_MODELS.slice(0, 2)) {
      list.push({ provider: 'groq', modelId });
    }
  }
  for (const modelId of DEFAULT_FAST_OPENROUTER_FREE_MODELS) {
    list.push({ provider: 'openrouter', modelId });
  }
  if (opts?.includeOpenRouterFreeAuto !== false) {
    list.push({ provider: 'openrouter', modelId: 'openrouter/free' });
  }
  if (includeAgy && !agySettings.prioritizeAgyBeforeApi) {
    list.push({ provider: 'antigravity', modelId: agyModelId });
  }
  if (includeOllama) {
    list.push({ provider: 'ollama', modelId: getCachedOllamaBestModel() ?? RECOMMENDED_OLLAMA_MODEL });
  }
  for (const customRef of resolveCustomEndpointCandidateRefs()) {
    list.push(customRef);
  }
  return list;
}

export interface ModelRef {
  provider: ProviderId;
  modelId: string;
}

export type LiveCostGuard = (
  ref: ModelRef,
  meta: { pricingInput: number | null; pricingOutput: number | null; isFree: boolean },
) => boolean;

export interface CandidateResolutionInput {
  botId?: string;
  botName?: string;
  mode: 'manual' | 'auto_fallback' | 'free_pool';
  primary: ModelRef | null;
  fallbacks: ModelRef[];
  freePoolIds: string[];
  useOpenRouterFreeAuto: boolean;
  params?: unknown;
  messages?: unknown;
  preferCapableToolModels?: boolean;
  excludeModelKeys?: string[];
  liveCostGuard?: LiveCostGuard;
}

function applyModelExclusions(candidates: ModelRef[], excludeKeys?: string[]): ModelRef[] {
  const blocked = new Set(excludeKeys ?? []);
  return candidates.filter((ref) => {
    if (blocked.has(`${ref.provider}:${ref.modelId}`)) return false;
    if (ref.provider === 'gemini' && !isAllowedGeminiModel(ref.modelId)) return false;
    return !isDeprecatedModelId(ref.modelId);
  });
}

function normalizeModelRef(ref: ModelRef | null): ModelRef | null {
  if (!ref?.modelId?.trim()) return null;
  if (ref.provider === 'gemini' && !isAllowedGeminiModel(ref.modelId)) {
    return { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL };
  }
  if (isDeprecatedModelId(ref.modelId)) {
    return ref.provider === 'gemini' ? { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL } : null;
  }
  return ref;
}

async function applyLiveCostGuard(candidates: ModelRef[], guard?: LiveCostGuard): Promise<ModelRef[]> {
  if (!guard) return candidates;
  const openRouterKey = getSecret('openrouter');
  let orPriceMap = new Map<string, { pricingInput: number | null; pricingOutput: number | null; isFree: boolean }>();
  if (openRouterKey && candidates.some((c) => c.provider === 'openrouter')) {
    try {
      const liveModels = await fetchOpenRouterModels(openRouterKey);
      orPriceMap = new Map(
        liveModels.map((m) => [m.id, { pricingInput: m.pricingInput, pricingOutput: m.pricingOutput, isFree: m.isFree }]),
      );
    } catch {
      // Unknown pricing fails closed inside liveCostGuard
    }
  }
  const filtered = candidates.filter((ref) => {
    const meta = ref.provider === 'openrouter'
      ? (orPriceMap.get(ref.modelId) ?? { pricingInput: null, pricingOutput: null, isFree: false })
      : { pricingInput: null, pricingOutput: null, isFree: false };
    return guard(ref, meta);
  });
  if (filtered.length === 0) {
    throw new ProviderCallError(
      'Brak zweryfikowanego darmowego modelu spełniającego politykę kosztów NEXUS LIVE (płatny fallback zablokowany).',
      false,
    );
  }
  return filtered;
}

function skipGroqIfOversized(candidates: ModelRef[], messages?: unknown): ModelRef[] {
  const hasGroq = candidates.some((c) => c.provider === 'groq');
  if (!hasGroq) return candidates;
  const est = estimateGroqPromptTokens(messages);
  if (est <= GROQ_SAFE_PROMPT_TOKEN_LIMIT) return candidates;
  const nonGroq = candidates.filter((c) => c.provider !== 'groq');
  if (nonGroq.length === 0) return candidates;
  console.log(`[router] skipping groq: estimated ~${est} tokens > ${GROQ_SAFE_PROMPT_TOKEN_LIMIT}`);
  return nonGroq;
}

export async function resolveCandidates(req: CandidateResolutionInput, maxAttempts: number): Promise<ModelRef[]> {
  if (req.mode === 'manual') {
    const seen = new Set<string>();
    const list: ModelRef[] = [];
    for (const rawRef of [req.primary, ...(req.fallbacks ?? [])]) {
      const ref = normalizeModelRef(rawRef);
      if (!ref) continue;
      const key = `${ref.provider}:${ref.modelId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(ref);
    }
    if (list.length === 0) throw new ProviderCallError('No primary model selected for this bot.', false);
    const guarded = await applyLiveCostGuard(list, req.liveCostGuard);
    const available = skipGroqIfOversized(applyModelExclusions(guarded, req.excludeModelKeys), req.messages);
    if (available.length === 0) {
      throw new ProviderCallError('All candidate models were exhausted or unsuitable for this tool task.', false);
    }
    return available.slice(0, Math.max(1, maxAttempts));
  }

  if (req.mode === 'free_pool') {
    const key = getSecret('openrouter');
    if (!key) throw new ProviderCallError('Free Pool requires a connected OpenRouter API key.', false, 401);
    const liveModels = await fetchOpenRouterModels(key);
    const verifiedFreeMap = new Map(
      liveModels.filter((m) => m.pricingInput === 0 && m.pricingOutput === 0 && m.isFree).map((m) => [m.id, m]),
    );
    const candidates: ModelRef[] = [];
    for (const id of req.freePoolIds) {
      if (verifiedFreeMap.has(id) && !isOnCooldown(`openrouter:${id}`)) {
        const meta = verifiedFreeMap.get(id)!;
        if (req.liveCostGuard && !req.liveCostGuard({ provider: 'openrouter', modelId: id }, meta)) continue;
        candidates.push({ provider: 'openrouter', modelId: id });
      }
    }
    if (req.useOpenRouterFreeAuto && !isOnCooldown('openrouter:openrouter/free')) {
      const autoMeta = liveModels.find((m) => m.id === 'openrouter/free')
        ?? { pricingInput: null, pricingOutput: null, isFree: false };
      if (!req.liveCostGuard || req.liveCostGuard({ provider: 'openrouter', modelId: 'openrouter/free' }, autoMeta)) {
        candidates.push({ provider: 'openrouter', modelId: 'openrouter/free' });
      }
    }
    if (candidates.length === 0) {
      throw new ProviderCallError('No verified free OpenRouter models available in your Free Pool. Paid fallback is strictly blocked.', false);
    }
    const preferCapable = Boolean(req.preferCapableToolModels || isComplexToolTask(req.messages));
    const available = applyModelExclusions(candidates, req.excludeModelKeys);
    if (available.length === 0) {
      throw new ProviderCallError('No remaining capable free models available for this tool task.', false);
    }
    const ordered = preferCapable ? deprioritizeWeakToolModels(available) : rankCandidates(available);
    return ordered.slice(0, maxAttempts);
  }

  const rawList: ModelRef[] = [...(req.primary ? [req.primary] : []), ...req.fallbacks]
    .map((r) => normalizeModelRef(r))
    .filter((r): r is ModelRef => r !== null);
  if (rawList.length === 0 && req.useOpenRouterFreeAuto) {
    rawList.push(...buildFastDefaultCandidates({ includeOpenRouterFreeAuto: true }));
  } else if (req.useOpenRouterFreeAuto) {
    // Ensure fast Gemini lite, ready Antigravity, and concrete OpenRouter free models precede openrouter/free
    const extraDefaults = buildFastDefaultCandidates({ includeOpenRouterFreeAuto: false });
    const nonMeta = rawList.filter(
      (r) => !(r.provider === 'openrouter' && r.modelId === 'openrouter/free'),
    );
    rawList.length = 0;
    rawList.push(
      ...nonMeta,
      ...extraDefaults,
      { provider: 'openrouter' as const, modelId: 'openrouter/free' },
    );
  }
  const seen = new Set<string>();
  const deduped = rawList.filter((r) => {
    const k = `${r.provider}:${r.modelId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (deduped.length === 0) throw new ProviderCallError('No primary or fallback models configured for this bot.', false);
  const healthy = deduped.filter((r) => !isOnCooldown(`${r.provider}:${r.modelId}`));
  const pool = healthy.length > 0
    ? healthy
    : (() => {
        const cooldownMap = new Map(getActiveCooldowns().map((c) => [c.key, c.reason]));
        const nonMissing = deduped.filter((r) => !/\b404\b|not found|missing model/i.test(cooldownMap.get(`${r.provider}:${r.modelId}`) ?? ''));
        return nonMissing.length > 0 ? nonMissing : [deduped[0]];
      })();
  const guarded = await applyLiveCostGuard(pool, req.liveCostGuard);
  const available = skipGroqIfOversized(applyModelExclusions(guarded, req.excludeModelKeys), req.messages);
  if (available.length === 0) {
    throw new ProviderCallError(
      'Wyczerpano limity na wszystkich aktywnych kontach AI. Sprawdź limity w Ustawienia → AI Providers lub uruchom lokalną Ollamę.',
      false,
      429,
    );
  }
  const primaryNorm = normalizeModelRef(req.primary);
  const primaryKey = primaryNorm ? `${primaryNorm.provider}:${primaryNorm.modelId}` : null;
  const preferCapable = Boolean(req.preferCapableToolModels || isComplexToolTask(req.messages));
  let ordered: ModelRef[];
  if (preferCapable) {
    ordered = deprioritizeWeakToolModels(available);
  } else if (primaryKey && !isOnCooldown(primaryKey) && available.some((r) => `${r.provider}:${r.modelId}` === primaryKey)) {
    const primaryItem = available.find((r) => `${r.provider}:${r.modelId}` === primaryKey)!;
    const rest = available.filter((r) => `${r.provider}:${r.modelId}` !== primaryKey);
    ordered = [primaryItem, ...rankCandidates(rest)];
  } else {
    ordered = rankCandidates(available);
  }
  return ordered.slice(0, maxAttempts);
}
