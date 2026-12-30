import type {
  PresentationCompletionLevel,
  VisualQaStatus,
} from './presentationRequirements.ts';
import type {
  PresentationPalette,
  PresentationSlideSpec,
  PresentationSpec,
} from './presentationTypes.ts';

export type QualitySeverity = 'error' | 'warning';
export type QualityCategory = 'structural' | 'layout' | 'contrast' | 'visual' | 'repair';
export interface QualityIssue { slide: number; severity: QualitySeverity; category: QualityCategory; code: string; message: string; autoRepairable: boolean; }
export interface QualityAuditResult { passed: boolean; errors: QualityIssue[]; warnings: QualityIssue[]; checkedSlides: number; }
export interface QualityRepairResult { spec: PresentationSpec; attempts: number; repairsApplied: string[]; before: QualityAuditResult; after: QualityAuditResult; succeeded: boolean; regressed: boolean; newErrors: QualityIssue[]; }
export interface FinalAcceptanceInput {
  fileExists: boolean; ooxmlValid: boolean; contentQaPassed: boolean;
  requestedSlideCount?: number; actualSlideCount: number;
  requestedEffects?: boolean; effectsSaved?: { transitionsCount: number; animationsCount: number };
  requestedVisualQA?: boolean; visualQaStatus: VisualQaStatus;
  renderedSlideIndices: number[]; expectedSlideCount: number;
  layoutErrors?: QualityIssue[]; repairFailed?: boolean; repairRegressed?: boolean;
}
export interface FinalAcceptanceResult {
  overallStatus: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED';
  completionLevel: PresentationCompletionLevel; fullyVerified: boolean; slideCountMatched: boolean;
  visualCoverage: { rendered: number; expected: number; missingIndices: number[]; complete: boolean };
  unmetRequirements: string[]; limitations: string[];
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = String(hex ?? '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function relLuminance(rgb: [number, number, number]): number {
  const c = rgb.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function wcagContrastRatio(fgHex: string, bgHex: string): number | null {
  const a = parseHexRgb(fgHex); const b = parseHexRgb(bgHex);
  if (!a || !b) return null;
  const l1 = Math.max(relLuminance(a), relLuminance(b)); const l2 = Math.min(relLuminance(a), relLuminance(b));
  return (l1 + 0.05) / (l2 + 0.05);
}
export function pickReadableTextColor(bgHex: string): '#0F172A' | '#FFFFFF' {
  return (wcagContrastRatio('#0F172A', bgHex) ?? 0) >= (wcagContrastRatio('#FFFFFF', bgHex) ?? 0) ? '#0F172A' : '#FFFFFF';
}
function estimateLines(text: string, charsPerLine: number): number {
  const clean = text.trim();
  return clean ? clean.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)), 0) : 0;
}
function auditSingleSlide(slide: PresentationSlideSpec, num: number, palette: PresentationPalette): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const push = (severity: QualitySeverity, category: QualityCategory, code: string, message: string, autoRepairable = false) => {
    issues.push({ slide: num, severity, category, code, message, autoRepairable });
  };

  const title = (slide.title ?? '').trim();
  const subtitle = (slide.subtitle ?? '').trim();
  if (title.length > 105) {
    push('warning', 'layout', 'LONG_TITLE', `Slide ${num}: title has ${title.length} chars and may wrap aggressively.`, true);
  }
  if (subtitle.length > 140) {
    push('warning', 'layout', 'LONG_SUBTITLE', `Slide ${num}: subtitle has ${subtitle.length} chars and risks crowding body content.`, true);
  }

  if (slide.layout === 'hero') {
    const content = (slide.content ?? '').trim();
    const badges = (slide.badges ?? slide.highlights ?? []).length;
    const subLines = estimateLines(subtitle, 62);
    const bodyLines = estimateLines(content, 72);
    if (subLines >= 3 && bodyLines >= 2 && badges > 0) {
      push('error', 'layout', 'HERO_VERTICAL_OVERFLOW', `Slide ${num}: hero subtitle (${subLines} lines) + content (${bodyLines} lines) + ${badges} badge(s) risk overlapping vertically.`, true);
    }
    if (title.length > 78 && subtitle.length > 90) {
      push('warning', 'layout', 'HERO_TITLE_SUBTITLE_CROWD', `Slide ${num}: hero title and subtitle are both long and need compact vertical spacing.`, true);
    }
  }

  if (slide.layout === 'statistics' && Array.isArray(slide.stats)) {
    const cols = Math.max(1, Math.min(4, slide.stats.length));
    const approxChars = cols >= 4 ? 19 : 26;
    slide.stats.forEach((st, i) => {
      const labelLines = estimateLines(String(st.label ?? ''), approxChars);
      const val = String(st.value ?? '').trim();
      if (labelLines >= 3) {
        push('error', 'layout', 'STAT_LABEL_OVERFLOW', `Slide ${num} stat #${i + 1}: label wraps to ~${labelLines} lines and risks overlapping detail text.`, true);
      }
      if (val.length > 9 && cols >= 4) {
        push('warning', 'layout', 'STAT_VALUE_WRAP', `Slide ${num} stat #${i + 1}: value "${val}" may wrap inside narrow 4-column card.`, true);
      }
    });
  }

  if (slide.layout === 'cards' && Array.isArray(slide.cards)) {
    slide.cards.forEach((c, i) => {
      const bodyLen = String(c.body ?? '').trim().length;
      if (bodyLen > 240) {
        push('error', 'layout', 'CARD_BODY_OVERFLOW', `Slide ${num} card #${i + 1}: body has ${bodyLen} chars (> 240 max for safe fit).`, false);
      }
    });
  }

  if (slide.layout === 'infographic') {
    const center = (slide.centerLabel ?? '').trim();
    if (center.length > 28) {
      push('warning', 'layout', 'INFOGRAPHIC_CENTER_OVERFLOW', `Slide ${num}: infographic centerLabel (${center.length} chars) may exceed hub circle unless wrapped/scaled.`, true);
    }
  }

  if (slide.layout === 'comparison' && Array.isArray(slide.columns)) {
    const accentContrastWhite = wcagContrastRatio('#FFFFFF', palette.accent);
    if (accentContrastWhite !== null && accentContrastWhite < 4.5) {
      const darkAlt = wcagContrastRatio('#0F172A', palette.accent) ?? 0;
      if (darkAlt >= 4.5) {
        push('warning', 'contrast', 'ACCENT_HEADER_LOW_CONTRAST', `Slide ${num}: white text on accent header (${palette.accent}) has ${accentContrastWhite.toFixed(2)}:1 contrast; dark text (${darkAlt.toFixed(2)}:1) is required.`, true);
      } else {
        push('error', 'contrast', 'ACCENT_HEADER_LOW_CONTRAST', `Slide ${num}: neither white nor dark text meets 4.5:1 on accent header (${palette.accent}).`, false);
      }
    }
  }

  return issues;
}

