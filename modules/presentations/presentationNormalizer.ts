import { repairConclusionKicker, repairInfographicSlide, repairTimelinePhases, stripHardcodedAuthorFromSlide } from './presentationInfographicRepair.ts';
import { normalizeOutlineAndSynthesizeSlides } from './presentationOutlineMapper.ts';
import { ALL_SLIDE_LAYOUTS } from './presentationTypes.ts';
import {
  autoRepairOrDowngradeSlide,
  extractSlideItems,
  getFallbackTitle,
  isNonEmptyString,
  isPlainObject,
  toStringList,
  warnAndPush,
} from './presentationSlideFallback.ts';

export const COMMON_SLIDE_FIELDS = new Set<string>([
  'layout',
  'kicker',
  'title',
  'subtitle',
  'footerLabel',
]);

export const LAYOUT_ALLOWED_FIELDS: Record<string, readonly string[]> = {
  hero: ['content', 'highlights', 'badges'],
  split: ['leftTitle', 'leftBullets', 'rightTitle', 'rightBullets', 'bullets'],
  image_text: ['rightTitle', 'rightBullets', 'bullets', 'imagePath', 'imageCaption'],
  comparison: ['columns'],
  timeline: ['steps'],
  process_diagram: ['steps', 'takeaway'],
  statistics: ['stats', 'takeaway'],
  cards: ['cards'],
  infographic: ['cards', 'centerLabel'],
  chart: ['chart', 'insightTitle', 'insightPoints'],
  quote: ['quoteText', 'quoteAuthor', 'quoteRole'],
  conclusion: ['cards', 'badges', 'bullets', 'takeaway'],
  sources: ['sources', 'bullets'],
};

const TOP_LEVEL_ALLOWED = new Set(['outputPath', 'spec', 'applyEffects']);
const MISPLACED_TOP_LEVEL_SPEC_KEYS = [
  'theme',
  'effects',
  'title',
  'subtitle',
  'speakerNotes',
  'plan',
] as const;

export interface NormalizedPresentationArgs {
  args: Record<string, unknown>;
  warnings: string[];
}

function isNestedSlideWrapper(
  key: string,
  candidate: Record<string, unknown>,
): boolean {
  const allowed = LAYOUT_ALLOWED_FIELDS[key] ?? [];
  if (!allowed.includes(key)) return true;
  // For layouts whose name is also an allowed object-valued data field (e.g. `chart`),
  // unwrap only if it is an actual outer wrapper around the layout data, never when it
  // is the canonical data object itself.
  if (isPlainObject(candidate[key])) return true;
  const hasChartData =
    'labels' in candidate ||
    'values' in candidate ||
    'series' in candidate ||
    'type' in candidate;
  const hasSlideWrapperKeys =
    'insightTitle' in candidate ||
    'insightPoints' in candidate ||
    'subtitle' in candidate ||
    'kicker' in candidate ||
    'footerLabel' in candidate ||
    'layout' in candidate;
  return !hasChartData && hasSlideWrapperKeys;
}

function unwrapNestedLayoutSlide(
  slide: Record<string, unknown>,
  num: number,
  warnings: string[],
): void {
  const currentLayout = isNonEmptyString(slide.layout) ? slide.layout.trim() : '';
  const layoutKeys = Object.keys(LAYOUT_ALLOWED_FIELDS);
  const targetKey =
    currentLayout &&
    currentLayout in LAYOUT_ALLOWED_FIELDS &&
    isPlainObject(slide[currentLayout]) &&
    isNestedSlideWrapper(currentLayout, slide[currentLayout] as Record<string, unknown>)
      ? currentLayout
      : !currentLayout
        ? layoutKeys.find(
            (k) =>
              isPlainObject(slide[k]) &&
              isNestedSlideWrapper(k, slide[k] as Record<string, unknown>),
          )
        : undefined;

  if (!targetKey) return;
  const nested = slide[targetKey] as Record<string, unknown>;
  delete slide[targetKey];
  for (const [k, v] of Object.entries(nested)) {
    if (slide[k] === undefined) slide[k] = v;
  }
  slide.layout = targetKey;
  if (!isNonEmptyString(slide.title)) {
    const fallback = [slide.heading, slide.label, slide.name, nested.heading, nested.label, nested.title].find(isNonEmptyString);
    if (fallback) slide.title = fallback.trim();
  }
  warnAndPush(warnings, `Slide ${num}: unwrapped nested "${targetKey}" object into top-level slide fields.`);
}

/**
 * Normalizes a slide array in-place (on a cloned object):
 * 1. Unwraps nested layout wrapper objects (e.g. `slide.statistics`)
 * 2. Extracts all content BEFORE removing any unsupported field
 * 3. Repairs layout fields or auto-downgrades to `cards`/`conclusion`
 * 4. Strips remaining unknown fields using the final post-downgrade layout.
 */
