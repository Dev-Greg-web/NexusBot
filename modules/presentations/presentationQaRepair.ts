import { createHash } from 'node:crypto';
import type { PresentationInspectResult, PresentationSlideSpec, PresentationSpec } from './presentationTypes.ts';

export const MAX_QA_REPAIR_ATTEMPTS = 2;
export const QA_REPAIR_TIME_BUDGET_MS = 60_000;

const REPAIRABLE_QA_CODES = new Set([
  'TEXT_OVERFLOW',
  'EFFECTIVE_TEXT_OVERLAP',
  'TEXT_OVERLAP',
  'OUT_OF_BOUNDS',
]);

export function hashPresentationPayload(payload: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function hasRepairableQaErrors(qaResult: PresentationInspectResult): boolean {
  const errors = (qaResult.issues ?? []).filter((i) => i.severity === 'error');
  return errors.length > 0 && errors.every((i) => REPAIRABLE_QA_CODES.has(i.code));
}

function condenseText(raw: string, maxChars: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const budget = Math.max(1, maxChars - 1);
  // Prefer clean sentence/clause boundary without dropping core meaning mid-word
  const window = clean.slice(0, budget);
  const sentenceEnd = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
  if (sentenceEnd >= Math.floor(budget * 0.55)) {
    return window.slice(0, sentenceEnd + 1).trim();
  }
  const clauseEnd = Math.max(window.lastIndexOf('; '), window.lastIndexOf(', '), window.lastIndexOf(' — '));
  if (clauseEnd >= Math.floor(budget * 0.60)) {
    return `${window.slice(0, clauseEnd).trim()}…`;
  }
  const wordEnd = window.lastIndexOf(' ');
  return `${(wordEnd >= Math.floor(budget * 0.65) ? window.slice(0, wordEnd) : window).trim()}…`;
}

function repairSingleSlide(slide: PresentationSlideSpec, attempt: number, changes: string[], num: number): boolean {
  let changed = false;
  const tightFactor = attempt >= 2 ? 0.78 : 1.0;

  // Step 1: On hero slides, move overflowing subtitle clause into content before condensing
  if (slide.layout === 'hero') {
    const sub = (slide.subtitle ?? '').trim();
    const cont = (slide.content ?? '').trim();
    if (sub.length > Math.round(130 * tightFactor)) {
      const sep = sub.indexOf(' — ');
      if (sep > 15 && attempt === 1) {
        slide.subtitle = sub.slice(0, sep).trim();
        slide.content = cont ? `${sub.slice(sep + 3).trim()} ${cont}`.trim() : sub.slice(sep + 3).trim();
        changes.push(`Slide ${num}: moved hero subtitle clause into content.`);
        changed = true;
      } else {
        slide.subtitle = condenseText(sub, Math.round(125 * tightFactor));
        changes.push(`Slide ${num}: condensed hero subtitle to fit available height.`);
        changed = true;
      }
    }
    if ((slide.content ?? '').trim().length > Math.round(210 * tightFactor)) {
      slide.content = condenseText(slide.content ?? '', Math.round(200 * tightFactor));
      changes.push(`Slide ${num}: condensed hero content to fit above badges.`);
      changed = true;
    }
    return changed;
  }

  // Step 2: Comparison headings, subtitles, and bullet points
  if (slide.layout === 'comparison' && Array.isArray(slide.columns)) {
    const maxHead = Math.round((slide.columns.length >= 3 ? 40 : 52) * tightFactor);
    const maxSub = Math.round((slide.columns.length >= 3 ? 50 : 68) * tightFactor);
    const maxPt = Math.round((slide.columns.length >= 3 ? 95 : 125) * tightFactor);
    for (const col of slide.columns) {
      if ((col.heading ?? '').length > maxHead) {
        col.heading = condenseText(col.heading, maxHead);
        changes.push(`Slide ${num}: condensed comparison column heading.`);
        changed = true;
      }
      if (col.subtitle && col.subtitle.length > maxSub) {
        col.subtitle = condenseText(col.subtitle, maxSub);
        changes.push(`Slide ${num}: condensed comparison column subtitle.`);
        changed = true;
      }
      if (Array.isArray(col.points)) {
        col.points = col.points.map((p) => {
          if (p.length <= maxPt) return p;
          changed = true;
          return condenseText(p, maxPt);
        });
      }
    }
    return changed;
  }

  // Step 3: Dense cards
  if (slide.layout === 'cards' && Array.isArray(slide.cards)) {
    const maxTitle = Math.round((slide.cards.length >= 4 ? 46 : 58) * tightFactor);
    const maxBody = Math.round((slide.cards.length >= 4 ? 155 : 220) * tightFactor);
    for (const c of slide.cards) {
      if ((c.title ?? '').length > maxTitle) {
        c.title = condenseText(c.title, maxTitle);
        changed = true;
      }
      if ((c.body ?? '').length > maxBody) {
        c.body = condenseText(c.body, maxBody);
        changed = true;
      }
    }
    if (changed) changes.push(`Slide ${num}: condensed card text for legibility and fit.`);
    return changed;
  }

  // Step 4: Timeline / process diagram
  if ((slide.layout === 'timeline' || slide.layout === 'process_diagram') && Array.isArray(slide.steps)) {
    const maxTitle = Math.round(40 * tightFactor);
    const maxDetail = Math.round(115 * tightFactor);
    for (const st of slide.steps) {
      if ((st.title ?? '').length > maxTitle) {
        st.title = condenseText(st.title, maxTitle);
        changed = true;
      }
      if ((st.detail ?? '').length > maxDetail) {
        st.detail = condenseText(st.detail, maxDetail);
        changed = true;
      }
    }
    if (changed) changes.push(`Slide ${num}: condensed ${slide.layout} step text.`);
    return changed;
  }

  // Step 5: Split / infographic / conclusion generic safe condensation
  if (slide.layout === 'split') {
    const maxBul = Math.round(135 * tightFactor);
    if (Array.isArray(slide.leftBullets)) {
      slide.leftBullets = slide.leftBullets.map((b) => (b.length > maxBul ? ((changed = true), condenseText(b, maxBul)) : b));
    }
    if (Array.isArray(slide.rightBullets)) {
      slide.rightBullets = slide.rightBullets.map((b) => (b.length > maxBul ? ((changed = true), condenseText(b, maxBul)) : b));
    }
    if (changed) changes.push(`Slide ${num}: condensed split bullet text.`);
    return changed;
  }

  if (slide.layout === 'infographic' && Array.isArray(slide.cards)) {
    const maxBody = Math.round(110 * tightFactor);
    for (const c of slide.cards) {
      if ((c.body ?? '').length > maxBody) {
        c.body = condenseText(c.body, maxBody);
        changed = true;
      }
    }
    if (changed) changes.push(`Slide ${num}: condensed infographic legend text.`);
    return changed;
  }

  if (slide.layout === 'conclusion') {
    const maxSub = Math.round(115 * tightFactor);
    if (slide.subtitle && slide.subtitle.length > maxSub) {
      slide.subtitle = condenseText(slide.subtitle, maxSub);
      changed = true;
    }
    if (Array.isArray(slide.cards)) {
      const maxBody = Math.round(145 * tightFactor);
      for (const c of slide.cards) {
        if ((c.body ?? '').length > maxBody) {
          c.body = condenseText(c.body, maxBody);
          changed = true;
        }
      }
    }
    if (changed) changes.push(`Slide ${num}: condensed conclusion text.`);
    return changed;
  }

  return false;
}

export function repairSpecFromContentQaIssues(
  inputPayload: Record<string, unknown>,
  qaResult: PresentationInspectResult,
  attempt: number,
): { payload: Record<string, unknown>; changed: boolean; hash: string; repairsApplied: string[] } {
  const payload = JSON.parse(JSON.stringify(inputPayload)) as Record<string, unknown>;
  const repairsApplied: string[] = [];
  const offendingSlides = new Set<number>(
    (qaResult.issues ?? [])
      .filter((i) => i.severity === 'error' && REPAIRABLE_QA_CODES.has(i.code) && i.slide >= 1)
      .map((i) => i.slide),
  );

  const slides = Array.isArray(payload.slides) ? (payload.slides as PresentationSlideSpec[]) : [];
  let changed = false;
  for (const num of offendingSlides) {
    const slide = slides[num - 1];
    if (!slide) continue;
    // Never touch effects/transitions on the spec
    if (repairSingleSlide(slide, attempt, repairsApplied, num)) {
      changed = true;
    }
  }

  // Explicitly ensure spec.effects stays intact
  const origEffects = (inputPayload as Partial<PresentationSpec>).effects;
  if (origEffects !== undefined) {
    payload.effects = JSON.parse(JSON.stringify(origEffects));
  }

  return {
    payload,
    changed,
    hash: hashPresentationPayload(payload),
    repairsApplied,
  };
}
