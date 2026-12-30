import type { ProviderId } from '../types/ai';
import type { ModelProviderKey } from '../services/models';
import type { EffortLevel, GroupedModel } from './modelGrouping';

export type ModelCapabilityCategory = 'text' | 'image' | 'video' | 'music' | 'speech' | 'voice';
export type ModelPricingFilter = 'all' | 'free' | 'paid';
export type CapabilityConfidence = 'confirmed' | 'inferred' | 'unknown';

export interface CapabilityFilterOption {
  id: ModelCapabilityCategory;
  label: string;
}

export const CAPABILITY_FILTER_OPTIONS: CapabilityFilterOption[] = [
  { id: 'text', label: 'Text gen' },
  { id: 'image', label: 'Image gen' },
  { id: 'video', label: 'Video gen' },
  { id: 'music', label: 'Music gen' },
  { id: 'speech', label: 'Speech' },
  { id: 'voice', label: 'Voice' },
];

export interface ModelFilterState {
  query: string;
  provider: 'all' | ModelProviderKey;
  pricing: ModelPricingFilter;
  capabilities: ModelCapabilityCategory[];
}

export const DEFAULT_MODEL_FILTERS: ModelFilterState = {
  query: '',
  provider: 'all',
  pricing: 'all',
  capabilities: ['text'],
};

export interface ModelClassification {
  capabilities: ModelCapabilityCategory[];
  confidence: Partial<Record<ModelCapabilityCategory, CapabilityConfidence>>;
  isFree: boolean;
  isPaid: boolean;
  pricingKnown: boolean;
}

const IMAGE_RE = /\b(imagen|flux|sdxl|dall-e|dalle|banana|stable-diffusion|midjourney)\b|image[-_]?gen|-image\b|\/image/i;
const VIDEO_RE = /\b(veo|sora|runway|kling|luma|pika|haiper)\b|video[-_]?gen|-video\b|\/video/i;
const MUSIC_RE = /\b(lyria|suno|udio|music)\b|audio[-_]?gen/i;
const SPEECH_RE = /\b(tts|whisper|speech|transcribe|stt)\b/i;
const VOICE_RE = /\b(realtime|live|voice|native[-_]?audio)\b/i;

const GEMINI_THINKING_RE = /gemini-(?:2\.5|3|4|helium)|thinking/i;
const OPENROUTER_REASONING_RE =
  /(?:^|\/)(?:o1|o3|o4)(?:[-.]|$)|deepseek-r1|reasoning|thinking|claude-(?:3\.7|sonnet-4|opus-4)|gemini-(?:2\.5|3)|gpt-5|qwen3|grok-(?:3-mini|4)|magistral|r1[-:]/i;

export function supportsApiEffortParam(
  providerId: ProviderId,
  modelId: string,
  availableEfforts: EffortLevel[] = [],
): boolean {
  if (availableEfforts.length > 0) return true;
  if (providerId === 'gemini') return GEMINI_THINKING_RE.test(modelId);
  if (providerId === 'openrouter') return OPENROUTER_REASONING_RE.test(modelId);
  return false;
}

export function getApiEffortOptions(providerId: ProviderId, modelId: string): EffortLevel[] {
  const id = modelId.toLowerCase();
  if (providerId === 'gemini') {
    if (/gemini-4-(?:neon|hydrogen)\b/.test(id)) return ['low', 'medium', 'high', 'xhigh'];
    if (/gemini-helium\b/.test(id)) return ['minimal', 'low', 'medium', 'high', 'xhigh'];
    if (/-flash-lite\b/.test(id)) return ['minimal', 'low', 'medium', 'high'];
    return ['low', 'medium', 'high'];
  }
  return ['low', 'medium', 'high'];
}

