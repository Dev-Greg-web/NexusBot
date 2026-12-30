import type { PresentationSlideSpec, PresentationSpec } from './presentationTypes.ts';

const STAT_TOKEN_RE = /(?:[<>≤≥~+]?\s*\d+(?:[.,]\d+)?\s*(?:%|x\b|×|ms\b|s\b|sec\b|sek\b))/gi;

export function buildGroundingContextBlock(rawSearchText: string | null | undefined): string {
  const clean = (rawSearchText ?? '').trim();
  if (!clean) {
    return [
      '## GROUNDING CONTEXT (NO WEB RESEARCH RETRIEVED)',
      'Brak rzeczywistych wyników wyszukiwania internetowego (@web_search).',
      '- NIE oznaczaj żadnych faktów jako zweryfikowanych źródłami.',
      '- NIE wymyślaj statystyk, procentów, mnożników (np. 65%, 3.2x, < 0.5s), cen ani dat dostępności.',
      '- Jeśli brak danych liczbowych, użyj layoutów jakościowych (`cards`, `split`, `comparison`).',
    ].join('\n');
  }
  return [
    '## GROUNDING CONTEXT (FROM REAL @web_search RESULTS)',
    clean,
    'Grounding rules:',
    '- Każde istotne twierdzenie faktograficzne musi pochodzić z powyższych źródeł lub z polecenia użytkownika.',
    '- Zakaz wymyślania statystyk (%, mnożniki, czasy, oszczędności) bez potwierdzenia w źródłach.',
    '- Preferuj oficjalne źródła (np. openai.com dla produktów OpenAI). Nie wymyślaj adresów URL.',
    '- Twierdzenia bez potwierdzenia pomiń lub jawnie oznacz jako niepotwierdzone.',
  ].join('\n');
}

function normalizeNumericToken(token: string): string {
  return token.replace(/\s+/g, '').replace(',', '.').toLowerCase();
}

export function extractNumericClaims(text: string): string[] {
  if (!text) return [];
  const matches = text.match(STAT_TOKEN_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.trim();
    const norm = normalizeNumericToken(cleaned);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(cleaned);
    }
  }
  return out;
}

function isTokenGrounded(token: string, corpus: string): boolean {
  if (!corpus) return false;
  const normCorpus = corpus.replace(/\s+/g, '').replace(/,/g, '.').toLowerCase();
  const normToken = normalizeNumericToken(token).replace(/^[<>≤≥~+]/, '');
  if (!normToken) return false;
  if (normCorpus.includes(normToken)) return true;
  const bareNum = normToken.replace(/(?:%|x|×|ms|s|sec|sek)$/i, '');
  return bareNum.length >= 2 && new RegExp(`(?<!\\d)${bareNum.replace('.', '\\.')}(?!\\d)`).test(normCorpus);
}

export interface StatisticalGroundingResult {
  valid: boolean;
  ungroundedClaims: Array<{ slide: number; claim: string; context: string }>;
  errors: string[];
}

