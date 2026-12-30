import { downgradeUngroundedStatistics } from './presentationGrounding.ts';
import { isHardcodedAuthorName } from './presentationInfographicRepair.ts';
import { normalizePresentationSlides } from './presentationNormalizer.ts';
import { ensureImageTextDefaults, ensurePresentationTitle } from './presentationSlideDefaults.ts';
import { isValidHttpUrl, normalizePresentationSources } from './presentationSources.ts';
import type { PresentationRequirementsContract } from './presentationRequirements.ts';
export { buildPresentationDirective, isPresentationRequest } from './presentationDirective.ts';
import {
  ALL_SLIDE_LAYOUTS,
  PRESENTATION_THEMES,
  type PresentationPalette,
  type PresentationSpec,
  type PresentationValidationResult,
  type SlideLayoutType,
} from './presentationTypes.ts';

const VALID_LAYOUT_SET = new Set<string>(ALL_SLIDE_LAYOUTS);
const PLACEHOLDER_RE = /^(?:column\s*\d+|title|subtitle|lorem ipsum|option [ab]|opcja\s*\d+|aspekt\s*[ab]|zakres\s*[ab]|kluczowy punkt\s*\d+|element\s*\d+|punkt\s*\d+|key context|strategic impact|core takeaways|key insights|point|pillar \d+|phase \d+|milestone|step \d+|metric)$/i;

function usable(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !PLACEHOLDER_RE.test(value.trim());
}

