import {
  isNonEmptyString,
  isPlainObject,
  isUsableText,
  normalizeCardObjects,
  splitIntoBullets,
  toStringList,
  warnAndPush,
} from './presentationSlideFallback.ts';

const HARDCODED_AUTHOR_RE = /^\s*NEXUS\s+(?:Orchestrator|AI)\s*$/i;
const HARDCODED_AUTHOR_INLINE_RE = /\bNEXUS\s+(?:Orchestrator|AI)\b/gi;

function parsePointToCard(raw: string, fallbackTitle: string): { title: string; body: string } | null {
  const clean = raw.replace(/^\s*[-*•]+\s*/, '').trim();
  if (!isUsableText(clean)) return null;
  const colonIdx = clean.indexOf(':');
  if (colonIdx > 2 && colonIdx < 56) {
    const left = clean.slice(0, colonIdx).trim();
    const right = clean.slice(colonIdx + 1).trim();
    if (isUsableText(left) && isUsableText(right)) {
      return { title: left, body: right };
    }
  }
  return { title: fallbackTitle, body: clean };
}

/**
 * Preserves semantic fields (`insightTitle`, `insightPoints`, `takeaway`) on
 * `infographic` slides BEFORE unknown-field stripping runs. Never fabricates
 * placeholder cards. Falls back to a controlled downgrade to `cards` or `split`
 * when `< 2` valid cards can be assembled from explicit slide content.
 */
export function repairInfographicSlide(
  slide: Record<string, unknown>,
  num: number,
  warnings: string[],
): void {
  if (slide.layout !== 'infographic') return;

  const cards = Array.isArray(slide.cards)
    ? normalizeCardObjects(slide.cards).filter((c) => isUsableText(c.title) || isUsableText(c.body))
    : Array.isArray(slide.pillars)
      ? normalizeCardObjects(slide.pillars).filter((c) => isUsableText(c.title) || isUsableText(c.body))
      : [];

  if (Array.isArray(slide.pillars) && !Array.isArray(slide.cards)) {
    warnAndPush(warnings, `Slide ${num}: mapped "pillars" to "cards" on "infographic" layout.`);
  }

  const insightTitle = isUsableText(slide.insightTitle) ? slide.insightTitle.trim() : '';
  if (insightTitle && !isNonEmptyString(slide.centerLabel)) {
    slide.centerLabel = insightTitle;
    warnAndPush(warnings, `Slide ${num}: mapped "insightTitle" to "centerLabel" on "infographic" layout.`);
  }

  if (slide.insightPoints !== undefined) {
    const points = splitIntoBullets(slide.insightPoints);
    let converted = 0;
    for (let i = 0; i < points.length && cards.length < 6; i++) {
      const card = parsePointToCard(points[i], insightTitle || `Wniosek ${cards.length + 1}`);
      if (!card) continue;
      if (!cards.some((c) => c.body.toLowerCase() === card.body.toLowerCase())) {
        cards.push(card);
        converted += 1;
      }
    }
    if (converted > 0) {
      warnAndPush(warnings, `Slide ${num}: preserved ${converted} "insightPoints" item(s) as infographic cards.`);
    }
    delete slide.insightPoints;
  }

  if (isUsableText(slide.takeaway)) {
    const takeaway = slide.takeaway.trim();
    if (cards.length < 6) {
      if (!cards.some((c) => c.body.toLowerCase() === takeaway.toLowerCase())) {
        cards.push({ title: 'Wniosek', body: takeaway });
        warnAndPush(warnings, `Slide ${num}: preserved "takeaway" as an infographic card.`);
      }
    } else if (!isNonEmptyString(slide.subtitle)) {
      slide.subtitle = takeaway;
      warnAndPush(warnings, `Slide ${num}: preserved "takeaway" in "subtitle" on "infographic" layout.`);
    }
    delete slide.takeaway;
  } else if ('takeaway' in slide) {
    delete slide.takeaway;
  }

  if ('insightTitle' in slide) delete slide.insightTitle;

  if (cards.length > 0) {
    slide.cards = cards.slice(0, 6);
  }

  // Ensure default centerLabel comes from slide title rather than hardcoded "NEXUS"
  if (!isNonEmptyString(slide.centerLabel) && isUsableText(slide.title)) {
    slide.centerLabel = slide.title.trim().slice(0, 42);
  }

  // Controlled downgrade when fewer than 2 valid cards remain
  const finalCards = Array.isArray(slide.cards)
    ? (slide.cards as Array<{ title?: string; body?: string }>).filter(
        (c) => isPlainObject(c) && isUsableText(c.title) && isUsableText(c.body),
      )
    : [];

  if (finalCards.length < 2) {
    const hasSplit =
      isUsableText(slide.leftTitle) &&
      isUsableText(slide.rightTitle) &&
      toStringList(slide.leftBullets).length > 0 &&
      toStringList(slide.rightBullets).length > 0;
    if (hasSplit) {
      slide.layout = 'split';
      warnAndPush(warnings, `Slide ${num}: downgraded incomplete "infographic" to "split" preserving left/right content.`);
      return;
    }
    if (finalCards.length === 1) {
      slide.layout = 'cards';
      slide.cards = finalCards;
      warnAndPush(warnings, `Slide ${num}: downgraded "infographic" with 1 valid card to "cards" layout.`);
      return;
    }
    // Otherwise leave as "infographic" so validation reports the exact missing cards error.
  }
}

