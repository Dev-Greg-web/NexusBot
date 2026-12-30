import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { routeChatStream, type ModelRef, type RouteRequest, type RouterEvent } from '../router/router.ts';
import {
  buildMotionCompileFixPrompt,
  buildMotionScenePrompt,
  buildMotionStoryboardPrompt,
  buildMotionVisionAuditPrompt,
  buildMotionVisionFixPrompt,
} from './motionDesignPrompt.ts';
import {
  parseMotionSceneResponse,
  parseMotionStoryboardResponse,
  parseVisionAuditResponse,
  validateSceneCodeQuality,
  validateSceneCodeSafety,
} from './motionParsers.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  DEFAULT_MOTION_PROVIDER,
  type MotionGenerateRequest,
  type MotionPreviewFrame,
  type MotionScenePayload,
  type MotionStoryboard,
  type MotionVisionAuditResult,
} from './motionTypes.ts';

export {
  parseMotionSceneResponse,
  parseMotionStoryboardResponse,
  parseVisionAuditResponse,
  validateSceneCodeQuality,
  validateSceneCodeSafety,
};

const VALID_PROVIDERS = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'antigravity', 'ollama']);

export function buildMotionModelChain(
  preferredProvider?: string,
  preferredModelId?: string,
): { primary: ModelRef; fallbacks: ModelRef[] } {
  const candidates: ModelRef[] = [];
  const pushUnique = (provider: ProviderId, modelId: string) => {
    const id = modelId.trim();
    if (!id) return;
    if (!candidates.some((c) => c.provider === provider && c.modelId === id)) {
      candidates.push({ provider, modelId: id });
    }
  };
  if (preferredModelId && preferredModelId.trim()) {
    const clean = preferredModelId.trim();
    const rawProv = (preferredProvider ?? '').trim().toLowerCase() as ProviderId;
    if (VALID_PROVIDERS.has(rawProv)) pushUnique(rawProv, clean);
    else if (clean.includes('/')) pushUnique('openrouter', clean);
    else if (clean.startsWith('gemini-')) pushUnique('gemini', clean);
  }
  pushUnique(DEFAULT_MOTION_PROVIDER, DEFAULT_MOTION_MODEL);
  pushUnique('gemini', 'gemini-4-hydrogen');
  pushUnique('gemini', 'gemini-4-carbon');
  pushUnique('openrouter', 'openrouter/auto');
  pushUnique('openrouter', 'openrouter/free');
  pushUnique('groq', 'openai/gpt-oss-120b');
  pushUnique('groq', 'openai/gpt-oss-20b');
  pushUnique('antigravity', 'default');
  const [primary, ...fallbacks] = candidates;
  return { primary, fallbacks };
}

const FALLBACK_RETRYABLE_RE =
  /\b(timeout|timed?\s*out|ttft|429|503|502|504|rate[\s_-]*limit|overloaded|quota|unavailable|resource_exhausted|401|403|402|not[\s_-]*found)\b/i;

function isFallbackableError(message: string | null, failureKind?: string): boolean {
  if (failureKind === 'cancelled' || failureKind === 'emergency_stop') return false;
  if (failureKind === 'timeout' || failureKind === 'http_429' || failureKind === 'http_503' || failureKind === 'transport_error') {
    return true;
  }
  return Boolean(message && FALLBACK_RETRYABLE_RE.test(message));
}

const THOUGHT_ONLY_ABORT_MS = 45_000;

function resolveMotionTtftMs(effort: ReasoningEffort): number {
  if (effort === 'low' || effort === 'minimal') return 25_000;
  if (effort === 'high' || effort === 'xhigh') return 45_000;
  return 35_000;
}

export function resolveMotionMaxTokens(provider: ProviderId, modelId: string, requested?: number): number {
  const id = modelId.toLowerCase();
  const isSmallOrFree =
    provider === 'groq' ||
    id.includes(':free') ||
    id === 'openrouter/free' ||
    id.includes('gpt-oss-20b') ||
    id.includes('flash-lite');
  const cap = isSmallOrFree ? 4096 : id === 'openrouter/auto' ? 6144 : 12288;
  return Math.min(cap, requested ?? cap);
}

