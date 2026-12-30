import type { ProviderId } from '../contracts/types.ts';

export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

const GEMINI_25_THINKING_RE = /gemini-2\.5|thinking/i;
const GEMINI_LEVEL_THINKING_RE = /^gemini-(?:3|4|helium)(?:\.\d+)?/i;
const OPENROUTER_REASONING_RE =
  /(?:^|\/)(?:o1|o3|o4)(?:[-.]|$)|deepseek-r1|reasoning|thinking|claude-(?:3\.7|sonnet-4|opus-4)|gemini-(?:2\.5|3|4)|gpt-5|qwen3|grok-(?:3-mini|4)|magistral|r1[-:]/i;
const VARIANT_EFFORT_SUFFIX_RE = /-(minimal|low|medium|high|xhigh)$/i;

function cleanGeminiId(modelId?: string | null): string {
  return (modelId ?? '').trim().replace(/^(?:models\/|gemini\/)+/i, '');
}

export function isGeminiThinkingModel(modelId?: string | null): boolean {
  const clean = cleanGeminiId(modelId);
  if (!clean) return false;
  return GEMINI_25_THINKING_RE.test(clean) || GEMINI_LEVEL_THINKING_RE.test(clean);
}

export function usesGeminiThinkingLevel(modelId?: string | null): boolean {
  const clean = cleanGeminiId(modelId);
  if (!clean) return false;
  return GEMINI_LEVEL_THINKING_RE.test(clean);
}

export function shouldOmitGeminiSamplingParams(modelId?: string | null): boolean {
  const clean = cleanGeminiId(modelId);
  return /^gemini-(?:4|3\.[6-9]|3\.5-flash-lite)/i.test(clean) || /-flash-lite/i.test(clean);
}

export function clampGeminiThinkingLevel(
  modelId: string,
  requestedEffort?: ReasoningEffort,
  context: 'fast' | 'chat' = 'fast',
): GeminiThinkingLevel {
  const clean = cleanGeminiId(modelId).toLowerCase();
  if (/^gemini-4-carbon\b/.test(clean)) {
    if (!requestedEffort) return 'medium';
    if (requestedEffort === 'xhigh') return 'high';
    if (requestedEffort === 'minimal') return 'low';
    return requestedEffort;
  }
  if (/^gemini-4-(?:neon|hydrogen)\b/.test(clean)) {
    if (!requestedEffort) return 'high';
    if (requestedEffort === 'minimal') return 'low';
    return requestedEffort;
  }
  if (/^gemini-helium\b/.test(clean)) {
    return requestedEffort ?? 'high';
  }
  if (/^gemini-3\.8-flash\b/.test(clean) || /^gemini-3\.8\b/.test(clean)) {
    if (!requestedEffort) return context === 'chat' ? 'medium' : 'low';
    if (requestedEffort === 'xhigh') return 'high';
    if (requestedEffort === 'minimal') return 'low';
    return requestedEffort;
  }
  if (/-flash-lite\b/.test(clean)) {
    if (!requestedEffort) return 'minimal';
    return requestedEffort === 'xhigh' ? 'high' : requestedEffort;
  }
  if (!requestedEffort) return 'low';
  if (requestedEffort === 'xhigh') return 'high';
  if (requestedEffort === 'minimal') return 'low';
  return requestedEffort;
}

export interface EffortMappingResult {
  supported: boolean;
  effectiveEffort: ReasoningEffort | 'auto';
  mode: 'thinkingConfig' | 'thinkingLevel' | 'reasoning' | 'variant-id' | 'unsupported';
  geminiThinkingBudget?: number;
  geminiThinkingLevel?: GeminiThinkingLevel;
}

export function resolveProviderEffort(
  provider: ProviderId,
  modelId: string,
  requested?: ReasoningEffort,
  context: 'fast' | 'chat' = 'fast',
): EffortMappingResult {
  if (provider === 'gemini') {
    if (!isGeminiThinkingModel(modelId)) {
      return { supported: false, effectiveEffort: 'auto', mode: 'unsupported' };
    }
    if (usesGeminiThinkingLevel(modelId)) {
      const level = clampGeminiThinkingLevel(modelId, requested, context);
      const effectiveEffort: ReasoningEffort =
        level === 'minimal' ? 'low' : level;
      return {
        supported: true,
        effectiveEffort,
        mode: 'thinkingLevel',
        geminiThinkingLevel: level,
      };
    }
    if (!requested) {
      return { supported: true, effectiveEffort: 'auto', mode: 'thinkingConfig' };
    }
    const normReq: 'low' | 'medium' | 'high' =
      requested === 'minimal' ? 'low' : requested === 'xhigh' ? 'high' : requested;
    const geminiThinkingBudget = normReq === 'low' ? 1024 : normReq === 'high' ? 8192 : 4096;
    return {
      supported: true,
      effectiveEffort: normReq,
      mode: 'thinkingConfig',
      geminiThinkingBudget,
    };
  }

  if (provider === 'openrouter') {
    const supported = OPENROUTER_REASONING_RE.test(modelId);
    const normReq: 'low' | 'medium' | 'high' | undefined =
      !requested ? undefined : requested === 'minimal' ? 'low' : requested === 'xhigh' ? 'high' : requested;
    if (!normReq || !supported) {
      return {
        supported,
        effectiveEffort: 'auto',
        mode: supported ? 'reasoning' : 'unsupported',
      };
    }
    return { supported: true, effectiveEffort: normReq, mode: 'reasoning' };
  }

  const suffix = modelId.match(VARIANT_EFFORT_SUFFIX_RE);
  return {
    supported: Boolean(suffix),
    effectiveEffort:
      suffix && (suffix[1] === 'low' || suffix[1] === 'medium' || suffix[1] === 'high')
        ? (suffix[1].toLowerCase() as ReasoningEffort)
        : 'auto',
    mode: suffix ? 'variant-id' : 'unsupported',
  };
}

export function buildGeminiThinkingConfig(
  effortPlan: EffortMappingResult,
  maxOutputTokens: number,
  isToolMode: boolean,
): Record<string, unknown> | null {
  if (!effortPlan.supported) return null;
  if (effortPlan.mode === 'thinkingLevel') {
    return {
      thinkingLevel: effortPlan.geminiThinkingLevel ?? 'low',
      includeThoughts: true,
    };
  }
  if (effortPlan.geminiThinkingBudget !== undefined) {
    return {
      thinkingBudget: Math.min(effortPlan.geminiThinkingBudget, Math.floor(maxOutputTokens / 2)),
    };
  }
  if (effortPlan.mode === 'thinkingConfig') {
    return { thinkingBudget: isToolMode ? 1024 : 2048 };
  }
  return null;
}
