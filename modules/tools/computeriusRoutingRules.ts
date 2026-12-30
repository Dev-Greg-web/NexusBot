import type { ComputeriusSpecialization } from '../computer-use/computerUseCommand.ts';

const NOTEBOOKLM_RE = /\b(notebooklm|notebook\s+lm|egzamin[uwy]?\s+ósmoklasist|audio\s+overview)\b/iu;
const GEMINI_WEB_RE = /\b(google\s+gemini|otwórz\s+gemini|otworz\s+gemini|w\s+gemini|przez\s+gemini|use\s+gemini|open\s+gemini|in\s+gemini|via\s+gemini)\b/iu;
const VIDEO_EDITING_RE = /\b(zmontuj|montaż|montaz|wideo|film[uy]?|timeline|cięci|cieci|napisy|video\s+edit|edit\s+video|render\s+video|export\s+video|reel|shorts)\b/iu;
const DAVINCI_RE = /\b(davinci|resolve|fusionscript|blackmagic)\b/iu;
const BROWSER_RE = /\b(przeglądark|przegladark|browser|chrome|edge|strona\s+www|https?:\/\/)\b/iu;

export interface SpecializationMatch {
  notebooklm: boolean;
  gemini: boolean;
  videoEditing: boolean;
  davinciResolve: boolean;
  browser: boolean;
  desktopControl: boolean;
}

export function detectComputeriusSpecializations(
  effectiveText: string,
  explicitSpec?: ComputeriusSpecialization,
): SpecializationMatch {
  const notebooklm = explicitSpec === 'notebooklm' || NOTEBOOKLM_RE.test(effectiveText);
  const gemini = explicitSpec === 'gemini' || GEMINI_WEB_RE.test(effectiveText);
  const davinciResolve = explicitSpec === 'davinci-resolve' || DAVINCI_RE.test(effectiveText);
  const videoEditing = explicitSpec === 'video-editing' || davinciResolve || VIDEO_EDITING_RE.test(effectiveText);
  const browser = explicitSpec === 'browser' || (!notebooklm && !gemini && BROWSER_RE.test(effectiveText));
  const desktopControl = explicitSpec === 'desktop-control';
  return { notebooklm, gemini, videoEditing, davinciResolve, browser, desktopControl };
}

export function addSpecializationSteps(
  match: SpecializationMatch,
  addStep: (toolId: string, reason: string, dependsOn?: string[], fallbackToolId?: string) => void,
  hasTool: (id: string) => boolean,
): void {
  if (match.notebooklm) {
    addStep(
      'notebooklm',
      'Task targets Google NotebookLM source analysis / notebook creation / study materials.',
      hasTool('files') ? ['files'] : [],
      'computer_use',
    );
  }
  if (match.gemini) {
    const deps = match.notebooklm ? ['notebooklm'] : hasTool('files') ? ['files'] : [];
    addStep(
      'gemini',
      'Task targets Google Gemini analysis, document comparison, or multimodal review.',
      deps,
      'computer_use',
    );
  }
  if (match.videoEditing) {
    const deps = match.gemini ? ['gemini'] : [];
    addStep(
      'video_editing',
      'Task requires media probing, intelligent edit planning, and mandatory export QA.',
      deps,
    );
  }
  if (match.davinciResolve || match.videoEditing) {
    addStep(
      'davinci_resolve',
      'Task uses DaVinci Resolve scripting API for project, timeline, markers, and rendering.',
      ['video_editing'],
      'computer_use',
    );
  }
  if (match.browser) {
    addStep('browser', 'Task requires web-first browser navigation.', [], 'computer_use');
  }
  if (match.desktopControl) {
    addStep('computer_use', 'User explicitly requested Computerius Desktop Control.');
  }
}