function hasVisiblePayload(raw: string): boolean {
  const stripped = raw
    .replace(/<(?:think|thought|reasoning)>[\s\S]*?<\/(?:think|thought|reasoning)>/gi, '')
    .replace(/<(?:think|thought|reasoning)>[\s\S]*$/gi, '')
    .trim();
  return stripped.length >= 40 || /export\s+(?:const|function)\s+MotionScene\b|\{\s*"title"/.test(stripped);
}

export async function callMotionModel(opts: {
  req: MotionGenerateRequest;
  system: string;
  user: string;
  images?: Array<{ mimeType: string; data: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  routeFn?: (req: RouteRequest, emit: (ev: RouterEvent) => void, signal?: AbortSignal) => Promise<void>;
}): Promise<{ text: string; provider: ProviderId; modelId: string }> {
  killSwitch.assertAuthorized();
  const { primary, fallbacks } = buildMotionModelChain(opts.req.provider, opts.req.modelId);
  const allCandidates = [primary, ...fallbacks];
  const effort: ReasoningEffort = opts.req.effort ?? DEFAULT_MOTION_EFFORT;
  const runRoute = opts.routeFn ?? routeChatStream;
  const ttftTimeoutMs = resolveMotionTtftMs(effort);
  const failedKeys: string[] = [];
  let lastError = 'Brak odpowiedzi od dostępnych modeli AI.';
  let lastModel = primary.modelId;

  for (let startIdx = 0; startIdx < allCandidates.length; startIdx++) {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) throw new Error('Zadanie zostało anulowane.');

    const currentPrimary = allCandidates[startIdx];
    const currentKey = `${currentPrimary.provider}:${currentPrimary.modelId}`;
    if (failedKeys.includes(currentKey)) continue;
    const remainingFallbacks = allCandidates.slice(startIdx + 1).filter((c) => !failedKeys.includes(`${c.provider}:${c.modelId}`));

    let accumulated = '';
    let resolvedProvider = currentPrimary.provider;
    let resolvedModel = currentPrimary.modelId;
    let routeError: string | null = null;
    let routeFailureKind: string | undefined;
    let timedOutThoughtOnly = false;
    const attemptCtrl = new AbortController();
    const onParentAbort = () => attemptCtrl.abort();
    opts.signal?.addEventListener('abort', onParentAbort, { once: true });
    const thoughtTimer = setTimeout(() => {
      if (!hasVisiblePayload(accumulated)) {
        timedOutThoughtOnly = true;
        attemptCtrl.abort();
      }
    }, THOUGHT_ONLY_ABORT_MS);

    try {
      await runRoute(
        {
          botId: 'motion-studio',
          botName: 'NEXUS Motion Studio',
          mode: 'auto_fallback',
          primary: currentPrimary,
          fallbacks: remainingFallbacks,
          freePoolIds: [],
          useOpenRouterFreeAuto: true,
          excludeModelKeys: failedKeys,
          ttftTimeoutMs,
          params: {
            temperature: opts.temperature ?? 0.45,
            maxTokens: resolveMotionMaxTokens(currentPrimary.provider, currentPrimary.modelId, opts.maxTokens),
            effort,
          },
          messages: [
            { role: 'system', content: opts.system },
            { role: 'user', content: opts.user, images: opts.images },
          ],
        },
        (ev) => {
          if (ev.type === 'delta') accumulated = ev.replace ? ev.text : accumulated + ev.text;
          else if (ev.type === 'meta') { resolvedProvider = ev.provider; resolvedModel = ev.modelId; }
          else if (ev.type === 'done' && ev.modelId) { resolvedProvider = ev.provider; resolvedModel = ev.modelId; }
          else if (ev.type === 'error') { routeError = ev.message; routeFailureKind = ev.failureKind; }
        },
        attemptCtrl.signal,
      );
    } finally {
      clearTimeout(thoughtTimer);
      opts.signal?.removeEventListener('abort', onParentAbort);
    }

    if (timedOutThoughtOnly && !hasVisiblePayload(accumulated)) {
      routeError = `TTFT timed out: model ${resolvedModel} emitted only thought/reasoning chunks for 45s without code`;
      routeFailureKind = 'timeout';
      accumulated = '';
    }

    if (accumulated.trim()) return { text: accumulated, provider: resolvedProvider, modelId: resolvedModel };

    lastModel = resolvedModel;
    lastError = routeError ?? `Pusta odpowiedź z ${resolvedModel}`;
    const failedKey = `${resolvedProvider}:${resolvedModel}`;
    if (!failedKeys.includes(failedKey)) failedKeys.push(failedKey);
    if (!failedKeys.includes(currentKey)) failedKeys.push(currentKey);

    if (!isFallbackableError(routeError, routeFailureKind)) break;
  }

  throw new Error(`Model Motion Studio (${lastModel}) nie odpowiedział: ${lastError}`);
}

export async function generateMotionStoryboardWithAi(
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionStoryboard> {
  const { system, user } = buildMotionStoryboardPrompt(req);
  const res = await callMotionModel({ req, system, user, temperature: 0.5, maxTokens: 4096, signal });
  return parseMotionStoryboardResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}

export async function generateMotionSceneWithAi(
  req: MotionGenerateRequest,
  signal?: AbortSignal,
  storyboard?: MotionStoryboard,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionScenePrompt(req, storyboard);
  const res = await callMotionModel({ req, system, user, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}

export async function fixMotionSceneCompileWithAi(
  code: string,
  compilerError: string,
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionCompileFixPrompt(code, compilerError, req);
  const res = await callMotionModel({ req, system, user, temperature: 0.25, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}

export async function auditMotionFramesWithVision(
  frames: MotionPreviewFrame[],
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionVisionAuditResult> {
  const timestamps = frames.map((f) => f.timeSec);
  const { system, user } = buildMotionVisionAuditPrompt(req, timestamps);
  const images = frames.map((f) => ({ mimeType: 'image/png', data: f.base64 }));
  const res = await callMotionModel({ req, system, user, images, temperature: 0.2, maxTokens: 4096, signal });
  return parseVisionAuditResponse(res.text);
}

export async function fixMotionSceneVisionWithAi(
  code: string,
  audit: MotionVisionAuditResult,
  req: MotionGenerateRequest,
  signal?: AbortSignal,
  storyboard?: MotionStoryboard,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionVisionFixPrompt(code, audit, req, storyboard);
  const res = await callMotionModel({ req, system, user, temperature: 0.35, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}
