import { normalizeCardIcon } from './presentationIconNormalizer.ts';

export const PLACEHOLDER_RE = /^(?:column\s*\d+|title|subtitle|lorem ipsum|option [ab]|opcja\s*\d+|aspekt\s*[ab]|zakres\s*[ab]|kluczowy punkt\s*\d+|element\s*\d+|punkt\s*\d+|key context|strategic impact|core takeaways|key insights|point|pillar \d+|phase \d+|milestone|step \d+|metric)$/i;

export function isPlainObject(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function isNonEmptyString(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
export function isUsableText(value: unknown): value is string { return isNonEmptyString(value) && !PLACEHOLDER_RE.test(value.trim()); }

export function warnAndPush(warnings: string[], msg: string): void {
  warnings.push(msg);
  console.warn('[presentation-normalize]', msg);
}

export function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

export function splitIntoBullets(value: unknown): string[] {
  const stripBullet = (s: string) => s.replace(/^\s*[-*•]+\s*/, '').trim();
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? stripBullet(item) : '')).filter(Boolean);
  if (isNonEmptyString(value)) {
    const raw = value.trim();
    const parts = raw.split(/\r?\n+|;+|(?<=[.!?])\s+/).map(stripBullet).filter(Boolean);
    return parts.length > 0 ? parts : [raw];
  }
  return [];
}

export function getFallbackTitle(slide: Record<string, unknown>): string | undefined {
  const found = [slide.title, slide.heading, slide.label, slide.name].find(isUsableText);
  return found ? found.trim() : undefined;
}

export function extractSlideItems(slide: Record<string, unknown>): string[] {
  const items: string[] = [];
  const push = (text: string) => {
    const clean = text.replace(/^\s*[-*•]+\s*/, '').trim();
    if (clean && !items.includes(clean)) items.push(clean);
  };

  for (const key of ['bullets', 'rightBullets', 'leftBullets', 'insightPoints', 'points', 'items', 'badges'] as const) {
    for (const s of splitIntoBullets(slide[key])) push(s);
  }
  if (isNonEmptyString(slide.content)) {
    for (const s of splitIntoBullets(slide.content)) push(s);
  }
  if (Array.isArray(slide.cards)) {
    for (const c of slide.cards) {
      if (isPlainObject(c)) {
        const t = isNonEmptyString(c.title) ? c.title.trim() : '';
        const b = isNonEmptyString(c.body ?? c.description) ? String(c.body ?? c.description).trim() : '';
        if (t && b) push(`${t}: ${b}`);
        else if (b || t) push(b || t);
      } else if (isNonEmptyString(c)) push(c);
    }
  }
  if (Array.isArray(slide.pillars)) {
    for (const p of slide.pillars) {
      if (isPlainObject(p)) {
        const t = isNonEmptyString(p.title ?? p.heading) ? String(p.title ?? p.heading).trim() : '';
        const b = isNonEmptyString(p.body ?? p.description ?? p.detail) ? String(p.body ?? p.description ?? p.detail).trim() : '';
        if (t && b) push(`${t}: ${b}`);
        else if (b || t) push(b || t);
      } else if (isNonEmptyString(p)) push(p);
    }
  }
  if (Array.isArray(slide.steps)) {
    for (const st of slide.steps) {
      if (isPlainObject(st)) {
        const t = isNonEmptyString(st.title) ? st.title.trim() : '';
        const d = isNonEmptyString(st.detail ?? st.description) ? String(st.detail ?? st.description).trim() : '';
        if (t && d) push(`${t}: ${d}`);
        else if (t || d) push(t || d);
      }
    }
  }
  if (Array.isArray(slide.columns)) {
    for (const col of slide.columns) {
      if (isPlainObject(col)) {
        for (const p of splitIntoBullets(col.points)) push(p);
      }
    }
  }
  if (Array.isArray(slide.stats)) {
    for (const st of slide.stats) {
      if (isPlainObject(st) && isNonEmptyString(st.value) && isNonEmptyString(st.label)) {
        push(`${st.value.trim()} — ${st.label.trim()}`);
      }
    }
  }
  if (isNonEmptyString(slide.takeaway)) push(slide.takeaway);
  return items;
}