export function stripHardcodedAuthorFromSlide(
  slide: Record<string, unknown>,
  specTitle: string | undefined,
  num: number,
  warnings: string[],
): void {
  if (isNonEmptyString(slide.footerLabel) && HARDCODED_AUTHOR_INLINE_RE.test(slide.footerLabel)) {
    const replacement = isNonEmptyString(specTitle) ? specTitle.trim() : '';
    slide.footerLabel = replacement;
    warnAndPush(warnings, `Slide ${num}: removed hardcoded "NEXUS" branding from footerLabel.`);
  }
  if (isNonEmptyString(slide.quoteAuthor) && HARDCODED_AUTHOR_RE.test(slide.quoteAuthor)) {
    slide.quoteAuthor = '';
    warnAndPush(warnings, `Slide ${num}: removed hardcoded "NEXUS Orchestrator" from quoteAuthor.`);
  }
  if (slide.layout === 'conclusion') {
    if (isNonEmptyString(slide.subtitle) && HARDCODED_AUTHOR_INLINE_RE.test(slide.subtitle)) {
      slide.subtitle = slide.subtitle.replace(HARDCODED_AUTHOR_INLINE_RE, '').trim();
      warnAndPush(warnings, `Slide ${num}: removed hardcoded "NEXUS Orchestrator" from conclusion subtitle.`);
    }
    if (Array.isArray(slide.badges)) {
      const cleaned = slide.badges
        .filter((b): b is string => typeof b === 'string' && !HARDCODED_AUTHOR_RE.test(b));
      if (cleaned.length !== slide.badges.length) {
        slide.badges = cleaned;
        warnAndPush(warnings, `Slide ${num}: removed hardcoded "NEXUS Orchestrator" badge from conclusion.`);
      }
    }
  }
}

export function isHardcodedAuthorName(author: unknown): boolean {
  return typeof author === 'string' && HARDCODED_AUTHOR_RE.test(author);
}

const STEP_PLACEHOLDER_RE = /^\s*(?:step|krok|phase)\s*\d+\s*$/i;
const EN_CONCLUSION_KICKER_RE = /^\s*summary\s*&\s*next\s*steps\s*$/i;

/**
 * Ensures Polish (non-English) `conclusion` slides never fall back to the
 * Python engine's default English `"SUMMARY & NEXT STEPS"` kicker.
 */
export function repairConclusionKicker(
  slide: Record<string, unknown>,
  num: number,
  warnings: string[],
  language?: string,
): void {
  if (slide.layout !== 'conclusion') return;
  const isEnglish = /^en/i.test(language ?? '');
  if (isEnglish) return;
  const rawKicker = typeof slide.kicker === 'string' ? slide.kicker.trim() : '';
  if (!rawKicker || EN_CONCLUSION_KICKER_RE.test(rawKicker)) {
    slide.kicker = 'ZAKOŃCZENIE';
    warnAndPush(warnings, `Slide ${num}: localized conclusion kicker to "ZAKOŃCZENIE".`);
  }
}

/**
 * Ensures `timeline` / `process_diagram` steps never fall back to the Python
 * engine's default `"STEP 1"` / `"STEP 2"` placeholder label (which triggers
 * content QA PLACEHOLDER_TEXT failure). Preserves any explicit non-placeholder phase.
 */
export function repairTimelinePhases(
  slide: Record<string, unknown>,
  num: number,
  warnings: string[],
  language?: string,
): void {
  const layout = typeof slide.layout === 'string' ? slide.layout : '';
  if ((layout !== 'timeline' && layout !== 'process_diagram') || !Array.isArray(slide.steps)) return;
  const prefix = /^en/i.test(language ?? '') ? 'Stage' : 'Etap';
  let patched = 0;
  slide.steps = slide.steps.map((step, idx) => {
    if (!isPlainObject(step)) return step;
    const rawPhase = typeof step.phase === 'string' ? step.phase.trim() : '';
    if (!rawPhase || STEP_PLACEHOLDER_RE.test(rawPhase)) {
      patched += 1;
      return { ...step, phase: `${prefix} ${idx + 1}` };
    }
    return step;
  });
  if (patched > 0) {
    warnAndPush(warnings, `Slide ${num}: filled ${patched} missing/placeholder timeline phase label(s) with localized "${prefix} N".`);
  }
}
