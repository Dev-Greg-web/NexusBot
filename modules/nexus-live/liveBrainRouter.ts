import { fetchOpenRouterModels, isTextChatModel } from '../../shared/providers/openrouter.ts';
import { routeChatStream, type ModelRef, type RouteRequest, type RouterEvent } from '../router/router.ts';
import { getCachedModel } from '../tasks/modelCapabilities.ts';
import { getSecret } from '../../shared/security/secrets.ts';
import type { CatalogModel, ProviderId } from '../../shared/contracts/types.ts';
import { evaluateLiveModelAccess } from './liveCostPolicy.ts';
import {
  diversifyModelsByFamily,
  isLiveModelInCooldown,
  markLiveModelCooldown,
  MAX_LIVE_CANDIDATES,
} from './liveBrainCooldown.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import type { LiveSessionConfig } from './liveTypes.ts';

export { isLiveModelInCooldown, markLiveModelCooldown, diversifyModelsByFamily };
const TINY_LIVE_MODEL_RE = /(?:^|[-/:_.])(?:0\.5|1|1\.5|1\.7|2|3)b(?:$|[-/:_.])/i;

export interface LiveBrainRouterDeps {
  routeStream?: (req: RouteRequest, emit: (event: RouterEvent) => void, signal?: AbortSignal) => Promise<void>;
  fetchOpenRouterModels?: (apiKey: string) => Promise<CatalogModel[]>;
  getSecret?: (provider: ProviderId) => string | null;
  getCachedModel?: (provider: ProviderId, modelId: string) => CatalogModel | undefined;
}

export interface LiveBrainResult {
  ok: boolean;
  provider?: ProviderId;
  modelId?: string;
  text: string;
  estimatedSpendUsd: number;
  error?: string;
  blockedReasons?: string[];
}

