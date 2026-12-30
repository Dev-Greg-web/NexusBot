const ALLOWED_OUTLINE_KEYS = new Set(['slideNumber', 'layout', 'purpose', 'keyMessage']);
const STRUCTURED_DATA_LAYOUTS = new Set(['comparison', 'statistics', 'chart', 'split', 'timeline', 'process_diagram', 'quote', 'sources']);
const TEXT_FALLBACK_LAYOUT = 'cards';

export interface OutlineNormalizationResult {
  spec: Record<string, unknown>;
  synthesizedSlides: boolean;
  sanitizedOutlineFields: number;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function nonEmptyStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;
}

function extractPoints(raw: Record<string, unknown>, title: string): string[] {
  const fromArray = (arr: unknown): string[] =>
    Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : [];
  const direct = [...fromArray(raw.bullets), ...fromArray(raw.points), ...fromArray(raw.items)];
  if (direct.length > 0) return direct;
  const derived: string[] = [];
  const keyMessage = nonEmptyStr(raw.keyMessage);
  const purpose = nonEmptyStr(raw.purpose);
  const content = nonEmptyStr(raw.content);
  if (keyMessage && keyMessage !== title) derived.push(keyMessage);
  if (purpose && purpose !== title && purpose !== keyMessage) derived.push(purpose);
  if (content && !derived.includes(content)) derived.push(content);
  return derived;
}

function buildSlideFromOutlineItem(
  raw: Record<string, unknown>,
  index: number,
  validLayouts: ReadonlySet<string>,
): Record<string, unknown> | null {
  const rawLayout = nonEmptyStr(raw.layout) ?? (index === 0 ? 'hero' : TEXT_FALLBACK_LAYOUT);
  const title = nonEmptyStr(raw.title) ?? nonEmptyStr(raw.heading) ?? nonEmptyStr(raw.keyMessage) ?? nonEmptyStr(raw.purpose);
  if (!title) return null;

  // Never mask an unknown layout — pass it through so validateToolArgs rejects it.
  if (validLayouts.size > 0 && !validLayouts.has(rawLayout)) {
    return { layout: rawLayout, title };
  }

  if (rawLayout === 'hero') {
    const subtitle = nonEmptyStr(raw.subtitle) ?? nonEmptyStr(raw.keyMessage) ?? nonEmptyStr(raw.purpose);
    return subtitle && subtitle !== title
      ? { layout: 'hero', title, subtitle }
      : { layout: 'hero', title };
  }

  if (STRUCTURED_DATA_LAYOUTS.has(rawLayout)) {
    const hasStructured =
      (rawLayout === 'comparison' && Array.isArray(raw.columns) && raw.columns.length >= 2) ||
      (rawLayout === 'statistics' && Array.isArray(raw.stats) && raw.stats.length >= 1) ||
      (rawLayout === 'split' && Array.isArray(raw.leftBullets) && Array.isArray(raw.rightBullets)) ||
      ((rawLayout === 'timeline' || rawLayout === 'process_diagram') && Array.isArray(raw.steps) && raw.steps.length >= 2) ||
      (rawLayout === 'quote' && Boolean(nonEmptyStr(raw.quoteText))) ||
      (rawLayout === 'sources' && Array.isArray(raw.sources) && raw.sources.length >= 1);
    if (hasStructured) {
      const { slideNumber: _sn, purpose: _p, keyMessage: _km, ...rest } = raw;
      return { ...rest, layout: rawLayout, title };
    }
    const points = extractPoints(raw, title);
    if (points.length === 0) return { layout: rawLayout, title };
    return {
      layout: TEXT_FALLBACK_LAYOUT,
      title,
      cards: points.slice(0, 4).map((body, idx) => ({ title: idx === 0 ? title : `Punkt ${idx + 1}`, body })),
    };
  }

  if (rawLayout === 'cards' || rawLayout === 'infographic') {
    if (Array.isArray(raw.cards) && raw.cards.length > 0) {
      return { layout: rawLayout, title, cards: raw.cards };
    }
    const points = extractPoints(raw, title);
    if (points.length === 0) return { layout: rawLayout, title };
    return {
      layout: rawLayout,
      title,
      cards: points.slice(0, 4).map((body, idx) => ({ title: idx === 0 ? title : `Punkt ${idx + 1}`, body })),
    };
  }

  const points = extractPoints(raw, title);
  return points.length > 0 ? { layout: rawLayout, title, bullets: points } : { layout: rawLayout, title };
}

/**
 * 1. Sanitizes `spec.plan.slideOutline[]` to allowed keys (`slideNumber`, `layout`, `purpose`, `keyMessage`),
 *    preserving any `title`/`heading` content inside `purpose`/`keyMessage`.
 * 2. When `spec.slides` is missing or empty, deterministically builds `spec.slides` from non-empty
 *    `spec.plan.slideOutline[]` before strict `validateToolArgs` runs.
 */
export function normalizeOutlineAndSynthesizeSlides(
  rawSpec: Record<string, unknown>,
  validLayouts: ReadonlySet<string> = new Set(),
): OutlineNormalizationResult {
  const spec: Record<string, unknown> = { ...rawSpec };
  const plan = asObj(spec.plan);
  if (!plan || !Array.isArray(plan.slideOutline) || plan.slideOutline.length === 0) {
    return { spec, synthesizedSlides: false, sanitizedOutlineFields: 0 };
  }

  let sanitizedOutlineFields = 0;
  const cleanedOutline: unknown[] = [];
  const candidateSlides: Record<string, unknown>[] = [];

  for (let i = 0; i < plan.slideOutline.length; i++) {
    const item = asObj(plan.slideOutline[i]);
    if (!item) { cleanedOutline.push(plan.slideOutline[i]); continue; }

    const extraTitle = nonEmptyStr(item.title) ?? nonEmptyStr(item.heading);
    const slide = buildSlideFromOutlineItem(item, i, validLayouts);
    if (slide) candidateSlides.push(slide);

    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (ALLOWED_OUTLINE_KEYS.has(k)) cleaned[k] = v;
      else sanitizedOutlineFields += 1;
    }
    if (cleaned.slideNumber === undefined) cleaned.slideNumber = i + 1;
    if (!nonEmptyStr(cleaned.purpose) && extraTitle) cleaned.purpose = extraTitle;
    if (!nonEmptyStr(cleaned.keyMessage) && extraTitle) cleaned.keyMessage = extraTitle;
    cleanedOutline.push(cleaned);
  }

  spec.plan = { ...plan, slideOutline: cleanedOutline };

  const existingSlides = Array.isArray(spec.slides) ? spec.slides : null;
  let synthesizedSlides = false;
  if ((!existingSlides || existingSlides.length === 0) && candidateSlides.length > 0) {
    spec.slides = candidateSlides;
    synthesizedSlides = true;
  }

  return { spec, synthesizedSlides, sanitizedOutlineFields };
}
