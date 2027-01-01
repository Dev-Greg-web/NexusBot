import type { ProviderId } from '../types/ai';
import type { ModelProviderKey, SelectableModel } from '../services/models';

export type EffortLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export const EFFORT_ORDER: EffortLevel[] = ['minimal', 'low', 'medium', 'high', 'xhigh'];

export const EFFORT_LABELS: Record<EffortLevel, string> = {
  minimal: 'Min',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'X-High',
};

const EFFORT_SUFFIX_RE = /-(minimal|low|medium|high|xhigh)$/i;
const DISPLAY_EFFORT_RE = /\s*[-–(]?\s*(minimal|low|medium|high|xhigh)\)?$/i;

export interface GroupedModel {
  baseModelId: string;
  displayName: string;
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
  availableEfforts: EffortLevel[];
  variants: Partial<Record<EffortLevel, string>>;
  defaultModelId: string;
}

export function splitEffortSuffix(rawId: string): { baseId: string; effort: EffortLevel | null } {
  const match = rawId.match(EFFORT_SUFFIX_RE);
  if (!match) return { baseId: rawId, effort: null };
  return {
    baseId: rawId.slice(0, -match[0].length),
    effort: match[1].toLowerCase() as EffortLevel,
  };
}

export function isEffortLevel(val: string | null | undefined): val is EffortLevel {
  return Boolean(val && EFFORT_ORDER.includes(val.toLowerCase() as EffortLevel));
}

function titleCaseToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower === 'gpt') return 'GPT';
  if (lower === 'cli') return 'CLI';
  if (lower === 'exp') return 'Exp';
  if (lower === 'lite') return 'Lite';
  if (lower === 'api') return 'API';
  if (lower === 'it') return 'IT';
  if (lower === 'vl') return 'VL';
  if (/^\d+b$/i.test(token)) return token.toUpperCase();
  if (/^\d+k$/i.test(token)) return token.toLowerCase();
  return token.charAt(0).toUpperCase() + token.slice(1);
}

export function formatModelDisplayName(rawName: string, rawId: string): string {
  const strippedRaw = rawName.replace(/\s*\(free\)\s*$/i, '').trim();
  const baseFromId = splitEffortSuffix(rawId).baseId;
  const looksLikeSlug =
    strippedRaw === rawId ||
    strippedRaw === baseFromId ||
    (!strippedRaw.includes(' ') && strippedRaw.includes('-'));

  if (!looksLikeSlug) {
    return strippedRaw.replace(DISPLAY_EFFORT_RE, '').trim() || strippedRaw;
  }

  const withoutOrg = baseFromId.includes('/') ? baseFromId.split('/').pop() ?? baseFromId : baseFromId;
  const cleaned = withoutOrg.replace(/:free$/i, '').replace(DISPLAY_EFFORT_RE, '');

  // Merge numeric version pairs like "claude-opus-5-5" -> "Claude Opus 5.5"
  const merged = cleaned.replace(/-(\d+)-(\d+)(?=-|$)/g, '-$1.$2');
  const tokens = merged.split('-').filter(Boolean);
  const formatted = tokens.map(titleCaseToken).join(' ');
  return formatted.replace(/Flash Lite\b/g, 'Flash-Lite').trim() || rawName;
}

export function shouldShowSubId(displayName: string, baseModelId: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (norm(displayName) === norm(baseModelId)) return false;
  if (baseModelId.includes('/')) return true;
  return baseModelId.length <= 40 && !norm(displayName).includes(norm(baseModelId));
}

export function resolveDefaultEffort(efforts: EffortLevel[]): EffortLevel | null {
  if (efforts.length === 0) return null;
  if (efforts.includes('medium')) return 'medium';
  return efforts[0];
}

export function resolveTargetModelId(group: GroupedModel, effort: EffortLevel | null): string {
  if (group.availableEfforts.length === 0) return group.defaultModelId;
  if (effort && group.variants[effort]) return group.variants[effort]!;
  const fallbackEffort = resolveDefaultEffort(group.availableEfforts);
  if (fallbackEffort && group.variants[fallbackEffort]) return group.variants[fallbackEffort]!;
  return group.defaultModelId;
}

function geminiRank(model: SelectableModel): number {
  const id = model.id.toLowerCase();
  let score = 0;
  if (id.includes('gemini-helium')) score += 1000;
  else if (id.includes('gemini-4-neon')) score += 950;
  else if (id.includes('gemini-4-hydrogen')) score += 930;
  else if (id.includes('gemini-4-carbon')) score += 910;
  else if (id.includes('gemini-4')) score += 900;
  else if (id.includes('2.5')) score += 500;
  else if (id.includes('2.0')) score += 400;
  else if (id.includes('1.5')) score += 300;
  else if (id.includes('3')) score += 600;
  if (id.includes('pro')) score += 40;
  else if (id.includes('flash-lite')) score += 20;
  else if (id.includes('flash')) score += 30;
  if (id.includes('thinking')) score += 15;
  if (id.includes('preview') || id.includes('exp')) score -= 5;
  if (id.includes('8b')) score -= 10;
  if (id.includes('embedding') || id.includes('aqa') || id.includes('imagen')) score -= 200;
  return score;
}

export function sortGeminiModels(models: SelectableModel[]): SelectableModel[] {
  return [...models].sort((a, b) => geminiRank(b) - geminiRank(a) || a.name.localeCompare(b.name));
}

export function groupModels(models: SelectableModel[]): GroupedModel[] {
  const map = new Map<string, GroupedModel>();

  for (const m of models) {
    const { baseId, effort } = splitEffortSuffix(m.id);
    const key = `${m.provider}::${baseId}`;
    const existing = map.get(key);

    if (!existing) {
      const variants: Partial<Record<EffortLevel, string>> = {};
      const availableEfforts: EffortLevel[] = [];
      if (effort) {
        variants[effort] = m.id;
        availableEfforts.push(effort);
      }
      map.set(key, {
        baseModelId: baseId,
        displayName: formatModelDisplayName(m.name, m.id),
        provider: m.provider,
        providerId: m.providerId,
        badge: m.badge,
        context: m.context,
        isFallback: m.isFallback,
        pricingInput: m.pricingInput,
        pricingOutput: m.pricingOutput,
        isFree: m.isFree,
        inputModalities: m.inputModalities,
        outputModalities: m.outputModalities,
        supportedGenerationMethods: m.supportedGenerationMethods,
        capabilities: m.capabilities,
        availableEfforts,
        variants,
        defaultModelId: m.id,
      });
      continue;
    }

    if (effort) {
      existing.variants[effort] = m.id;
      if (!existing.availableEfforts.includes(effort)) {
        existing.availableEfforts.push(effort);
        existing.availableEfforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
      }
      const preferred = resolveDefaultEffort(existing.availableEfforts);
      if (preferred && existing.variants[preferred]) {
        existing.defaultModelId = existing.variants[preferred]!;
      }
    } else {
      existing.defaultModelId = m.id;
    }
    if (!existing.badge && m.badge) existing.badge = m.badge;
    if (!existing.context && m.context) existing.context = m.context;
  }

  return Array.from(map.values());
}
