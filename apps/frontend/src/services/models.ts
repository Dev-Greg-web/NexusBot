import type { CatalogModel, ModelRef, ProviderId } from '../types/ai';
import { fetchModelsCatalog } from '../utils/api';
import { deduplicatePreviewModels, isDeprecatedModel } from '../utils/deprecatedModels';
import { groupModels, sortGeminiModels, type GroupedModel } from '../utils/modelGrouping';

export type ModelProviderKey = 'google-gemini' | 'groq' | 'openrouter' | 'antigravity' | 'ollama';

export interface ModelCategoryMeta {
  key: ModelProviderKey;
  providerId: ProviderId;
  label: string;
  shortLabel: string;
}

export interface SelectableModel {
  id: string;
  name: string;
  provider: ModelProviderKey;
  providerId: ProviderId;
  badge?: string;
  context?: string;
  isFallback?: boolean;
  pricingInput?: number | null;
  pricingOutput?: number | null;
  isFree?: boolean;
  inputModalities?: string[];
  outputModalities?: string[];
  supportedGenerationMethods?: string[];
  capabilities?: string[];
}

export const MODEL_CATEGORIES: ModelCategoryMeta[] = [
  { key: 'google-gemini', providerId: 'gemini', label: 'Google Gemini', shortLabel: 'Gemini' },
  { key: 'groq', providerId: 'groq', label: 'Groq (Free API)', shortLabel: 'Groq' },
  { key: 'openrouter', providerId: 'openrouter', label: 'OpenRouter', shortLabel: 'OpenRouter' },
  { key: 'antigravity', providerId: 'antigravity', label: 'AntiGravity', shortLabel: 'AntiGravity' },
  { key: 'ollama', providerId: 'ollama', label: 'Ollama (Local)', shortLabel: 'Ollama' },
];

export const PROVIDER_KEY_TO_ID: Record<ModelProviderKey, ProviderId> = {
  'google-gemini': 'gemini',
  groq: 'groq',
  openrouter: 'openrouter',
  antigravity: 'antigravity',
  ollama: 'ollama',
};

export const PROVIDER_ID_TO_KEY: Record<ProviderId, ModelProviderKey> = {
  gemini: 'google-gemini',
  groq: 'groq',
  openrouter: 'openrouter',
  antigravity: 'antigravity',
  ollama: 'ollama',
};

export const FALLBACK_MODELS: SelectableModel[] = [
  // Google Gemini (active lineup when API key is not yet configured)
  { id: 'gemini-helium', name: 'Gemini Helium', provider: 'google-gemini', providerId: 'gemini', badge: 'Fast', context: '1M', isFallback: true },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'google-gemini', providerId: 'gemini', badge: 'Fast', context: '1M', isFallback: true },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'google-gemini', providerId: 'gemini', badge: 'Pro', context: '1M', isFallback: true },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'google-gemini', providerId: 'gemini', badge: 'Pro', context: '1M', isFallback: true },
  // OpenRouter
  { id: 'openrouter/auto', name: 'OpenRouter Auto', provider: 'openrouter', providerId: 'openrouter', badge: 'Auto', context: '128k', isFallback: true },
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', provider: 'openrouter', providerId: 'openrouter', badge: 'Pro', context: '200k', isFallback: true },
  { id: 'openai/gpt-4.1', name: 'GPT-4.1', provider: 'openrouter', providerId: 'openrouter', badge: 'Pro', context: '1M', isFallback: true },
  { id: 'deepseek/deepseek-chat-v3-0324:free', name: 'DeepSeek V3', provider: 'openrouter', providerId: 'openrouter', badge: 'Free', context: '128k', isFree: true, pricingInput: 0, pricingOutput: 0, isFallback: true },
  { id: 'openrouter/free', name: 'OpenRouter Free Router', provider: 'openrouter', providerId: 'openrouter', badge: 'Free', context: '128k', isFree: true, pricingInput: 0, pricingOutput: 0, isFallback: true },
  // AntiGravity (base entry — live CLI models are grouped automatically)
  { id: 'agy-default', name: 'AntiGravity Default', provider: 'antigravity', providerId: 'antigravity', badge: 'CLI', isFallback: true },
];

function formatContext(tokens?: number): string | undefined {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return undefined;
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

function inferBadge(model: CatalogModel): string | undefined {
  if (model.isFree) return 'Free';
  if (model.provider === 'antigravity') return 'CLI';
  const haystack = `${model.id} ${model.displayName}`.toLowerCase();
  if (haystack.includes('thinking') || haystack.includes('exp')) return 'Exp';
  if (haystack.includes('flash') || haystack.includes('mini') || haystack.includes('haiku')) return 'Fast';
  if (haystack.includes('pro') || haystack.includes('opus') || haystack.includes('ultra')) return 'Pro';
  return undefined;
}

export function mapCatalogToSelectable(models: CatalogModel[]): SelectableModel[] {
  return deduplicatePreviewModels(
    models.filter((m) => m.available !== false && !isDeprecatedModel(m.id, { displayName: m.displayName })),
  ).map((m) => ({
      id: m.id,
      name: m.displayName || m.id,
      provider: PROVIDER_ID_TO_KEY[m.provider],
      providerId: m.provider,
      badge: inferBadge(m),
      context: formatContext(m.contextLength),
      pricingInput: m.pricingInput,
      pricingOutput: m.pricingOutput,
      isFree: m.isFree,
      inputModalities: m.inputModalities,
      outputModalities: m.outputModalities,
      supportedGenerationMethods: m.supportedGenerationMethods,
      capabilities: m.capabilities,
    }));
}

export function toModelRef(model: SelectableModel | GroupedModel, targetModelId?: string): ModelRef {
  return {
    provider: model.providerId,
    modelId: targetModelId ?? ('defaultModelId' in model ? model.defaultModelId : model.id),
  };
}

export async function loadGroupedModels(): Promise<{
  groups: GroupedModel[];
  liveProviders: ModelProviderKey[];
  errors: Record<string, string>;
}> {
  try {
    const { models: rawModels, errors } = await fetchModelsCatalog();
    const mapped = mapCatalogToSelectable(rawModels);
    const liveProviders: ModelProviderKey[] = [];
    const merged: SelectableModel[] = [];

    for (const cat of MODEL_CATEGORIES) {
      const liveForCat = mapped.filter((m) => m.provider === cat.key);
      if (liveForCat.length > 0) {
        liveProviders.push(cat.key);
        merged.push(...(cat.key === 'google-gemini' ? sortGeminiModels(liveForCat) : liveForCat));
      } else {
        const safeFallback = FALLBACK_MODELS.filter((m) => m.provider === cat.key && !isDeprecatedModel(m.id, { displayName: m.name }));
        merged.push(...(cat.key === 'google-gemini' ? sortGeminiModels(safeFallback) : safeFallback));
      }
    }
    return { groups: groupModels(merged), liveProviders, errors };
  } catch {
    const safeFallback = FALLBACK_MODELS.filter((m) => !isDeprecatedModel(m.id, { displayName: m.name }));
    return { groups: groupModels(safeFallback), liveProviders: [], errors: {} };
  }
}
