import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';

export interface ArtifactModelRef { provider: ProviderId; modelId: string; }

const VALID_PROVIDERS = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'antigravity', 'ollama']);

export function buildArtifactModelChain(
  preferredProvider?: string,
  preferredModelId?: string,
): { primary: ArtifactModelRef; fallbacks: ArtifactModelRef[] } {
  const candidates: ArtifactModelRef[] = [];
  const pushUnique = (provider: ProviderId, modelId: string) => {
    const id = modelId.trim();
    if (!id) return;
    if (!candidates.some((c) => c.provider === provider && c.modelId === id)) {
      candidates.push({ provider, modelId: id });
    }
  };
  if (preferredModelId && preferredModelId.trim()) {
    const cleanModel = preferredModelId.trim();
    const rawProv = (preferredProvider ?? '').trim().toLowerCase() as ProviderId;
    if (VALID_PROVIDERS.has(rawProv)) pushUnique(rawProv, cleanModel);
    else if (cleanModel.startsWith('openai/') || cleanModel.startsWith('qwen/')) pushUnique('groq', cleanModel);
    else if (cleanModel.includes('/')) pushUnique('openrouter', cleanModel);
    else if (cleanModel.startsWith('gemini-')) pushUnique('gemini', cleanModel);
  }
  pushUnique('groq', 'openai/gpt-oss-120b');
  pushUnique('openrouter', 'openrouter/auto');
  pushUnique('openrouter', 'openrouter/free');
  pushUnique('gemini', DEFAULT_ACTIVE_GEMINI_MODEL);
  pushUnique('gemini', 'gemini-4-neon');
  pushUnique('gemini', 'gemini-4-carbon');
  pushUnique('antigravity', 'gemini-4-hydrogen-medium');
  pushUnique('ollama', 'qwen3:4b');
  const [primary, ...fallbacks] = candidates;
  return { primary, fallbacks };
}
