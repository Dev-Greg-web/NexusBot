import type { PresentationRequirementsContract } from './presentationRequirements.ts';
import type {
  PresentationSlideSpec,
  PresentationSourceEntry,
  PresentationSourcesMode,
  PresentationSpec,
} from './presentationTypes.ts';

const WITHOUT_SOURCES_RE = /(?:bez\s+[źz]r[óo]de[łl]|bez\s+przypis[óo]w|bez\s+bibliografii|without\s+sources?|no\s+sources?|no\s+citations?)/i;
const WITH_SOURCES_RE = /(?:ze\s+[źz]r[óo]d[łl]ami|z\s+[źz]r[óo]d[łl]ami|z\s+przypisami|z\s+bibliografi[ąa]|with\s+sources?|with\s+citations?|include\s+sources?)/i;
const SOURCES_TITLE_RE = /^(?:[źz]r[óo]d[łl]a|bibliografia|referencje|sources?|references?|bibliography)\b/i;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const SOURCE_MARKER_BLOCK_RE = /\s*[\[(]\s*(?:S\d+(?:\s*[,;/]\s*S?\d+)*|\d+(?:\s*[,;/]\s*\d+)*)\s*[\])]/gi;
const BARE_S_MARKER_RE = /\s*\bS\d+\b(?=\s*(?:[,.;:!?)]|$))/g;

export function detectSourcesModeFromPrompt(text: string): PresentationSourcesMode | undefined {
  if (!text || !text.trim()) return undefined;
  if (WITHOUT_SOURCES_RE.test(text)) return 'without_sources';
  if (WITH_SOURCES_RE.test(text)) return 'with_sources';
  return undefined;
}

export function isValidHttpUrl(url: unknown): url is string {
  return typeof url === 'string' && URL_RE.test(url.trim());
}

function isEmptyOrSourcesOnlySlide(slide: PresentationSlideSpec): boolean {
  if (slide.layout === 'sources') return true;
  if (!SOURCES_TITLE_RE.test((slide.title ?? '').trim())) return false;
  const textPool = [
    slide.subtitle,
    slide.content,
    slide.takeaway,
    ...(slide.bullets ?? []),
    ...(slide.cards?.map((c) => `${c.title} ${c.body}`) ?? []),
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((s) => s.replace(/https?:\/\/\S+/gi, '').replace(SOURCE_MARKER_BLOCK_RE, '').trim())
    .filter(Boolean);
  return textPool.length === 0;
}

function cleanSpacing(text: string): string {
  return text.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

function mapSlideTextFields(slide: PresentationSlideSpec, transform: (s: string) => string): void {
  const strKeys = ['title', 'subtitle', 'content', 'kicker', 'footerLabel', 'leftTitle', 'rightTitle', 'takeaway', 'quoteText', 'quoteAuthor', 'quoteRole', 'imageCaption', 'insightTitle'] as const;
  for (const key of strKeys) {
    if (typeof slide[key] === 'string') slide[key] = transform(slide[key]!);
  }
  const arrKeys = ['bullets', 'leftBullets', 'rightBullets', 'highlights', 'badges', 'insightPoints'] as const;
  for (const key of arrKeys) {
    if (Array.isArray(slide[key])) slide[key] = slide[key]!.map((item) => (typeof item === 'string' ? transform(item) : item));
  }
  if (Array.isArray(slide.cards)) {
    slide.cards = slide.cards.map((c) => ({
      ...c,
      title: typeof c.title === 'string' ? transform(c.title) : c.title,
      body: typeof c.body === 'string' ? transform(c.body) : c.body,
    }));
  }
  if (Array.isArray(slide.columns)) {
    slide.columns = slide.columns.map((col) => ({
      ...col,
      heading: typeof col.heading === 'string' ? transform(col.heading) : col.heading,
      subtitle: typeof col.subtitle === 'string' ? transform(col.subtitle) : col.subtitle,
      points: Array.isArray(col.points) ? col.points.map((p) => (typeof p === 'string' ? transform(p) : p)) : col.points,
    }));
  }
  if (Array.isArray(slide.steps)) {
    slide.steps = slide.steps.map((st) => ({
      ...st,
      phase: typeof st.phase === 'string' ? transform(st.phase) : st.phase,
      title: typeof st.title === 'string' ? transform(st.title) : st.title,
      detail: typeof st.detail === 'string' ? transform(st.detail) : st.detail,
    }));
  }
  if (Array.isArray(slide.stats)) {
    slide.stats = slide.stats.map((st) => ({
      ...st,
      label: typeof st.label === 'string' ? transform(st.label) : st.label,
      detail: typeof st.detail === 'string' ? transform(st.detail) : st.detail,
    }));
  }
}

export function stripSourceMarkers(text: string): string {
  return cleanSpacing(text.replace(SOURCE_MARKER_BLOCK_RE, '').replace(BARE_S_MARKER_RE, ''));
}

function collectValidSources(spec: PresentationSpec, errors: string[]): PresentationSourceEntry[] {
  const slideSources = spec.slides.flatMap((s) => (Array.isArray(s.sources) ? s.sources : []));
  const combined = [...(Array.isArray(spec.sources) ? spec.sources : []), ...slideSources];
  const seenUrls = new Set<string>();
  const valid: PresentationSourceEntry[] = [];

  combined.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    const url = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!title || !isValidHttpUrl(url)) {
      errors.push(`Source ${idx + 1}: requires a non-empty title and valid http(s) URL (received "${url || '(empty)'}").`);
      return;
    }
    const key = url.toLowerCase();
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    valid.push({
      id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `S${valid.length + 1}`,
      title,
      url,
      ...(typeof entry.publisher === 'string' && entry.publisher.trim() ? { publisher: entry.publisher.trim() } : {}),
      ...(typeof entry.note === 'string' && entry.note.trim() ? { note: entry.note.trim() } : {}),
    });
  });

  return valid;
}