export function auditSlideLayoutSpec(spec: PresentationSpec, palette: PresentationPalette): QualityAuditResult {
  const errors: QualityIssue[] = [];
  const warnings: QualityIssue[] = [];
  const slides = Array.isArray(spec.slides) ? spec.slides : [];

  const textBg = wcagContrastRatio(palette.textPrimary, palette.bg);
  if (textBg !== null && textBg < 4.5) {
    errors.push({
      slide: 0, severity: 'error', category: 'contrast', code: 'TEXT_BG_LOW_CONTRAST',
      message: `Primary text (${palette.textPrimary}) on bg (${palette.bg}) has contrast ${textBg.toFixed(2)}:1 (< 4.5:1).`,
      autoRepairable: true,
    });
  }
  const textSurface = wcagContrastRatio(palette.textPrimary, palette.surface);
  if (textSurface !== null && textSurface < 4.5) {
    errors.push({
      slide: 0, severity: 'error', category: 'contrast', code: 'TEXT_SURFACE_LOW_CONTRAST',
      message: `Primary text (${palette.textPrimary}) on surface (${palette.surface}) has contrast ${textSurface.toFixed(2)}:1 (< 4.5:1).`,
      autoRepairable: true,
    });
  }

  slides.forEach((slide, idx) => {
    for (const issue of auditSingleSlide(slide, idx + 1, palette)) {
      if (issue.severity === 'error') errors.push(issue);
      else warnings.push(issue);
    }
  });
  let consecCards = 0;
  const counts = new Map<string, number>();
  slides.forEach((s, idx) => {
    const lay = s?.layout ?? '';
    if (lay) counts.set(lay, (counts.get(lay) ?? 0) + 1);
    consecCards = lay === 'cards' ? consecCards + 1 : 0;
    if (consecCards === 3) {
      errors.push({ slide: idx + 1, severity: 'error', category: 'layout', code: 'CONSECUTIVE_CARDS_LIMIT', message: `Slide ${idx + 1}: 3+ consecutive "cards" slides violate layout diversity.`, autoRepairable: false });
    }
  });
  if (slides.length >= 10) {
    const maxAllowed = slides.length <= 15
      ? Math.max(3, Math.floor(slides.length * 0.35))
      : Math.ceil(slides.length * 0.4);
    for (const [lay, count] of counts.entries()) {
      if (count > maxAllowed) errors.push({ slide: 0, severity: 'error', category: 'layout', code: 'LAYOUT_DOMINANCE', message: `Layout "${lay}" dominates ${count}/${slides.length} slides (max ${maxAllowed}).`, autoRepairable: false });
    }
  }

  return { passed: errors.length === 0, errors, warnings, checkedSlides: slides.length };
}