export function validateStatisticalGrounding(
  spec: PresentationSpec,
  groundingContext?: string,
  userPrompt?: string,
): StatisticalGroundingResult {
  const corpus = `${groundingContext ?? ''}\n${userPrompt ?? ''}`.trim();
  const ungroundedClaims: Array<{ slide: number; claim: string; context: string }> = [];
  const errors: string[] = [];

  (spec.slides ?? []).forEach((slide, idx) => {
    const slideNum = idx + 1;
    if (slide.layout === 'statistics' && Array.isArray(slide.stats)) {
      for (const stat of slide.stats) {
        for (const [field, raw] of [['value', stat?.value], ['label', stat?.label], ['detail', stat?.detail], ['delta', stat?.delta]] as const) {
          const value = String(raw ?? '').trim();
          for (const claim of extractNumericClaims(value)) {
            if (!isTokenGrounded(claim, corpus)) {
              ungroundedClaims.push({ slide: slideNum, claim, context: `${field}: ${value}` });
            }
          }
        }
      }
    }
    if (slide.layout === 'chart' && slide.chart) {
      const unit = String(slide.chart.unit ?? '').trim();
      const seriesValues = Array.isArray(slide.chart.values)
        ? slide.chart.values
        : Array.isArray(slide.chart.series)
          ? slide.chart.series.flatMap((s) => (Array.isArray(s?.values) ? s.values : []))
          : [];
      for (const v of seriesValues) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        const candidate = `${v}${unit}`;
        if (!isTokenGrounded(candidate, corpus)) {
          ungroundedClaims.push({ slide: slideNum, claim: candidate, context: slide.chart.title ?? slide.title });
        }
      }
    }
  });

  if (ungroundedClaims.length > 0) {
    const preview = ungroundedClaims.slice(0, 6).map((c) => `Slide ${c.slide}: "${c.claim}"`).join(', ');
    errors.push(
      `Ungrounded statistical claim(s) detected without @web_search or user source confirmation: ${preview}. ` +
      'Replace fabricated numbers with verified sources or switch to qualitative layouts (`cards`, `split`, `comparison`).',
    );
  }

  return {
    valid: ungroundedClaims.length === 0,
    ungroundedClaims,
    errors,
  };
}

export function downgradeUngroundedStatSlide(
  slide: PresentationSlideSpec,
  groundingContext?: string,
  userPrompt?: string,
): PresentationSlideSpec {
  if (slide.layout !== 'statistics' || !Array.isArray(slide.stats)) return slide;
  const corpus = `${groundingContext ?? ''}\n${userPrompt ?? ''}`.trim();
  const safeText = (raw: unknown, fallback: string) => {
    const value = String(raw ?? '').trim();
    return extractNumericClaims(value).some((claim) => !isTokenGrounded(claim, corpus)) ? fallback : value;
  };
  const cards = slide.stats
    .map((stat) => {
      const detail = safeText(stat.detail, 'Wartość liczbowa pominięta — brak potwierdzenia w dostępnych źródłach.')
        || 'Wartość liczbowa pominięta — brak potwierdzenia w dostępnych źródłach.';
      const delta = safeText(stat.delta, '');
      return {
        title: safeText(stat.label, 'Obserwacja jakościowa') || 'Obserwacja jakościowa',
        body: [detail, delta].filter(Boolean).join(' — '),
      };
    })
    .filter((c) => c.title && c.body);
  return {
    layout: 'cards',
    title: slide.title,
    subtitle: [slide.subtitle, slide.takeaway].filter((value): value is string => Boolean(value?.trim())).join(' — ') || undefined,
    kicker: slide.kicker,
    footerLabel: slide.footerLabel,
    cards: cards.slice(0, 4),
  };
}

export function downgradeUngroundedStatistics(
  spec: PresentationSpec,
  groundingContext?: string,
  userPrompt?: string,
): { slides: PresentationSlideSpec[]; downgradedSlides: number[]; errors: string[] } {
  const check = validateStatisticalGrounding(spec, groundingContext, userPrompt);
  const affected = new Set(check.ungroundedClaims.filter((claim) => spec.slides[claim.slide - 1]?.layout === 'statistics').map((claim) => claim.slide));
  const downgradedSlides: number[] = [];
  const slides = spec.slides.map((slide, index) => {
    const slideNumber = index + 1;
    if (!affected.has(slideNumber) || slide.layout !== 'statistics' || (slide.stats?.length ?? 0) > 4) return slide;
    downgradedSlides.push(slideNumber);
    return downgradeUngroundedStatSlide(slide, groundingContext, userPrompt);
  });
  const remaining = validateStatisticalGrounding({ ...spec, slides }, groundingContext, userPrompt);
  return { slides, downgradedSlides, errors: remaining.errors };
}