export function normalizePresentationSlides(
  slides: unknown,
  warnings: string[],
  specTitle?: string,
  language?: string,
): void {
  if (!Array.isArray(slides)) return;

  slides.forEach((rawSlide, idx) => {
    if (!isPlainObject(rawSlide)) return;
    const slide = rawSlide;
    const num = idx + 1;

    unwrapNestedLayoutSlide(slide, num, warnings);
    const fallbackTitle = getFallbackTitle(slide);
    const extractedItems = extractSlideItems(slide);
    const initialLayout = typeof slide.layout === 'string' ? slide.layout : '';

    if ('badge' in slide) {
      if (isNonEmptyString(slide.badge)) {
        const trimmed = slide.badge.trim();
        if (!Array.isArray(slide.badges)) slide.badges = [trimmed];
        else if (!slide.badges.includes(trimmed)) slide.badges.push(trimmed);
        warnAndPush(warnings, `Slide ${num}: mapped singular "badge" to "badges".`);
      }
      delete slide.badge;
    }

    if (initialLayout === 'hero' && 'centerLabel' in slide) {
      const label = slide.centerLabel;
      if (isNonEmptyString(label)) {
        if (!isNonEmptyString(slide.kicker)) slide.kicker = label.trim();
        else if (!isNonEmptyString(slide.subtitle)) slide.subtitle = label.trim();
        warnAndPush(warnings, `Slide ${num}: remapped hero "centerLabel".`);
      }
      delete slide.centerLabel;
    }

    if (initialLayout === 'conclusion') {
      if ('insightPoints' in slide) {
        const pts = toStringList(slide.insightPoints);
        if (pts.length > 0 && toStringList(slide.bullets).length === 0) {
          slide.bullets = pts;
          warnAndPush(warnings, `Slide ${num}: converted "insightPoints" to "bullets" on conclusion layout.`);
        }
        delete slide.insightPoints;
      }
      if ('insightTitle' in slide) {
        if (isNonEmptyString(slide.insightTitle) && !isNonEmptyString(slide.subtitle)) {
          slide.subtitle = slide.insightTitle.trim();
          warnAndPush(warnings, `Slide ${num}: mapped "insightTitle" to "subtitle" on conclusion layout.`);
        }
        delete slide.insightTitle;
      }
    }

    // Preserve infographic insightTitle/insightPoints/takeaway BEFORE any field stripping
    if (initialLayout === 'infographic') {
      repairInfographicSlide(slide, num, warnings);
    }

    // Repair required fields using extracted content, or auto-downgrade layout
    autoRepairOrDowngradeSlide(slide, extractedItems, fallbackTitle, num, warnings);
    repairTimelinePhases(slide, num, warnings, language);
    repairConclusionKicker(slide, num, warnings, language);
    stripHardcodedAuthorFromSlide(slide, specTitle, num, warnings);

    // Safe alias/fallback for unsupported layout names while preserving ALL content
    const rawLayout = typeof slide.layout === 'string' ? slide.layout.trim().toLowerCase() : '';
    if (rawLayout && !(rawLayout in LAYOUT_ALLOWED_FIELDS)) {
      if (['roadmap', 'milestones', 'schedule'].includes(rawLayout) && Array.isArray(slide.steps) && slide.steps.length >= 2) {
        slide.layout = 'timeline';
        warnAndPush(warnings, `Slide ${num}: mapped unsupported layout "${rawLayout}" to "timeline".`);
      } else if (['kpi', 'metrics', 'numbers'].includes(rawLayout) && Array.isArray(slide.stats) && slide.stats.length >= 1) {
        slide.layout = 'statistics';
        warnAndPush(warnings, `Slide ${num}: mapped unsupported layout "${rawLayout}" to "statistics".`);
      } else if (['vs', 'matrix', 'table'].includes(rawLayout) && Array.isArray(slide.columns) && slide.columns.length >= 2) {
        slide.layout = 'comparison';
        warnAndPush(warnings, `Slide ${num}: mapped unsupported layout "${rawLayout}" to "comparison".`);
      } else if (['bibliography', 'references', 'citations'].includes(rawLayout) && Array.isArray(slide.sources) && slide.sources.length >= 1) {
        slide.layout = 'sources';
        warnAndPush(warnings, `Slide ${num}: mapped unsupported layout "${rawLayout}" to "sources".`);
      } else if (extractedItems.length > 0) {
        slide.layout = 'cards';
        slide.cards = extractedItems.slice(0, 4).map((item) => {
          const ci = item.indexOf(':');
          return ci > 2 && ci < 48 ? { title: item.slice(0, ci).trim(), body: item.slice(ci + 1).trim() } : { title: fallbackTitle ?? 'Kluczowy punkt', body: item };
        });
        warnAndPush(warnings, `Slide ${num}: safely converted unsupported layout "${rawLayout}" to "cards" while preserving ${Math.min(4, extractedItems.length)} content item(s).`);
      }
    }

    // Preserve usable content/takeaway into subtitle before stripping unsupported fields on known layouts
    const finalLayoutPre = typeof slide.layout === 'string' ? slide.layout : '';
    const allowedPre = new Set<string>([...COMMON_SLIDE_FIELDS, ...(LAYOUT_ALLOWED_FIELDS[finalLayoutPre] ?? [])]);
    if (finalLayoutPre in LAYOUT_ALLOWED_FIELDS && !isNonEmptyString(slide.subtitle)) {
      for (const keepKey of ['content', 'takeaway'] as const) {
        if (!allowedPre.has(keepKey) && isNonEmptyString(slide[keepKey])) {
          slide.subtitle = String(slide[keepKey]).trim();
          warnAndPush(warnings, `Slide ${num}: preserved "${keepKey}" in "subtitle" on "${finalLayoutPre}" layout.`);
          break;
        }
      }
    }

    // Strip remaining unsupported fields using the FINAL layout
    const finalLayout = typeof slide.layout === 'string' ? slide.layout : '';
    const allowed = new Set<string>([
      ...COMMON_SLIDE_FIELDS,
      ...(LAYOUT_ALLOWED_FIELDS[finalLayout] ?? []),
    ]);
    if (finalLayout in LAYOUT_ALLOWED_FIELDS) {
      for (const field of Object.keys(slide)) {
        if (!allowed.has(field)) {
          warnAndPush(warnings, `Slide ${num}: removed unsupported field "${field}" on "${finalLayout}" layout.`);
          delete slide[field];
        }
      }
    }
  });
}