export function normalizeCardObjects(rawList: unknown, warnings?: string[], num?: number): Array<{ title: string; body: string; badge?: string; icon?: string }> {
  if (!Array.isArray(rawList)) return [];
  const out: Array<{ title: string; body: string; badge?: string; icon?: string }> = [];
  rawList.forEach((entry, ci) => {
    if (isPlainObject(entry)) {
      const bodyRaw = entry.body ?? entry.description ?? entry.detail ?? entry.text;
      const titleRaw = entry.title ?? entry.heading ?? entry.label;
      const card: { title: string; body: string; badge?: string; icon?: string } = { title: typeof titleRaw === 'string' ? titleRaw.trim() : '', body: typeof bodyRaw === 'string' ? bodyRaw.trim() : '' };
      if (isNonEmptyString(entry.badge)) card.badge = entry.badge.trim();
      if (isNonEmptyString(entry.icon)) {
        const res = normalizeCardIcon(entry.icon);
        card.icon = res.icon;
        if (res.mappedFrom && warnings && num) warnAndPush(warnings, `Slide ${num} card #${ci + 1}: mapped icon alias "${res.mappedFrom}" to "${res.icon}".`);
      }
      out.push(card);
    } else if (isUsableText(entry)) {
      const text = entry.trim();
      const colonIdx = text.indexOf(':');
      const left = colonIdx > 2 && colonIdx < 48 ? text.slice(0, colonIdx).trim() : '';
      const right = colonIdx > 2 && colonIdx < 48 ? text.slice(colonIdx + 1).trim() : '';
      if (left && right) {
        out.push({ title: left, body: right });
      } else {
        out.push({ title: '', body: text });
      }
    }
  });
  return out;
}

/**
 * Normalizes layout fields conservatively using only unambiguous explicit source
 * data. Never fabricates placeholder titles/cards, never arbitrarily splits
 * bullets, and never silently downgrades an incomplete layout to another type.
 */