function issueKey(i: QualityIssue): string {
  return `${i.slide}:${i.code}`;
}

export function repairSpecForQualityGate(
  inputSpec: PresentationSpec,
  palette: PresentationPalette,
  maxAttempts = 2,
): QualityRepairResult {
  const spec: PresentationSpec = JSON.parse(JSON.stringify(inputSpec)) as PresentationSpec;
  const before = auditSlideLayoutSpec(spec, palette);
  const repairsApplied: string[] = [];
  let attempts = 0;
  let current = before;

  while (attempts < maxAttempts && (current.errors.some((e) => e.autoRepairable) || current.warnings.some((w) => w.autoRepairable))) {
    attempts += 1;
    let changed = false;

    for (const slide of spec.slides ?? []) {
      if (slide.layout === 'hero') {
        const sub = (slide.subtitle ?? '').trim();
        const body = (slide.content ?? '').trim();
        if (estimateLines(sub, 62) >= 3 && estimateLines(body, 72) >= 2 && (slide.badges?.length ?? 0) > 0) {
          // Move overflow clauses from subtitle to content without deleting a single word
          const sep = sub.indexOf(' — ');
          if (sep > 10) {
            slide.subtitle = sub.slice(0, sep).trim();
            slide.content = `${sub.slice(sep + 3).trim()} ${body}`.trim();
            repairsApplied.push('Moved hero subtitle overflow clause into content block preserving all text.');
            changed = true;
          }
        }
      }
      if (slide.layout === 'infographic' && typeof slide.centerLabel === 'string') {
        const trimmed = slide.centerLabel.replace(/\s+/g, ' ').trim();
        if (trimmed !== slide.centerLabel) {
          slide.centerLabel = trimmed;
          repairsApplied.push('Normalized whitespace in infographic centerLabel.');
          changed = true;
        }
      }
    }

    if (!changed) break;
    current = auditSlideLayoutSpec(spec, palette);
  }

  const beforeKeys = new Set(before.errors.map(issueKey));
  const newErrors = current.errors.filter((e) => !beforeKeys.has(issueKey(e)));
  const regressed = newErrors.length > 0;
  return {
    spec,
    attempts,
    repairsApplied,
    before,
    after: current,
    succeeded: current.passed && !regressed,
    regressed,
    newErrors,
  };
}

