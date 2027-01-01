export const DEFAULT_ACTIVE_GEMINI_MODEL = 'gemini-helium';

export const GEMINI_4_FALLBACK_MODELS: readonly string[] = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
];

export interface DeprecatedModelMeta {
  displayName?: string | null;
  name?: string | null;
  description?: string | null;
  status?: string | null;
  deprecated?: boolean | null;
}

const DEPRECATED_TEXT_RE =
  /\b(deprecated|discontinued|retired|shut\s*down|sunset|legacy|no longer supported|replaced by)\b/i;

const GEMINI_ALLOWLIST_PATTERNS: RegExp[] = [
  /^gemini-helium(?:$|[-_:@.])/i,
  /^gemini-4(?:$|[-_:@.])/i,
  /^lyria-(?:3\.5|4)(?:$|[-_:@.])/i,
  /omni.*flash/i,
  /nano.?banana.?3/i,
  /^gemini-3-pro-image(?:$|[-_:@.])/i,
];

const GEMINI_FAMILY_ID_RE = /^(?:google\/)?(?:gemini-|lyria-|nano.?banana)/i;

const LEGACY_NON_GEMINI_PATTERNS: RegExp[] = [
  /^(?:google\/)?gemini-pro(?:-vision)?$/i,
  /^(?:google\/)?text-bison\b/i,
  /^(?:google\/)?chat-bison\b/i,
  /^(?:google\/)?palm\b/i,
  /-preview-(?:03|05|06|09)-/i,
  /-exp-\d/i,
  /-exp$/i,
  /^(?:openai\/)?gpt-3\.5\b/i,
  /^(?:anthropic\/)?claude-2\b/i,
  /^(?:anthropic\/)?claude-instant\b/i,
];

function stripModelPrefix(modelId: string): string {
  return modelId.trim().replace(/^(?:models\/)+/, '').replace(/^(?:google|gemini)\//i, '');
}

export function isAllowedGeminiModel(modelId: string | undefined | null): boolean {
  const raw = (modelId ?? '').trim();
  if (!raw) return false;
  const id = stripModelPrefix(raw);
  if (!id) return false;
  return GEMINI_ALLOWLIST_PATTERNS.some((re) => re.test(id));
}

export function isDeprecatedModel(
  modelId: string | undefined | null,
  meta?: DeprecatedModelMeta | null,
): boolean {
  if (meta?.deprecated === true) return true;
  const normStatus = (meta?.status ?? '').trim().toLowerCase();
  if (normStatus === 'deprecated' || normStatus === 'retired' || normStatus === 'legacy') {
    return true;
  }
  const textHaystack = [meta?.displayName, meta?.name, meta?.description].filter(Boolean).join(' ');
  if (textHaystack && DEPRECATED_TEXT_RE.test(textHaystack)) {
    return true;
  }
  const raw = (modelId ?? '').trim().replace(/^(?:models\/)+/, '');
  if (!raw) return false;
  if (GEMINI_FAMILY_ID_RE.test(raw)) {
    return !isAllowedGeminiModel(raw);
  }
  return LEGACY_NON_GEMINI_PATTERNS.some((re) => re.test(raw));
}

export function isDeprecatedModelId(
  modelId: string | undefined | null,
  displayName?: string | null,
  status?: string | null,
): boolean {
  return isDeprecatedModel(modelId, { displayName, status });
}

export function migrateDeprecatedModelId(modelId: string | undefined | null): string | undefined {
  const raw = modelId?.trim();
  if (!raw) return undefined;
  return isDeprecatedModel(raw) ? DEFAULT_ACTIVE_GEMINI_MODEL : raw;
}

export function deduplicatePreviewModels<T extends { id?: string; baseModelId?: string; provider?: string }>(
  models: T[],
): T[] {
  const getId = (m: T) => (m.baseModelId ?? m.id ?? '').trim().replace(/^(?:models\/)+/, '').toLowerCase();
  const keys = new Set(models.map((m) => `${(m.provider ?? '').toLowerCase()}::${getId(m)}`));
  return models.filter((m) => {
    const id = getId(m);
    if (!id.endsWith('-preview')) return true;
    const stableId = id.slice(0, -'-preview'.length);
    return !keys.has(`${(m.provider ?? '').toLowerCase()}::${stableId}`);
  });
}