export function autoRepairOrDowngradeSlide(
  slide: Record<string, unknown>,
  _items: string[],
  fallbackTitle: string | undefined,
  num: number,
  warnings: string[],
): void {
  const layout = typeof slide.layout === 'string' ? slide.layout : '';
  if (!isNonEmptyString(slide.title) && fallbackTitle) slide.title = fallbackTitle;

  if (layout === 'infographic' || layout === 'cards') {
    if (Array.isArray(slide.cards)) {
      slide.cards = normalizeCardObjects(slide.cards, warnings, num);
    } else if (Array.isArray(slide.pillars)) {
      slide.cards = normalizeCardObjects(slide.pillars, warnings, num);
      warnAndPush(warnings, `Slide ${num}: mapped "pillars" to "cards" on "${layout}" layout.`);
    }
    return;
  }

  if (layout === 'image_text') {
    if (!isNonEmptyString(slide.rightTitle) && isUsableText(slide.leftTitle)) {
      slide.rightTitle = slide.leftTitle.trim();
      warnAndPush(warnings, `Slide ${num}: mapped "leftTitle" to "rightTitle" on "image_text" layout.`);
    }
    if (slide.rightBullets !== undefined) slide.rightBullets = splitIntoBullets(slide.rightBullets);
    if (slide.bullets !== undefined) slide.bullets = splitIntoBullets(slide.bullets);
    return;
  }

  if (layout === 'conclusion') {
    if (Array.isArray(slide.cards)) slide.cards = normalizeCardObjects(slide.cards, warnings, num);
    if (slide.bullets !== undefined) slide.bullets = splitIntoBullets(slide.bullets);
    return;
  }

  if (layout === 'comparison') {
    const rawCols = Array.isArray(slide.columns) ? slide.columns.filter(isPlainObject) : [];
    if (rawCols.length > 0) {
      slide.columns = rawCols.map((c) => {
        const heading = typeof c.heading === 'string' ? c.heading.trim() : '';
        const points = splitIntoBullets(c.points);
        const col: Record<string, unknown> = { heading, points };
        if (isNonEmptyString(c.subtitle)) col.subtitle = c.subtitle.trim();
        if (typeof c.highlight === 'boolean') col.highlight = c.highlight;
        return col;
      });
      return;
    }
    const leftPoints = splitIntoBullets(slide.leftBullets);
    const rightPoints = splitIntoBullets(slide.rightBullets);
    if (isUsableText(slide.leftTitle) && isUsableText(slide.rightTitle) && leftPoints.length > 0 && rightPoints.length > 0) {
      slide.columns = [
        { heading: slide.leftTitle.trim(), points: leftPoints },
        { heading: slide.rightTitle.trim(), points: rightPoints },
      ];
      warnAndPush(warnings, `Slide ${num}: repaired "comparison" columns from explicit left/right fields.`);
      return;
    }
    // Preserve layout "comparison" so schema validation reports the exact missing columns/headings/points
    // instead of masking an incomplete comparison with placeholders or downgrading to another layout.
    return;
  }

  if (layout === 'split') {
    if (typeof slide.leftTitle === 'string') slide.leftTitle = slide.leftTitle.trim();
    if (typeof slide.rightTitle === 'string') slide.rightTitle = slide.rightTitle.trim();
    if (slide.leftBullets !== undefined) slide.leftBullets = splitIntoBullets(slide.leftBullets);
    if (slide.rightBullets !== undefined) slide.rightBullets = splitIntoBullets(slide.rightBullets);

    const hasCompleteSplit =
      isUsableText(slide.leftTitle) &&
      isUsableText(slide.rightTitle) &&
      toStringList(slide.leftBullets).length > 0 &&
      toStringList(slide.rightBullets).length > 0;

    if (!hasCompleteSplit && Array.isArray(slide.columns) && slide.columns.length === 2) {
      const [colA, colB] = slide.columns;
      if (isPlainObject(colA) && isPlainObject(colB)) {
        const pointsA = splitIntoBullets(colA.points);
        const pointsB = splitIntoBullets(colB.points);
        if (isUsableText(colA.heading) && isUsableText(colB.heading) && pointsA.length > 0 && pointsB.length > 0) {
          slide.leftTitle = colA.heading.trim();
          slide.leftBullets = pointsA;
          slide.rightTitle = colB.heading.trim();
          slide.rightBullets = pointsB;
          warnAndPush(warnings, `Slide ${num}: repaired "split" from explicit 2-column source data.`);
        }
      }
    }
    // Preserve layout "split" so schema/spec validation reports any missing titles or bullet lists.
    return;
  }

  if (layout === 'timeline' || layout === 'process_diagram') {
    if (Array.isArray(slide.steps)) {
      slide.steps = slide.steps.map((s) => {
        if (!isPlainObject(s)) return s;
        const step: Record<string, unknown> = {
          title: typeof s.title === 'string' ? s.title.trim() : '',
          detail: typeof s.detail === 'string'
            ? s.detail.trim()
            : typeof s.description === 'string'
              ? s.description.trim()
              : '',
        };
        if (isNonEmptyString(s.phase)) step.phase = s.phase.trim();
        return step;
      });
    }
    return;
  }

  if (layout === 'statistics') {
    if (Array.isArray(slide.stats)) {
      slide.stats = slide.stats.map((s) => {
        if (!isPlainObject(s)) return s;
        const val = typeof s.value === 'string'
          ? s.value.trim()
          : typeof s.value === 'number' && Number.isFinite(s.value)
            ? String(s.value)
            : '';
        const stat: Record<string, unknown> = {
          value: val,
          label: typeof s.label === 'string' ? s.label.trim() : '',
        };
        if (isNonEmptyString(s.delta)) stat.delta = s.delta.trim();
        if (isNonEmptyString(s.detail)) stat.detail = s.detail.trim();
        return stat;
      });
    }
    return;
  }

  if (layout === 'chart') {
    if (slide.insightPoints !== undefined) slide.insightPoints = splitIntoBullets(slide.insightPoints);
    return;
  }

  if (layout === 'quote') {
    if (typeof slide.quoteText === 'string') slide.quoteText = slide.quoteText.trim();
    return;
  }

  if (layout === 'hero') {
    const badges = toStringList(slide.badges);
    const highlights = toStringList(slide.highlights);
    const total = badges.length + highlights.length;
    if (total > 4) {
      const keptBadges = badges.slice(0, 4);
      const keptHighlights = highlights.slice(0, Math.max(0, 4 - keptBadges.length));
      const overflow = [...badges.slice(keptBadges.length), ...highlights.slice(keptHighlights.length)];
      slide.badges = keptBadges;
      slide.highlights = keptHighlights;
      const targetKey = isNonEmptyString(slide.subtitle) ? 'content' : 'subtitle';
      const existing = isNonEmptyString(slide[targetKey]) ? String(slide[targetKey]).trim() : '';
      slide[targetKey] = existing ? `${existing} • ${overflow.join(', ')}` : overflow.join(', ');
      warnAndPush(warnings, `Slide ${num}: capped hero badges/highlights to 4 and moved ${overflow.length} overflow item(s) to "${targetKey}".`);
    }
  }
}