function resolveRefTokens(rawInner: string, idLookup: Map<string, PresentationSourceEntry>): PresentationSourceEntry[] {
  const found: PresentationSourceEntry[] = [];
  const parts = rawInner.split(/[,;/\s]+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const upper = part.toUpperCase();
    const candidate = idLookup.get(upper) ?? idLookup.get(`S${upper}`);
    if (candidate && !found.includes(candidate)) found.push(candidate);
  }
  return found;
}

export function normalizePresentationSources(
  spec: PresentationSpec,
  requirements: PresentationRequirementsContract | undefined,
  warnings: string[],
): { errors: string[]; mode: PresentationSourcesMode } {
  const errors: string[] = [];
  const hasExplicitSources = (Array.isArray(spec.sources) && spec.sources.length > 0)
    || spec.slides.some((s) => s.layout === 'sources' || (Array.isArray(s.sources) && s.sources.length > 0));
  const mode: PresentationSourcesMode =
    requirements?.sourcesMode ?? spec.sourcesMode ?? (hasExplicitSources ? 'with_sources' : 'without_sources');
  spec.sourcesMode = mode;

  if (mode === 'without_sources') {
    const beforeCount = spec.slides.length;
    spec.slides = spec.slides.filter((slide) => !isEmptyOrSourcesOnlySlide(slide));
    if (spec.slides.length < beforeCount) {
      warnings.push(`Removed ${beforeCount - spec.slides.length} empty/sources slide(s) because sourcesMode is "without_sources".`);
    }
    for (const slide of spec.slides) {
      delete slide.sources;
      mapSlideTextFields(slide, stripSourceMarkers);
    }
    delete spec.sources;
    return { errors, mode };
  }

  // Mode A: with_sources
  const validSources = collectValidSources(spec, errors);
  const idLookup = new Map<string, PresentationSourceEntry>();
  validSources.forEach((entry, idx) => {
    idLookup.set((entry.id ?? `S${idx + 1}`).toUpperCase(), entry);
    idLookup.set(`S${idx + 1}`, entry);
    idLookup.set(String(idx + 1), entry);
  });

  const orderedNumbers = new Map<string, number>();
  const orderedEntries: PresentationSourceEntry[] = [];
  const assignNumber = (entry: PresentationSourceEntry): number => {
    const key = entry.url.toLowerCase();
    const existing = orderedNumbers.get(key);
    if (existing !== undefined) return existing;
    const next = orderedEntries.length + 1;
    orderedNumbers.set(key, next);
    orderedEntries.push({ ...entry, id: String(next) });
    return next;
  };

  for (const slide of spec.slides) {
    if (slide.layout === 'sources') continue;
    mapSlideTextFields(slide, (text) =>
      cleanSpacing(text.replace(SOURCE_MARKER_BLOCK_RE, (match: string) => {
        const openIdx = match.search(/[\[(]/);
        const closeIdx = Math.max(match.lastIndexOf(']'), match.lastIndexOf(')'));
        const inner = openIdx >= 0 && closeIdx > openIdx ? match.slice(openIdx + 1, closeIdx) : '';
        const refs = resolveRefTokens(inner, idLookup);
        if (refs.length === 0) return '';
        const nums = [...new Set(refs.map(assignNumber))].sort((a, b) => a - b);
        return ` ${nums.map((n) => `[${n}]`).join('')}`;
      })),
    );
  }

  // Append any remaining valid sources not explicitly cited inline
  for (const entry of validSources) assignNumber(entry);

  spec.sources = orderedEntries;
  const existingSourcesIdx = spec.slides.findIndex((s) => s.layout === 'sources');
  if (orderedEntries.length > 0) {
    const isPolish = (requirements?.requestedLanguage ?? spec.plan?.language ?? 'pl').toLowerCase().startsWith('pl');
    const sourcesSlide: PresentationSlideSpec = {
      layout: 'sources',
      kicker: isPolish ? 'BIBLIOGRAFIA' : 'REFERENCES',
      title: isPolish ? 'Źródła i przypisy' : 'Sources & References',
      subtitle: isPolish
        ? `Zweryfikowane źródła odpowiadające numeracji [1]–[${orderedEntries.length}] w prezentacji.`
        : `Verified references matching citations [1]–[${orderedEntries.length}] in this presentation.`,
      sources: orderedEntries,
    };
    if (existingSourcesIdx >= 0) {
      spec.slides[existingSourcesIdx] = { ...spec.slides[existingSourcesIdx], ...sourcesSlide };
    } else if (requirements?.requestedSlideCount === undefined || spec.slides.length < requirements.requestedSlideCount) {
      spec.slides.push(sourcesSlide);
    }
  } else if (existingSourcesIdx >= 0) {
    spec.slides.splice(existingSourcesIdx, 1);
    warnings.push('Removed empty sources slide because no valid sources were provided.');
  }

  return { errors, mode };
}
