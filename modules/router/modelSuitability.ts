import { isGeminiThinkingModel } from '../../shared/providers/effortMapping.ts';
import type { ReasoningEffort } from '../../shared/providers/streamers.ts';
import type { ModelRef } from './routerCandidates.ts';

const REASONING_MODEL_RE =
  /thinking|deepseek-r1|qwq|reasoner|magistral|(?:^|\/)(?:o1|o3|o4)(?:[-.]|$)|gpt-5|qwen3|r1[-:]/i;

const WEAK_TOOL_MODEL_RE =
  /(?:^|\/)(?:llama-3\.2-[13]b|llama-3(?:\.[12])?-8b|llama-3-[13]b|qwen[0-9.]*-(?:0\.5|1\.5|1\.7|2|3|4)b|gemma-[23]-(?:1b|2b|4b)|phi-[34]-mini|mistral-7b-instruct-v0\.1|tinyllama|smollm)/i;

const COMPLEX_TOOL_TASK_RE =
  /<computer_tool|presentation_create|presentation_inspect|doc_create|doc_edit|document_create|code_run|fs_write_file|desktop_|computer_use|prezentacj|slajd|raport|dokument|artefakt|artifact|\.pdf\b|\.docx\b|\.xlsx\b|delegat/i;

function isOpenRouterAutoMeta(ref: ModelRef): boolean {
  return ref.provider === 'openrouter' && ref.modelId === 'openrouter/free';
}

function isReasoningModel(ref: ModelRef): boolean {
  return (ref.provider === 'gemini' && isGeminiThinkingModel(ref.modelId)) || REASONING_MODEL_RE.test(ref.modelId);
}

/**
 * Identifies very small models (<= ~4B) that frequently truncate structured tool tags.
 * Never removes a model from OpenRouter/fallbacks; only used for ordering preference.
 */
export function isWeakToolCallModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  return WEAK_TOOL_MODEL_RE.test(modelId.trim());
}

/**
 * Detects whether a chat request is likely to require complex structured tool calls.
 */
export function isComplexToolTask(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false;
  for (let i = Math.max(0, messages.length - 4); i < messages.length; i++) {
    const content = (messages[i] as { content?: unknown })?.content;
    if (typeof content === 'string' && COMPLEX_TOOL_TASK_RE.test(content)) return true;
  }
  return false;
}

/**
 * Orders candidates for tool reliability:
 * concrete strong models -> openrouter/free meta-router -> weak micro-models.
 * Keeps every configured fallback / OpenRouter model available.
 */
export function deprioritizeWeakToolModels(candidates: ModelRef[]): ModelRef[] {
  if (candidates.length <= 1) return candidates;
  const strong: ModelRef[] = [];
  const meta: ModelRef[] = [];
  const weak: ModelRef[] = [];
  for (const ref of candidates) {
    if (isWeakToolCallModel(ref.modelId)) weak.push(ref);
    else if (isOpenRouterAutoMeta(ref)) meta.push(ref);
    else strong.push(ref);
  }
  return [...strong, ...meta, ...weak];
}

export type StreamPolicyTier = 'fast' | 'standard' | 'deep';

export interface StreamPolicy {
  tier: StreamPolicyTier;
  headersTimeoutMs: number;
  idleTimeoutMs: number;
  totalTimeoutMs: number;
  hedgeAfterMs: number | null;
  allowSilentDowngrade: boolean;
}

/**
 * 3-profile timeout & downgrade policy protecting deep reasoning models
 * (Carbon / High / X-High) from premature silent downgrade.
 */
export function resolveStreamPolicy(
  ref: ModelRef,
  effort?: ReasoningEffort | 'minimal',
  opts?: { fastTask?: boolean; complexToolTask?: boolean },
): StreamPolicy {
  const id = ref.modelId.trim().toLowerCase();
  if (/gemini-4-carbon/.test(id) || effort === 'high' || effort === 'xhigh') {
    return {
      tier: 'deep',
      headersTimeoutMs: 15_000,
      idleTimeoutMs: 60_000,
      totalTimeoutMs: 300_000,
      hedgeAfterMs: null,
      allowSilentDowngrade: false,
    };
  }
  if (/-flash-lite/.test(id) || effort === 'minimal' || (opts?.fastTask && effort === 'low')) {
    return {
      tier: 'fast',
      headersTimeoutMs: 8_000,
      idleTimeoutMs: 15_000,
      totalTimeoutMs: 60_000,
      hedgeAfterMs: 4_500,
      allowSilentDowngrade: true,
    };
  }
  return {
    tier: 'standard',
    headersTimeoutMs: 10_000,
    idleTimeoutMs: 30_000,
    totalTimeoutMs: 150_000,
    hedgeAfterMs: null,
    allowSilentDowngrade: true,
  };
}

/**
 * Resolves TTFT timeout dynamically based on model class, reasoning effort,
 * task complexity, and whether a healthy fallback candidate is available.
 */
export function resolveTtftTimeoutMs(
  ref: ModelRef,
  opts: { hasFallback: boolean; effort?: ReasoningEffort | 'minimal'; complexToolTask?: boolean },
): number {
  if (isOpenRouterAutoMeta(ref)) {
    if (opts.complexToolTask) return opts.hasFallback ? 15_000 : 25_000;
    return opts.hasFallback ? 10_000 : 18_000;
  }
  if (isReasoningModel(ref) || opts.effort === 'high') {
    return opts.complexToolTask || opts.effort === 'high' ? 30_000 : 20_000;
  }
  if (opts.complexToolTask) {
    return opts.hasFallback ? 15_000 : 25_000;
  }
  // Szybkie modele konwersacyjne (Flash / Llama / Qwen)
  return opts.hasFallback ? 12_000 : 20_000;
}

export function hasNextCapableCandidate(
  candidates: ModelRef[],
  startIdx: number,
  visited: ReadonlySet<string>,
): boolean {
  for (let idx = startIdx; idx < candidates.length; idx++) {
    const c = candidates[idx];
    if (!visited.has(`${c.provider}:${c.modelId}`) && !isWeakToolCallModel(c.modelId)) {
      return true;
    }
  }
  return false;
}