export function evaluateFinalAcceptance(input: FinalAcceptanceInput): FinalAcceptanceResult {
  const unmetRequirements: string[] = [];
  const limitations: string[] = [];
  const expectedCount = Math.max(0, input.expectedSlideCount || input.actualSlideCount);
  const renderedSet = new Set(input.renderedSlideIndices.filter((n) => Number.isInteger(n) && n >= 1 && n <= expectedCount));
  const missingIndices: number[] = [];
  for (let i = 1; i <= expectedCount; i += 1) {
    if (!renderedSet.has(i)) missingIndices.push(i);
  }
  const visualComplete = expectedCount > 0 && missingIndices.length === 0 && input.visualQaStatus === 'PASSED';
  const slideCountMatched =
    input.requestedSlideCount === undefined
      ? input.actualSlideCount > 0
      : input.actualSlideCount === input.requestedSlideCount;

  if (!input.fileExists) unmetRequirements.push('Output PPTX file does not exist.');
  if (!input.ooxmlValid) unmetRequirements.push('OOXML structural inspection failed.');
  if (!input.contentQaPassed) unmetRequirements.push('Content QA did not pass.');
  if (!slideCountMatched) {
    unmetRequirements.push(`Slide count mismatch: requested ${input.requestedSlideCount ?? '>=1'}, actual ${input.actualSlideCount}.`);
  }
  if (input.requestedEffects) {
    const t = input.effectsSaved?.transitionsCount ?? 0;
    const a = input.effectsSaved?.animationsCount ?? 0;
    if (t === 0 && a === 0) unmetRequirements.push('Requested transitions/animations are not saved in PPTX.');
  }
  if (input.layoutErrors && input.layoutErrors.length > 0) {
    unmetRequirements.push(`${input.layoutErrors.length} unresolved critical layout/contrast error(s).`);
  }
  if (input.repairFailed) unmetRequirements.push('Automatic repair attempt failed to resolve critical issue(s).');
  if (input.repairRegressed) unmetRequirements.push('Automatic repair introduced new error(s).');
  if (input.visualQaStatus === 'FAILED') unmetRequirements.push('Visual QA returned FAILED.');
  if (!visualComplete && input.visualQaStatus !== 'FAILED') {
    limitations.push(`Visual QA incomplete: ${renderedSet.size}/${expectedCount} slides verified (status: ${input.visualQaStatus}).`);
    if (input.requestedVisualQA) {
      unmetRequirements.push(`Critical Visual QA requirement not met (status: ${input.visualQaStatus}, ${renderedSet.size}/${expectedCount} slides).`);
    }
  }

  const criticalFailure =
    !input.fileExists || !input.ooxmlValid || !input.contentQaPassed || !slideCountMatched ||
    Boolean(input.layoutErrors?.length) || Boolean(input.repairFailed) || Boolean(input.repairRegressed) ||
    input.visualQaStatus === 'FAILED';
  let overallStatus: FinalAcceptanceResult['overallStatus'] = 'COMPLETED';
  if (criticalFailure) overallStatus = 'FAILED';
  else if (unmetRequirements.length > 0 || input.visualQaStatus === 'PARTIALLY_VERIFIED') overallStatus = 'PARTIALLY_COMPLETED';
  let completionLevel: PresentationCompletionLevel = 'FAILED';
  if (visualComplete && overallStatus === 'COMPLETED') completionLevel = 'FULLY_VERIFIED';
  else if (input.visualQaStatus === 'PARTIALLY_VERIFIED' && !criticalFailure) completionLevel = 'VISUAL_QA_PARTIAL';
  else if (overallStatus !== 'FAILED') completionLevel = 'COMPLETED';
  return {
    overallStatus, completionLevel, fullyVerified: completionLevel === 'FULLY_VERIFIED', slideCountMatched,
    visualCoverage: { rendered: renderedSet.size, expected: expectedCount, missingIndices, complete: visualComplete },
    unmetRequirements, limitations,
  };
}