/**
 * Normalizes top-level `presentation_create` args BEFORE any strict schema
 * validator runs: moves misplaced spec keys (`theme`, `effects`, `title`,
 * `subtitle`, `speakerNotes`, `plan`) into `args.spec`, defaults
 * `applyEffects: true`, strips unknown top-level keys, and normalizes slides.
 */
export function normalizePresentationArgs(
  rawArgs: Record<string, unknown>,
): NormalizedPresentationArgs {
  const warnings: string[] = [];
  const args: Record<string, unknown> = JSON.parse(JSON.stringify(rawArgs ?? {})) as Record<string, unknown>;

  const hasMisplaced = MISPLACED_TOP_LEVEL_SPEC_KEYS.some((key) => args[key] !== undefined);
  if (hasMisplaced) {
    if (!isPlainObject(args.spec)) args.spec = {};
    const spec = args.spec as Record<string, unknown>;
    for (const key of MISPLACED_TOP_LEVEL_SPEC_KEYS) {
      if (args[key] !== undefined) {
        if (spec[key] === undefined) {
          spec[key] = args[key];
          warnAndPush(warnings, `Moved top-level "${key}" into "spec.${key}".`);
        } else {
          warnAndPush(warnings, `Ignored duplicate top-level "${key}" because "spec.${key}" is already set.`);
        }
        delete args[key];
      }
    }
  }

  if (args.applyEffects === undefined) args.applyEffects = true;

  for (const key of Object.keys(args)) {
    if (!TOP_LEVEL_ALLOWED.has(key)) {
      warnAndPush(warnings, `Removed unknown top-level parameter "${key}".`);
      delete args[key];
    }
  }

  if (isPlainObject(args.spec)) {
    const outlineNorm = normalizeOutlineAndSynthesizeSlides(args.spec as Record<string, unknown>, new Set(ALL_SLIDE_LAYOUTS));
    args.spec = outlineNorm.spec;
    if (outlineNorm.synthesizedSlides) warnAndPush(warnings, 'Synthesized "spec.slides" from "spec.plan.slideOutline".');
    if (outlineNorm.sanitizedOutlineFields > 0) warnAndPush(warnings, `Removed ${outlineNorm.sanitizedOutlineFields} unsupported field(s) from "spec.plan.slideOutline".`);
    const spec = args.spec as Record<string, unknown>;
    const rawTitle = isNonEmptyString(spec.title) ? spec.title.trim() : undefined;
    const rawLang = isPlainObject(spec.plan) && isNonEmptyString(spec.plan.language) ? spec.plan.language.trim() : undefined;
    normalizePresentationSlides(spec.slides, warnings, rawTitle, rawLang);
    if (!isNonEmptyString(spec.title)) {
      const planTopic = isPlainObject(spec.plan) && isNonEmptyString(spec.plan.topic) ? spec.plan.topic.trim() : '';
      const firstSlideTitle = Array.isArray(spec.slides) && isPlainObject(spec.slides[0]) && isNonEmptyString(spec.slides[0].title) ? spec.slides[0].title.trim() : '';
      const fromPath = isNonEmptyString(args.outputPath)
        ? String(args.outputPath).split(/[\\/]/).pop()!.replace(/\.pptx$/i, '').replace(/[_-]+/g, ' ').trim()
        : '';
      spec.title = planTopic || firstSlideTitle || fromPath || 'Prezentacja';
      warnAndPush(warnings, `Defaulted missing "spec.title" to "${spec.title}".`);
    }
  }

  return { args, warnings };
}
