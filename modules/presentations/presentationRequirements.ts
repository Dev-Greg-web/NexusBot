import { detectSourcesModeFromPrompt } from './presentationSources.ts';
import type { PresentationSlideSpec, PresentationSourcesMode } from './presentationTypes.ts';

export type VisualQaStatus =
  | 'NOT_RUN'
  | 'SKIPPED'
  | 'PASSED'
  | 'FAILED'
  | 'PARTIALLY_VERIFIED';

export type PresentationCompletionLevel =
  | 'FULLY_VERIFIED'
  | 'COMPLETED'
  | 'VISUAL_QA_PARTIAL'
  | 'FAILED';

export interface PresentationRequirementsContract {
  requestedSlideCount?: number;
  requestedLanguage?: string;
  requestedTopic?: string;
  requestedOutputPath?: string;
  requestedEffects?: boolean;
  requiredContent: string[];
  requestedVisualQA?: boolean;
  groundingContext?: string;
  sourcesMode?: PresentationSourcesMode;
}

export interface MergedSlideBatchesResult {
  slides: PresentationSlideSpec[];
  duplicatesRemoved: number;
  missingCount: number;
  excessCount: number;
  complete: boolean;
  errors: string[];
}

export interface PresentationVerificationReport {
  ooxmlValid: boolean;
  contentQaPassed: boolean;
  fileExists: boolean;
  requestedSlideCount?: number;
  actualSlideCount: number;
  slideCountMatched: boolean;
  requestedEffects?: boolean;
  effectsSaved?: { transitionsCount: number; animationsCount: number };
  requestedVisualQA?: boolean;
  visualQaStatus: VisualQaStatus;
  pngCount: number;
  expectedPngCount: number;
  overallStatus: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED';
  completionLevel: PresentationCompletionLevel;
  fullyVerified: boolean;
  unmetRequirements: string[];
}

const SLIDE_COUNT_RE = /(?:dokładnie\s+|exact(?:ly)?\s+)?(\d{1,3})\s*(?:slajd(?:y|ów|ach|em|ami)?|slides?)(?=$|[^\p{L}\p{N}_])/iu;
const PL_LANG_RE = /(?:po\s+polsku|język(?:u)?\s+polski(?:m)?|in\s+polish|polish\s+language|\bpl\b)/i;
const EN_LANG_RE = /(?:po\s+angielsku|in\s+english|english\s+language|język(?:u)?\s+angielski(?:m)?)/i;
const EFFECTS_RE = /(?:przejści(?:a|e|ami|y)|animacj(?:e|a|ami|i)|efekt(?:y|ami|ów)?|transitions?|animations?|effects?)/i;
const VISUAL_QA_CRITICAL_RE = /(?:obowiązkow(?:y|a|e)\s+(?:visual\s*qa|podgląd)|wymagany\s+podgląd\s+png|visual\s*qa|podgląd(?:y)?\s+png|zweryfikuj\s+wizualnie|sprawdź\s+wizualnie)/i;
const OUTPUT_FILE_RE = /([a-zA-Z0-9_.\-\\/:]+\.pptx)\b/i;
const DESKTOP_RE = /(?:na\s+pulpicie|pulpit|desktop)/i;
const REQUIRED_CONTENT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /sposob\w*\s+działania|jak\s+działa|działani[aeu]|how\s+it\s+works/i, label: 'sposób działania' },
  { re: /dostępnoś[cć]\w*|availability/i, label: 'dostępność' },
  { re: /grup\w*\s+użytkowników|odbiorc\w*|target\s+audience|user\s+groups/i, label: 'grupy użytkowników' },
  { re: /opłacalnoś[cć]\w*|koszt\w*|cen(?:a|y|nik)|roi|cost[- ]effectiveness|pricing/i, label: 'opłacalność' },
];

