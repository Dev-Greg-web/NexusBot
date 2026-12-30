import { beforeEach, describe, expect, it } from 'vitest';
import {
  classifyModel,
  computeFilterCounts,
  DEFAULT_MODEL_FILTERS,
  matchesModelFilters,
  supportsApiEffortParam,
  type ModelClassification,
} from '../utils/modelFilters';
import type { GroupedModel } from '../utils/modelGrouping';
import {
  getEffortForModel,
  loadEffortByModelMap,
  loadSelectedModelSelection,
  saveEffortForModel,
  saveSelectedModelSelection,
} from '../utils/storage';

function makeGroup(overrides: Partial<GroupedModel>): GroupedModel {
  return {
    baseModelId: 'openai/gpt-4.1',
    displayName: 'GPT-4.1',
    provider: 'openrouter',
    providerId: 'openrouter',
    availableEfforts: [],
    variants: {},
    defaultModelId: overrides.baseModelId ?? 'openai/gpt-4.1',
    ...overrides,
  };
}

describe('modelFilters & capability classification', () => {
  it('prefers authoritative outputModalities over name keywords', () => {
    const textOnlyWithImageInName = makeGroup({
      baseModelId: 'acme/image-analyzer-pro',
      displayName: 'Image Analyzer Pro',
      outputModalities: ['text'],
      pricingInput: 0.001,
      pricingOutput: 0.002,
    });
    const cls = classifyModel(textOnlyWithImageInName);
    expect(cls.capabilities).toEqual(['text']);
    expect(cls.confidence.text).toBe('confirmed');
    expect(cls.isPaid).toBe(true);
    expect(cls.isFree).toBe(false);
  });

  it('supports multiple capabilities from authoritative outputModalities', () => {
    const multi = makeGroup({
      baseModelId: 'google/gemini-2.5-flash-image',
      displayName: 'Gemini 2.5 Flash Image',
      outputModalities: ['text', 'image'],
      pricingInput: 0,
      pricingOutput: 0,
      isFree: true,
    });
    const cls = classifyModel(multi);
    expect(cls.capabilities).toContain('text');
    expect(cls.capabilities).toContain('image');
    expect(cls.confidence.image).toBe('confirmed');
    expect(cls.isFree).toBe(true);
    expect(cls.isPaid).toBe(false);
  });

  it('infers specialized capabilities when API modalities are absent', () => {
    expect(classifyModel(makeGroup({ baseModelId: 'google/imagen-3', displayName: 'Imagen 3' })).capabilities).toContain('image');
    expect(classifyModel(makeGroup({ baseModelId: 'google/veo-2', displayName: 'Veo 2' })).capabilities).toContain('video');
    expect(classifyModel(makeGroup({ baseModelId: 'google/lyria-1', displayName: 'Lyria' })).capabilities).toContain('music');
    expect(classifyModel(makeGroup({ baseModelId: 'openai/whisper-large', displayName: 'Whisper' })).capabilities).toContain('speech');
    expect(classifyModel(makeGroup({ baseModelId: 'openai/gpt-realtime', displayName: 'GPT Realtime' })).capabilities).toContain('voice');
  });

  it('keeps unknown pricing unknown (neither free nor paid)', () => {
    const unknownPrice = makeGroup({
      baseModelId: 'gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      provider: 'google-gemini',
      providerId: 'gemini',
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
    });
    const cls = classifyModel(unknownPrice);
    expect(cls.pricingKnown).toBe(false);
    expect(cls.isFree).toBe(false);
    expect(cls.isPaid).toBe(false);
  });

  it('uses OR within capability group and AND across filter groups with contextual counts', () => {
    const groups: GroupedModel[] = [
      makeGroup({ baseModelId: 'or/free-text:free', displayName: 'Free Text', pricingInput: 0, pricingOutput: 0, isFree: true, outputModalities: ['text'] }),
      makeGroup({ baseModelId: 'or/paid-image', displayName: 'Paid Image', pricingInput: 0.01, pricingOutput: 0.02, outputModalities: ['image'] }),
      makeGroup({ baseModelId: 'or/free-image:free', displayName: 'Free Image', pricingInput: 0, pricingOutput: 0, isFree: true, outputModalities: ['image'] }),
      makeGroup({ baseModelId: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', provider: 'google-gemini', providerId: 'gemini', supportedGenerationMethods: ['generateContent'] }),
    ];
    const map = new Map<string, ModelClassification>();
    for (const g of groups) map.set(`${g.provider}:${g.baseModelId}`, classifyModel(g));

    const combined = {
      ...DEFAULT_MODEL_FILTERS,
      provider: 'openrouter' as const,
      pricing: 'free' as const,
      capabilities: ['text' as const, 'image' as const],
    };
    const matched = groups.filter((g) => matchesModelFilters(g, map.get(`${g.provider}:${g.baseModelId}`)!, combined));
    expect(matched.map((m) => m.baseModelId)).toEqual(['or/free-text:free', 'or/free-image:free']);

    const counts = computeFilterCounts(groups, map, { ...DEFAULT_MODEL_FILTERS, provider: 'openrouter', pricing: 'free' });
    expect(counts.capabilities.text).toBe(1);
    expect(counts.capabilities.image).toBe(1);
    expect(counts.paid).toBe(1);
    expect(counts.free).toBe(2);
  });

  it('detects API effort support conservatively', () => {
    expect(supportsApiEffortParam('gemini', 'gemini-2.5-pro')).toBe(true);
    expect(supportsApiEffortParam('gemini', 'gemini-1.5-flash')).toBe(false);
    expect(supportsApiEffortParam('openrouter', 'deepseek/deepseek-r1:free')).toBe(true);
    expect(supportsApiEffortParam('openrouter', 'meta-llama/llama-3.3-70b-instruct:free')).toBe(false);
    expect(supportsApiEffortParam('antigravity', 'agy-model', ['low', 'high'])).toBe(true);
    expect(supportsApiEffortParam('antigravity', 'agy-default', [])).toBe(false);
  });
});

describe('per-model effort persistence', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
      },
    });
  });

  it('persists and restores effort separately per modelId', () => {
    saveEffortForModel('gemini-2.5-pro', 'high');
    saveEffortForModel('deepseek/deepseek-r1:free', 'low');
    saveSelectedModelSelection('gemini-2.5-pro', 'high');

    expect(getEffortForModel('gemini-2.5-pro')).toBe('high');
    expect(getEffortForModel('deepseek/deepseek-r1:free')).toBe('low');
    expect(getEffortForModel('unknown-new-model')).toBeNull();
    expect(loadEffortByModelMap()).toEqual({
      'gemini-2.5-pro': 'high',
      'deepseek/deepseek-r1:free': 'low',
    });
    expect(loadSelectedModelSelection()).toEqual({ baseModelId: 'gemini-2.5-pro', effort: 'high' });
  });
});