export function classifyModel(model: GroupedModel): ModelClassification {
  const idLower = model.baseModelId.toLowerCase();
  const haystack = `${model.baseModelId} ${model.displayName}`.toLowerCase();

  // Pricing classification
  const hasFreeSuffix = idLower.endsWith(':free') || idLower === 'openrouter/free';
  const hasZeroPrice = model.pricingInput === 0 && model.pricingOutput === 0;
  const hasPositivePrice =
    (typeof model.pricingInput === 'number' && model.pricingInput > 0) ||
    (typeof model.pricingOutput === 'number' && model.pricingOutput > 0);
  const isFree = hasFreeSuffix || model.isFree === true || hasZeroPrice;
  const isPaid = !isFree && hasPositivePrice;
  const pricingKnown = isFree || isPaid;

  // Capability classification (authoritative API metadata wins over name guesses)
  const caps = new Set<ModelCapabilityCategory>();
  const confidence: Partial<Record<ModelCapabilityCategory, CapabilityConfidence>> = {};
  const addCap = (cat: ModelCapabilityCategory, conf: CapabilityConfidence) => {
    caps.add(cat);
    if (confidence[cat] !== 'confirmed') confidence[cat] = conf;
  };

  const outMods = model.outputModalities?.map((m) => m.toLowerCase()) ?? [];
  const hasAuthoritativeOutput = outMods.length > 0;
  const methods = model.supportedGenerationMethods ?? [];

  if (hasAuthoritativeOutput) {
    if (outMods.includes('text')) addCap('text', 'confirmed');
    if (outMods.includes('image')) addCap('image', 'confirmed');
    if (outMods.includes('video')) addCap('video', 'confirmed');
    if (outMods.includes('audio')) {
      if (MUSIC_RE.test(haystack)) addCap('music', 'confirmed');
      if (SPEECH_RE.test(haystack)) addCap('speech', 'confirmed');
      if (VOICE_RE.test(haystack)) addCap('voice', 'confirmed');
    }
  } else {
    if (methods.includes('generateContent')) addCap('text', 'confirmed');
    if (IMAGE_RE.test(haystack)) addCap('image', 'inferred');
    if (VIDEO_RE.test(haystack)) addCap('video', 'inferred');
    if (MUSIC_RE.test(haystack)) addCap('music', 'inferred');
    if (SPEECH_RE.test(haystack)) addCap('speech', 'inferred');
    if (VOICE_RE.test(haystack)) addCap('voice', 'inferred');
    // Do not assume text gen for strictly specialized non-text models (e.g. pure tts/imagen/veo/lyria)
    const specializedOnly =
      (caps.has('image') || caps.has('video') || caps.has('music') || caps.has('speech')) &&
      !methods.includes('generateContent') &&
      !/gemini|gpt|claude|llama|deepseek|qwen|mistral/i.test(haystack);
    if (!caps.has('text') && !specializedOnly && caps.size === 0) {
      addCap('text', 'inferred');
    }
  }

  return {
    capabilities: [...caps],
    confidence,
    isFree,
    isPaid,
    pricingKnown,
  };
}

export function matchesModelFilters(
  model: GroupedModel,
  classification: ModelClassification,
  filters: ModelFilterState,
  ignore?: { provider?: boolean; pricing?: boolean; capabilities?: boolean },
): boolean {
  const q = filters.query.trim().toLowerCase();
  if (q) {
    const matchesQuery =
      model.displayName.toLowerCase().includes(q) ||
      model.baseModelId.toLowerCase().includes(q) ||
      model.provider.toLowerCase().includes(q);
    if (!matchesQuery) return false;
  }
  if (!ignore?.provider && filters.provider !== 'all' && model.provider !== filters.provider) {
    return false;
  }
  if (!ignore?.pricing && filters.pricing !== 'all') {
    if (filters.pricing === 'free' && !classification.isFree) return false;
    if (filters.pricing === 'paid' && !classification.isPaid) return false;
  }
  if (!ignore?.capabilities && filters.capabilities.length > 0) {
    // OR logic within capability filter group
    const anyMatch = filters.capabilities.some((cap) => classification.capabilities.includes(cap));
    if (!anyMatch) return false;
  }
  return true;
}

export function computeFilterCounts(
  groups: GroupedModel[],
  classifications: Map<string, ModelClassification>,
  filters: ModelFilterState,
) {
  const getCls = (g: GroupedModel) => classifications.get(`${g.provider}:${g.baseModelId}`)!;

  const provider: Record<string, number> = { all: 0 };
  for (const g of groups) {
    if (!matchesModelFilters(g, getCls(g), filters, { provider: true })) continue;
    provider.all += 1;
    provider[g.provider] = (provider[g.provider] ?? 0) + 1;
  }

  let free = 0;
  let paid = 0;
  for (const g of groups) {
    const cls = getCls(g);
    if (!matchesModelFilters(g, cls, filters, { pricing: true })) continue;
    if (cls.isFree) free += 1;
    if (cls.isPaid) paid += 1;
  }

  const capabilities: Record<ModelCapabilityCategory, number> = {
    text: 0,
    image: 0,
    video: 0,
    music: 0,
    speech: 0,
    voice: 0,
  };
  for (const g of groups) {
    const cls = getCls(g);
    if (!matchesModelFilters(g, cls, filters, { capabilities: true })) continue;
    for (const cap of cls.capabilities) capabilities[cap] += 1;
  }

  return { provider, free, paid, capabilities };
}