export function extractPresentationRequirements(
  taskText: string,
  groundingContext?: string,
): PresentationRequirementsContract {
  const text = (taskText ?? '').trim();
  const countMatch = text.match(SLIDE_COUNT_RE);
  const parsedCount = countMatch ? Number.parseInt(countMatch[1], 10) : NaN;
  const requestedSlideCount =
    Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 100
      ? parsedCount
      : undefined;

  let requestedLanguage: string | undefined;
  if (PL_LANG_RE.test(text)) requestedLanguage = 'pl';
  else if (EN_LANG_RE.test(text)) requestedLanguage = 'en';

  const fileMatch = text.match(OUTPUT_FILE_RE);
  let requestedOutputPath: string | undefined;
  if (fileMatch) {
    requestedOutputPath = fileMatch[1].trim();
  } else if (DESKTOP_RE.test(text)) {
    requestedOutputPath = 'Desktop';
  }

  const requiredContent = REQUIRED_CONTENT_PATTERNS
    .filter((entry) => entry.re.test(text))
    .map((entry) => entry.label);

  const topicMatch = text.match(/(?:na\s+temat|o\s+temacie|about|on\s+the\s+topic\s+of|o)\s+["'„]?([^.,;\n"'”]{3,80})/i);
  const requestedTopic = topicMatch ? topicMatch[1].trim() : undefined;

  return {
    requestedSlideCount,
    requestedLanguage,
    requestedTopic,
    requestedOutputPath,
    requestedEffects: EFFECTS_RE.test(text) ? true : undefined,
    requiredContent,
    requestedVisualQA: VISUAL_QA_CRITICAL_RE.test(text) ? true : undefined,
    groundingContext,
    sourcesMode: detectSourcesModeFromPrompt(text),
  };
}

function slideDedupeKey(slide: PresentationSlideSpec): string {
  const layout = String(slide.layout ?? '').trim().toLowerCase();
  const title = String(slide.title ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${layout}::${title}`;
}

export function mergeSlideBatches(
  batches: PresentationSlideSpec[][],
  targetCount?: number,
): MergedSlideBatchesResult {
  const slides: PresentationSlideSpec[] = [];
  const seen = new Set<string>();
  let duplicatesRemoved = 0;

  for (const batch of batches) {
    if (!Array.isArray(batch)) continue;
    for (const slide of batch) {
      if (!slide || typeof slide !== 'object') continue;
      const key = slideDedupeKey(slide);
      if (key !== '::' && seen.has(key)) {
        duplicatesRemoved += 1;
        continue;
      }
      if (key !== '::') seen.add(key);
      slides.push(slide);
    }
  }

  const missingCount = targetCount !== undefined ? Math.max(0, targetCount - slides.length) : 0;
  const excessCount = targetCount !== undefined ? Math.max(0, slides.length - targetCount) : 0;
  const errors: string[] = [];
  if (missingCount > 0) {
    errors.push(`Merged presentation batches contain ${slides.length} slide(s), missing ${missingCount} slide(s) to reach target ${targetCount}.`);
  }
  if (excessCount > 0) {
    errors.push(`Merged presentation batches contain ${slides.length} slide(s), exceeding target ${targetCount} by ${excessCount} slide(s).`);
  }

  return {
    slides,
    duplicatesRemoved,
    missingCount,
    excessCount,
    complete: missingCount === 0 && excessCount === 0,
    errors,
  };
}

export function evaluatePresentationCompletion(
  input: Omit<PresentationVerificationReport, 'slideCountMatched' | 'overallStatus' | 'completionLevel' | 'fullyVerified' | 'unmetRequirements'>,
): PresentationVerificationReport {
  const unmetRequirements: string[] = [];
  const slideCountMatched =
    input.requestedSlideCount === undefined
      ? input.actualSlideCount > 0
      : input.actualSlideCount === input.requestedSlideCount;

  if (!input.fileExists) unmetRequirements.push('Output PPTX file does not exist on disk.');
  if (!input.ooxmlValid) unmetRequirements.push('OOXML structural inspection (presentation_inspect) failed.');
  if (!input.contentQaPassed) unmetRequirements.push('Content QA did not pass.');
  if (!slideCountMatched) {
    unmetRequirements.push(
      `Slide count mismatch: requested ${input.requestedSlideCount ?? '>=1'}, actual ${input.actualSlideCount}.`,
    );
  }
  if (input.requestedEffects) {
    const t = input.effectsSaved?.transitionsCount ?? 0;
    const a = input.effectsSaved?.animationsCount ?? 0;
    if (t === 0 && a === 0) {
      unmetRequirements.push('Requested transitions/animations were not verified as saved in PPTX.');
    }
  }
  if (input.requestedVisualQA && input.visualQaStatus !== 'PASSED') {
    unmetRequirements.push(`Critical Visual QA requirement not met (status: ${input.visualQaStatus}).`);
  }
  if (input.visualQaStatus === 'FAILED') {
    unmetRequirements.push('Visual QA returned FAILED.');
  }

  let overallStatus: PresentationVerificationReport['overallStatus'] = 'COMPLETED';
  const criticalFailure = !input.fileExists || !input.ooxmlValid || !input.contentQaPassed || !slideCountMatched || input.visualQaStatus === 'FAILED';
  if (criticalFailure) {
    overallStatus = 'FAILED';
  } else if (unmetRequirements.length > 0 || input.visualQaStatus === 'PARTIALLY_VERIFIED') {
    overallStatus = 'PARTIALLY_COMPLETED';
  }

  let completionLevel: PresentationCompletionLevel = 'FAILED';
  if (overallStatus === 'COMPLETED' && input.visualQaStatus === 'PASSED') {
    completionLevel = 'FULLY_VERIFIED';
  } else if (input.visualQaStatus === 'PARTIALLY_VERIFIED' && !criticalFailure) {
    completionLevel = 'VISUAL_QA_PARTIAL';
  } else if (overallStatus !== 'FAILED') {
    completionLevel = 'COMPLETED';
  }

  return {
    ...input,
    slideCountMatched,
    overallStatus,
    completionLevel,
    fullyVerified: completionLevel === 'FULLY_VERIFIED',
    unmetRequirements,
  };
}

export function formatVisualQaStatusNote(report: {
  visualQaStatus: VisualQaStatus;
  ooxmlValid: boolean;
  completionLevel?: PresentationCompletionLevel;
  pngCount?: number;
  expectedPngCount?: number;
  actualSlideCount?: number;
}): string {
  const level = report.completionLevel ? ` [${report.completionLevel}]` : '';
  if (report.visualQaStatus === 'SKIPPED') {
    return `Visual QA: SKIPPED${level}. Plik PPTX przeszedł techniczną inspekcję presentation_inspect (valid: ${report.ooxmlValid}), ale podglądy PNG nie zostały wygenerowane ani sprawdzone wizualnie.`;
  }
  if (report.visualQaStatus === 'NOT_RUN') {
    return `Visual QA: NOT_RUN${level}. Kontrola wizualna podglądów PNG nie została uruchomiona.`;
  }
  if (report.visualQaStatus === 'PARTIALLY_VERIFIED') {
    return `Visual QA: PARTIALLY_VERIFIED${level} (${report.pngCount ?? 0}/${report.expectedPngCount ?? report.actualSlideCount ?? 0} podglądów PNG). Nie wszystkie slajdy przeszły pełną kontrolę wizualną.`;
  }
  if (report.visualQaStatus === 'FAILED') {
    return `Visual QA: FAILED${level}. Nie udało się potwierdzić poprawności wizualnej slajdów.`;
  }
  return `Visual QA: PASSED${level} (${report.pngCount ?? 0}/${report.expectedPngCount ?? report.actualSlideCount ?? 0} podglądów PNG zweryfikowano).`;
}
