import type { CatalogModel, ProviderId } from '../../shared/contracts/types.ts';

export type ModelCapability = 'vision' | 'tools' | 'reasoning' | 'streaming';

const catalogMap = new Map<string, CatalogModel>();

function makeKey(provider: ProviderId, modelId: string): string {
  return `${provider}:${modelId}`.toLowerCase();
}

export function updateModelCatalogCache(models: CatalogModel[]): void {
  for (const m of models) {
    catalogMap.set(makeKey(m.provider, m.id), m);
  }
}

export function getCachedModel(provider: ProviderId, modelId: string): CatalogModel | undefined {
  return catalogMap.get(makeKey(provider, modelId));
}

export function getAllCachedModels(): CatalogModel[] {
  return [...catalogMap.values()];
}

export function hasModelCapability(
  provider: ProviderId,
  modelId: string,
  capability: ModelCapability,
): boolean | undefined {
  const model = getCachedModel(provider, modelId);
  if (!model) return undefined;
  const caps = (model.capabilities ?? []).map((c) => c.toLowerCase());
  if (capability === 'streaming') return model.supportsStreaming;
  if (capability === 'vision') {
    return caps.includes('vision') || caps.includes('image') || caps.includes('multimodal');
  }
  if (capability === 'tools') {
    return caps.includes('tools') || caps.includes('function_calling') || caps.includes('tool_use');
  }
  if (capability === 'reasoning') {
    return caps.includes('reasoning') || caps.includes('thinking');
  }
  return false;
}

export function _clearModelCatalogCacheForTest(): void {
  catalogMap.clear();
}