function parseHexColor(hex: string): [number, number, number] | null {
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const chan = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

export function contrastRatio(hexA: string, hexB: string): number | null {
  const a = parseHexColor(hexA);
  const b = parseHexColor(hexB);
  if (!a || !b) return null;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function resolvePalette(spec: PresentationSpec): PresentationPalette {
  const base = PRESENTATION_THEMES[spec.theme ?? 'executive_navy'] ?? PRESENTATION_THEMES.executive_navy;
  return {
    ...base,
    ...(spec.customPalette ?? {}),
  };
}

export function validatePresentationSpec(
  spec: PresentationSpec,
  requirements?: PresentationRequirementsContract,
): PresentationValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Deep clone to enforce PII author stripping safely without mutating caller input
  const sanitized: PresentationSpec = JSON.parse(JSON.stringify(spec ?? {})) as PresentationSpec;

  if (!sanitized || typeof sanitized !== 'object') {
    return { valid: false, errors: ['Presentation spec must be a valid JSON object.'], warnings: [], sanitizedSpec: sanitized, distinctLayouts: [] };
  }
  ensurePresentationTitle(sanitized, warnings, errors);
  if (!sanitized.plan || typeof sanitized.plan !== 'object') {
    errors.push('Presentation "plan" (topic, coreThesis) is required before building slides.');
  } else {
    if (!usable(sanitized.plan.topic)) errors.push('Presentation plan.topic must be non-empty, specific content.');
    if (!usable(sanitized.plan.coreThesis)) errors.push('Presentation plan.coreThesis must be non-empty, specific content.');
  }

  if (sanitized.explicitAuthorRequested !== true) {
    if (sanitized.author) warnings.push(isHardcodedAuthorName(sanitized.author) ? 'Stripped hardcoded author "NEXUS Orchestrator".' : 'Stripped "author" metadata because explicitAuthorRequested is not true (PII privacy rule).');
    delete sanitized.author;
  } else if (isHardcodedAuthorName(sanitized.author)) {
    warnings.push('Stripped hardcoded author "NEXUS Orchestrator".');
    delete sanitized.author;
  }
  if (!Array.isArray(sanitized.slides) || sanitized.slides.length === 0) {
    errors.push('Presentation must contain at least 1 slide in "slides".');
    return { valid: false, errors, warnings, sanitizedSpec: sanitized, distinctLayouts: [] };
  }
  const layoutSet = new Set<SlideLayoutType>();
  normalizePresentationSlides(sanitized.slides, warnings, sanitized.title, requirements?.requestedLanguage ?? sanitized.plan?.language);
  const sourceResult = normalizePresentationSources(sanitized, requirements, warnings);
  if (sourceResult.errors.length > 0) errors.push(...sourceResult.errors);

  if (requirements?.groundingContext !== undefined) {
    const grounding = downgradeUngroundedStatistics(sanitized, requirements.groundingContext, requirements.requestedTopic);
    sanitized.slides = grounding.slides;
    warnings.push(...grounding.downgradedSlides.map((slide) => `Slide ${slide}: unsupported statistics were converted to qualitative cards; unverified numeric values were omitted.`));
    errors.push(...grounding.errors);
  }

  // Sync plan.slideOutline with normalized slides (e.g. after auto-appended/removed sources slide)
  if (Array.isArray(sanitized.plan?.slideOutline) && sanitized.plan.slideOutline.length !== sanitized.slides.length) {
    const prevOutline = sanitized.plan.slideOutline;
    const prevCount = prevOutline.length;
    sanitized.plan.slideOutline = sanitized.slides.map((s, idx) => {
      const prev = prevOutline[idx];
      return {
        slideNumber: idx + 1,
        layout: s.layout,
        purpose: prev?.layout === s.layout && prev.purpose ? prev.purpose : (s.kicker || s.title || `Slide ${idx + 1}`),
        keyMessage: prev?.layout === s.layout && prev.keyMessage ? prev.keyMessage : (s.title || `Slide ${idx + 1}`),
      };
    });
    warnings.push(`Synchronized plan.slideOutline (${prevCount} -> ${sanitized.slides.length}) to match normalized spec.slides.`);
  }
  if (requirements?.requestedSlideCount !== undefined && sanitized.slides.length !== requirements.requestedSlideCount) {
    errors.push(
      `Slide count mismatch: requested exactly ${requirements.requestedSlideCount} slides, but spec contains ${sanitized.slides.length}. ` +
      'Do NOT truncate or substitute a default slide count.',
    );
  }

  sanitized.slides.forEach((slide, idx) => {
    const num = idx + 1;
    if (!slide || typeof slide !== 'object') {
      errors.push(`Slide ${num}: must be an object.`);
      return;
    }
    if (!VALID_LAYOUT_SET.has(slide.layout)) {
      errors.push(`Slide ${num}: unsupported layout "${String(slide.layout)}". Allowed: ${ALL_SLIDE_LAYOUTS.join(', ')}.`);
    } else {
      layoutSet.add(slide.layout);
    }
    if (!usable(slide.title)) {
      errors.push(`Slide ${num}: "title" is required.`);
    } else if (slide.title.trim().length > 95) {
      warnings.push(`Slide ${num}: title is ${slide.title.trim().length} chars (recommended <= 85 chars for visual hierarchy).`);
    }

    const requireText = (value: unknown, field: string) => {
      if (!usable(value)) errors.push(`Slide ${num}: ${field} must contain specific, non-placeholder content.`);
    };
    if (slide.layout === 'hero') {
      if (!usable(slide.subtitle) && !usable(slide.content) && !usable(sanitized.plan?.coreThesis)) errors.push(`Slide ${num}: hero requires subtitle, content, or a specific plan.coreThesis.`);
      if ((slide.bullets?.length ?? 0) + (slide.badges?.length ?? 0) + (slide.highlights?.length ?? 0) < 1) warnings.push(`Slide ${num}: hero has no supporting highlights or badges.`);
      if ((slide.badges?.length ?? 0) + (slide.highlights?.length ?? 0) > 4) errors.push(`Slide ${num}: hero supports at most 4 badges/highlights.`);
    }
    if (slide.layout === 'split') {
      requireText(slide.leftTitle, 'leftTitle'); requireText(slide.rightTitle, 'rightTitle');
      if (!slide.leftBullets?.length || !slide.rightBullets?.length) errors.push(`Slide ${num}: split requires non-empty leftBullets and rightBullets.`);
    }
    if (slide.layout === 'image_text') {
      ensureImageTextDefaults(slide, num, usable, warnings);
      requireText(slide.rightTitle, 'rightTitle');
      if (!(slide.bullets?.length || slide.rightBullets?.length)) errors.push(`Slide ${num}: image_text requires bullets or rightBullets.`);
    }
    if (slide.layout === 'comparison' && Array.isArray(slide.columns)) {
      if (slide.columns.length > 3) errors.push(`Slide ${num}: comparison supports at most 3 columns.`);
      slide.columns.forEach((column, ci) => {
        requireText(column.heading, `columns[${ci}].heading`);
        if (!Array.isArray(column.points) || column.points.length === 0) errors.push(`Slide ${num}: column ${ci + 1} requires at least one point.`);
      });
    }
    if ((slide.layout === 'timeline' || slide.layout === 'process_diagram') && Array.isArray(slide.steps)) {
      if (slide.steps.length > 5) errors.push(`Slide ${num}: ${slide.layout} supports at most 5 steps.`);
      slide.steps.forEach((step, si) => { requireText(step.title, `steps[${si}].title`); requireText(step.detail, `steps[${si}].detail`); });
    }
    if (slide.layout === 'cards' && (!Array.isArray(slide.cards) || slide.cards.length < 1)) errors.push(`Slide ${num}: cards requires at least one card.`);
    if (slide.layout === 'cards' && (slide.cards?.length ?? 0) > 4) errors.push(`Slide ${num}: cards supports at most 4 cards.`);
    if (slide.layout === 'infographic' && (!Array.isArray(slide.cards) || slide.cards.length < 2)) errors.push(`Slide ${num}: infographic requires at least 2 cards/pillars.`);
    if (slide.layout === 'infographic' && (slide.cards?.length ?? 0) > 6) errors.push(`Slide ${num}: infographic supports at most 6 cards/pillars.`);
    if (slide.layout === 'conclusion' && !(slide.cards?.length || slide.bullets?.length)) errors.push(`Slide ${num}: conclusion requires cards or bullets.`);
    if (slide.layout === 'statistics' && (slide.stats?.length ?? 0) > 4) errors.push(`Slide ${num}: statistics supports at most 4 items.`);
    if (slide.layout === 'chart' && slide.chart && Array.isArray(slide.chart.labels) && slide.chart.labels.length > 0) {
      const labels = slide.chart.labels;
      if (labels.some((label) => !usable(label))) {
        errors.push(`Slide ${num}: chart.labels must contain specific, non-placeholder strings.`);
      }
      const valueSets = Array.isArray(slide.chart.values)
        ? [slide.chart.values]
        : Array.isArray(slide.chart.series)
          ? slide.chart.series.map((series) => (Array.isArray(series?.values) ? series.values : []))
          : [];
      if (valueSets.length === 0 || valueSets.some((vals) => vals.length !== labels.length)) {
        errors.push(`Slide ${num}: chart requires values/series matching every chart label.`);
      }
      if ((slide.chart.type ?? '').toLowerCase() === 'donut') {
        const flat = valueSets.flat().map(Number);
        if (flat.some((v) => !Number.isFinite(v) || v < 0)) {
          errors.push(`Slide ${num}: donut chart values must be non-negative numbers.`);
        } else if (flat.reduce((sum, v) => sum + v, 0) <= 0) {
          errors.push(`Slide ${num}: donut chart values must sum to a positive number.`);
        }
      }
      if (valueSets.some((vals) => vals.some((v) => typeof v !== 'number' || !Number.isFinite(v)))) {
        errors.push(`Slide ${num}: chart values must be finite numbers.`);
      }
    }
    if (['cards', 'infographic', 'conclusion'].includes(slide.layout) && slide.cards) {
      slide.cards.forEach((card, ci) => { requireText(card.title, `cards[${ci}].title`); requireText(card.body, `cards[${ci}].body`); });
    }
    if (slide.layout === 'statistics' && slide.stats) {
      slide.stats.forEach((stat, si) => { requireText(stat.value, `stats[${si}].value`); requireText(stat.label, `stats[${si}].label`); });
    }
    if (slide.layout === 'quote') requireText(slide.quoteText, 'quoteText');
    if (slide.layout === 'sources') {
      const validSrcs = (slide.sources ?? []).filter((s) => s && s.title?.trim() && isValidHttpUrl(s.url));
      if (validSrcs.length === 0 && !(slide.bullets?.length)) {
        errors.push(`Slide ${num}: "sources" layout requires at least 1 valid source entry with http(s) URL.`);
      }
    }

    // Text density guardrails
    const bulletLists = [slide.bullets, slide.leftBullets, slide.rightBullets, slide.insightPoints].filter(
      (arr): arr is string[] => Array.isArray(arr),
    );
    for (const list of bulletLists) {
      if (list.length > 6) {
        warnings.push(`Slide ${num}: contains ${list.length} bullets in a single zone (recommended <= 5 to avoid clutter).`);
      }
      for (const b of list) {
        if (typeof b === 'string' && b.length > 160) {
          warnings.push(`Slide ${num}: bullet exceeds 160 chars; shorten for better scannability.`);
        }
      }
    }

    if (slide.layout === 'chart' && (!slide.chart || !Array.isArray(slide.chart.labels) || slide.chart.labels.length === 0)) errors.push(`Slide ${num}: "chart" layout requires chart.labels.`);
    if (slide.layout === 'statistics' && (!Array.isArray(slide.stats) || slide.stats.length === 0)) errors.push(`Slide ${num}: "statistics" layout requires at least 1 item in stats.`);
    if (slide.layout === 'comparison' && (!Array.isArray(slide.columns) || slide.columns.length < 2)) errors.push(`Slide ${num}: "comparison" layout requires at least 2 columns.`);
    if ((slide.layout === 'timeline' || slide.layout === 'process_diagram') && (!Array.isArray(slide.steps) || slide.steps.length < 2)) errors.push(`Slide ${num}: "${slide.layout}" layout requires at least 2 steps.`);
    if (slide.layout === 'quote' && !slide.quoteText?.trim()) errors.push(`Slide ${num}: "quote" layout requires quoteText.`);
  });
  const distinctLayouts = [...layoutSet];
  if (sanitized.slides.length >= 4 && distinctLayouts.length < 3) {
    errors.push(`Insufficient layout diversity: ${sanitized.slides.length} slides use only ${distinctLayouts.length} layout(s) (${distinctLayouts.join(', ')}). Use at least 3 distinct layouts.`);
  }
  const layoutCounts = new Map<SlideLayoutType, number>();
  for (const s of sanitized.slides) {
    if (s && VALID_LAYOUT_SET.has(s.layout)) layoutCounts.set(s.layout, (layoutCounts.get(s.layout) ?? 0) + 1);
  }
  const cardsCount = layoutCounts.get('cards') ?? 0;
  if (sanitized.slides.length >= 10) {
    const maxAllowed = sanitized.slides.length <= 15
      ? Math.max(3, Math.floor(sanitized.slides.length * 0.35))
      : Math.ceil(sanitized.slides.length * 0.4);
    for (const [layout, count] of layoutCounts.entries()) {
      if (count > maxAllowed) {
        errors.push(`Layout diversity error: "${layout}" dominates ${count}/${sanitized.slides.length} slides (max ${maxAllowed}). Vary with timeline, comparison, statistics, process_diagram, split, or chart.`);
      }
    }
    if (cardsCount > 3) warnings.push(`High repetition of "cards" layout (${cardsCount}/${sanitized.slides.length} slides). Vary with timeline, comparison, statistics, process_diagram, split, or chart.`);
  }
  let consecCards = 0;
  for (let i = 0; i < sanitized.slides.length; i++) {
    consecCards = sanitized.slides[i]?.layout === 'cards' ? consecCards + 1 : 0;
    if (consecCards >= 3) {
      errors.push(
        `Layout diversity error: slide ${i + 1} creates ${consecCards} consecutive "cards" slides. Separate with timeline, comparison, statistics, process_diagram, split, or chart.`,
      );
      break;
    }
  }

  // WCAG contrast verification for primary text on background and surface
  const palette = resolvePalette(sanitized);
  const bgContrast = contrastRatio(palette.textPrimary, palette.bg);
  if (bgContrast !== null && bgContrast < 4.5) {
    errors.push(`Low contrast ratio (${bgContrast.toFixed(2)}:1) between textPrimary (${palette.textPrimary}) and bg (${palette.bg}). Minimum is 4.5:1.`);
  }
  const surfaceContrast = contrastRatio(palette.textPrimary, palette.surface);
  if (surfaceContrast !== null && surfaceContrast < 4.5) {
    errors.push(`Low contrast ratio (${surfaceContrast.toFixed(2)}:1) between textPrimary (${palette.textPrimary}) and surface (${palette.surface}). Minimum is 4.5:1.`);
  }

  // Default effects config
  if (!sanitized.effects) {
    sanitized.effects = {
      enabled: true,
      transition: 'fade',
      transitionDurationSec: 0.45,
      entranceAnimations: 'subtle',
    };
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    sanitizedSpec: sanitized,
    distinctLayouts,
  };
}
