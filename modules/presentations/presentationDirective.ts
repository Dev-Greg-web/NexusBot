import type { PresentationRequirementsContract } from './presentationRequirements.ts';

const PRESENTATION_REQUEST_REGEX =
  /(?:^|[^\p{L}\p{N}_])(prezentacj[aąeęioy]|slajd(?:y|ów|ach|em|ami)?|powerpoint|pptx|\.pptx|deck|pitch\s*deck|slide\s*deck|presentation|slides|keynote)(?=$|[^\p{L}\p{N}_])/iu;

export function isPresentationRequest(text: string): boolean {
  if (!text || !text.trim()) return false;
  return PRESENTATION_REQUEST_REGEX.test(text);
}

export function buildPresentationDirective(
  taskText: string,
  requirements?: PresentationRequirementsContract,
): string {
  const reqLines: string[] = [];
  if (requirements?.requestedSlideCount !== undefined) {
    reqLines.push(`TARGET SLIDE COUNT (CRITICAL): targetSlideCount = ${requirements.requestedSlideCount}. You MUST generate EXACTLY ${requirements.requestedSlideCount} slides in \`spec.slides\` (no truncation to 12, no empty filler slides, no duplicates).`);
    if (requirements.requestedSlideCount >= 15) {
      reqLines.push('LARGE DECK BUDGET: Keep each slide JSON concise (no duplicate prose across `plan` and `slides`). If a single JSON cannot fit all slides, generate in ordered batches (e.g. 1–10, 11–20, 21–30) keeping the same theme.');
    }
  }
  if (requirements?.requestedLanguage) {
    reqLines.push(`REQUIRED LANGUAGE: ${requirements.requestedLanguage} (proofread spelling and diacritics).`);
  }
  if (requirements?.requestedOutputPath) {
    reqLines.push(`REQUIRED OUTPUT PATH: ${requirements.requestedOutputPath}.`);
  }
  if (requirements?.requiredContent.length) {
    reqLines.push(`REQUIRED CONTENT TOPICS: ${requirements.requiredContent.join(', ')}.`);
  }
  if (requirements?.sourcesMode === 'with_sources') {
    reqLines.push('SOURCES MODE: with_sources. Provide verified `spec.sources` entries (`{id, title, url}`) and use sequential `[1]`, `[2]`, `[3]` citations (no stray S1/S2/S4 tags).');
  } else if (requirements?.sourcesMode === 'without_sources') {
    reqLines.push('SOURCES MODE: without_sources. Do NOT include citation markers (`[S1]`, `[1]`) or an empty sources slide.');
  }
  return [
    '[PRESENTATION DESIGN ENGINE — AUTOMATICALLY ACTIVATED]',
    ...reqLines,
    'You MUST create a professionally designed presentation using the built-in Presentation Design Engine — NEVER by pasting raw text into default PowerPoint boxes.',
    '',
    'Follow this exact workflow:',
    '1. Understand the request, audience, and language.',
    '2. MANDATORY WEB RESEARCH & GROUNDING: Pass only verified facts from `GROUNDING CONTEXT` into `presentation_create`. NEVER fabricate statistics (e.g. `65%`, `3.2x`, `< 0.5s`, `+45%`, `99.2%`) without a real source. If no numeric source exists, use qualitative `cards`, `split`, or `comparison` layouts.',
    '3. Before design, prepare a complete content plan matching `targetSlideCount` (when specified). Cite checkable URLs on relevant slides or a bibliography slide. Do NOT fabricate URLs.',
    '4. Choose a cohesive theme (`executive_navy`, `editorial_warm`, `tech_slate`, `emerald_modern`, `crimson_bold`) and diverse layouts (`hero`, `split`, `image_text`, `comparison`, `timeline`, `process_diagram`, `statistics`, `cards`, `infographic`, `chart`, `quote`, `conclusion`).',
    '5. Validate every layout field against its schema. Never put `"NEXUS Orchestrator"` as author or conclusion signature. For `infographic`, provide `cards` (>=2) or `insightTitle`/`insightPoints`/`takeaway`.',
    '6. Call `presentation_create` with the exact planned slide count and full JSON spec. `spec.plan.slideOutline[]` allows ONLY `slideNumber, layout, purpose, keyMessage` (NEVER `title`). Always provide the full `spec.slides[]` array.',
    '7. Enable cohesive PowerPoint effects (`applyEffects: true`) when requested or supported.',
    '8. Run `presentation_inspect` AND `presentation_render_previews` against the exact output path created in this task.',
    '9. Report Visual QA truthfully: if previews are SKIPPED or unavailable, report `Visual QA: SKIPPED` — NEVER claim PNGs were generated or inspected.',
    '10. Never declare COMPLETED merely because `.pptx` exists on disk; exact slide count and `presentation_inspect` must pass.',
    '11. PRIVACY RULE: Do NOT include personal author info unless `explicitAuthorRequested: true`.',
    '',
    `Presentation task: ${taskText}`,
  ].join('\n');
}