function collectCandidateRefs(req: RouteRequest, openRouterModels: CatalogModel[]): ModelRef[] {
  const seen = new Set<string>();
  const out: ModelRef[] = [];
  const push = (ref: ModelRef | null | undefined) => {
    if (!ref?.modelId?.trim()) return;
    const key = `${ref.provider}:${ref.modelId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ref);
  };

  if (req.mode === 'manual') {
    push(req.primary);
    for (const fb of req.fallbacks ?? []) push(fb);
    return out;
  }

  if (req.mode === 'free_pool') {
    const NON_CHAT_MODEL_RE = /(toolcall|lyria|embed|rerank|moderation|whisper|tts|imagen|flux)/i;
    const freeTextModels = openRouterModels.filter(
      (m) =>
        m.isFree === true &&
        m.pricingInput === 0 &&
        m.pricingOutput === 0 &&
        isTextChatModel(m) &&
        !NON_CHAT_MODEL_RE.test(m.id),
    );
    const freeIds = new Set(freeTextModels.map((m) => m.id));
    for (const id of req.freePoolIds ?? []) {
      if (freeIds.has(id)) push({ provider: 'openrouter', modelId: id });
    }
    if (req.useOpenRouterFreeAuto) {
      push({ provider: 'openrouter', modelId: 'openrouter/free' });
    }
    const scoreFreeModel = (id: string): number => {
      const lower = id.toLowerCase();
      if (TINY_LIVE_MODEL_RE.test(lower)) return 3;
      if (/(reasoning|thinking|\br1\b|\bqwq\b|flint|intellect)/.test(lower)) return 2;
      if (/(flash|llama|mistral|gemma|qwen|mini|nano)/.test(lower)) return 0;
      return 1;
    };
    const colonFree = diversifyModelsByFamily(
      [...freeIds].filter((id) => id.endsWith(':free')),
      scoreFreeModel,
    );
    for (const id of colonFree) {
      push({ provider: 'openrouter', modelId: id });
    }
    for (const id of freeIds) {
      if (!id.endsWith(':free')) push({ provider: 'openrouter', modelId: id });
    }
    return out;
  }

  // auto_fallback
  push(req.primary);
  for (const fb of req.fallbacks ?? []) push(fb);
  return out;
}

function resolveModelPricing(
  ref: ModelRef,
  openRouterModels: CatalogModel[],
  cachedLookup: (provider: ProviderId, modelId: string) => CatalogModel | undefined,
): { pricingInput: number | null; pricingOutput: number | null; isFree: boolean } {
  if (ref.provider === 'openrouter') {
    const found = openRouterModels.find((m) => m.id === ref.modelId);
    if (found) {
      return {
        pricingInput: found.pricingInput ?? null,
        pricingOutput: found.pricingOutput ?? null,
        isFree: found.isFree === true,
      };
    }
  }
  const cached = cachedLookup(ref.provider, ref.modelId);
  if (cached) {
    return {
      pricingInput: cached.pricingInput ?? null,
      pricingOutput: cached.pricingOutput ?? null,
      isFree: cached.isFree === true,
    };
  }
  return { pricingInput: null, pricingOutput: null, isFree: false };
}

export async function routeLiveBrainTurn(input: {
  request: RouteRequest;
  config: LiveSessionConfig;
  sessionManager: LiveSessionManager;
  emit?: (event: RouterEvent) => void;
  signal?: AbortSignal;
  deps?: LiveBrainRouterDeps;
}): Promise<LiveBrainResult> {
  const { request, config, sessionManager, emit, signal } = input;
  const routeFn = input.deps?.routeStream ?? routeChatStream;
  const fetchOrModels = input.deps?.fetchOpenRouterModels ?? fetchOpenRouterModels;
  const secretFn = input.deps?.getSecret ?? getSecret;
  const cachedLookup = input.deps?.getCachedModel ?? getCachedModel;

  const currentSpend = sessionManager.getSnapshot().estimatedSpendUsd;
  let openRouterModels: CatalogModel[] = [];
  let catalogError: string | null = null;

  const needsOpenRouterCatalog =
    request.mode === 'free_pool' ||
    request.useOpenRouterFreeAuto ||
    request.primary?.provider === 'openrouter' ||
    (request.fallbacks ?? []).some((f) => f.provider === 'openrouter');

  if (needsOpenRouterCatalog) {
    const orKey = secretFn('openrouter');
    if (orKey) {
      try {
        openRouterModels = await fetchOrModels(orKey);
      } catch (err) {
        openRouterModels = [];
        catalogError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const rawCandidates = collectCandidateRefs(request, openRouterModels);
  const allowed: ModelRef[] = [];
  const blockedReasons: string[] = [];

  for (const candidate of rawCandidates) {
    const pricing = resolveModelPricing(candidate, openRouterModels, cachedLookup);
    const check = evaluateLiveModelAccess({
      config,
      provider: candidate.provider,
      modelId: candidate.modelId,
      pricingInput: pricing.pricingInput,
      pricingOutput: pricing.pricingOutput,
      isFree: pricing.isFree,
      currentSessionSpendUsd: currentSpend,
      isRealtime: false,
      hasMeasurableCap: config.sessionSpendLimitUsd > 0,
    });
    if (check.allowed) {
      allowed.push(candidate);
    } else {
      blockedReasons.push(check.reason ?? `${candidate.provider}/${candidate.modelId}: zablokowany`);
    }
  }

  if (allowed.length === 0) {
    const baseMsg =
      config.costPolicyMode === 'FREE_ONLY'
        ? 'Brak zweryfikowanego darmowego modelu dla sesji Live. Fallback do płatnych modeli jest zablokowany w trybie FREE_ONLY.'
        : blockedReasons[0] ?? 'Żaden model nie przeszedł weryfikacji polityki kosztów sesji Live.';
    const msg = catalogError ? `${baseMsg} (Katalog OpenRouter: ${catalogError})` : baseMsg;
    emit?.({ type: 'error', message: msg, failureKind: 'provider_error' });
    return {
      ok: false,
      text: '',
      estimatedSpendUsd: currentSpend,
      error: msg,
      blockedReasons,
    };
  }

  // Filter out models currently in 429 cooldown and keep diverse candidates across families.
  const readyAllowed = allowed.filter((c) => !isLiveModelInCooldown(c.provider, c.modelId));
  const pool = readyAllowed.length > 0 ? readyAllowed : allowed;
  const cappedAllowed = pool.slice(0, MAX_LIVE_CANDIDATES);
  const filteredReq: RouteRequest = {
    ...request,
    mode: 'manual',
    primary: cappedAllowed[0],
    fallbacks: cappedAllowed.slice(1),
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
  };

  const startedAt = Date.now();
  let accumulated = '';
  let chunks = 0;
  let firstDeltaLogged = false;
  let doneEvent: Extract<RouterEvent, { type: 'done' }> | null = null;
  let errorMessage: string | null = null;

  await routeFn(
    filteredReq,
    (event) => {
      if (event.type === 'delta') {
        chunks++;
        if (!firstDeltaLogged && event.text) {
          firstDeltaLogged = true;
          console.info('[nexus-live] provider_first_delta', JSON.stringify({
            chars: event.text.length,
            durationMs: Date.now() - startedAt,
          }));
        }
        accumulated = event.replace ? event.text : accumulated + event.text;
      } else if (event.type === 'done') {
        doneEvent = event;
      } else if (event.type === 'error') {
        errorMessage = event.message;
      }
      emit?.(event);
    },
    signal,
  );

  if (doneEvent) {
    const finalDone = doneEvent as Extract<RouterEvent, { type: 'done' }>;
    console.info('[nexus-live] provider_stream_completed', JSON.stringify({
      chunks,
      chars: accumulated.length,
      modelId: finalDone.modelId,
      durationMs: Date.now() - startedAt,
      status: 'ok',
    }));
    const updatedSpend = sessionManager.recordModelUsage({
      provider: finalDone.provider,
      model: finalDone.modelId,
      usage: finalDone.usage,
      processingMs: Date.now() - startedAt,
    });
    return {
      ok: true,
      provider: finalDone.provider,
      modelId: finalDone.modelId,
      text: accumulated,
      estimatedSpendUsd: updatedSpend,
      blockedReasons: blockedReasons.length > 0 ? blockedReasons : undefined,
    };
  }

  const finalError = errorMessage ?? 'Odpowiedź modelu przerwana bez zakończenia.';
  if (/429|rate[_ ]?limit|too many requests/i.test(finalError) && cappedAllowed[0]) {
    markLiveModelCooldown(cappedAllowed[0].provider, cappedAllowed[0].modelId);
  }
  console.warn('[nexus-live] provider_stream_failed', JSON.stringify({
    candidatesTried: allowed.length,
    firstCandidate: allowed[0] ? `${allowed[0].provider}/${allowed[0].modelId}` : null,
    durationMs: Date.now() - startedAt,
    error: finalError,
  }));

  return {
    ok: false,
    text: accumulated,
    estimatedSpendUsd: sessionManager.getSnapshot().estimatedSpendUsd,
    error: finalError,
    blockedReasons: blockedReasons.length > 0 ? blockedReasons : undefined,
  };
}
