import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildGroundingContextBlock, downgradeUngroundedStatSlide, validateStatisticalGrounding } from '../../modules/presentations/presentationGrounding.ts';
import { createPresentationLoopState, finalizePresentationReport, handlePresentationToolResult } from '../../modules/presentations/presentationLoopGuard.ts';
import { normalizePresentationArgs, normalizePresentationSlides } from '../../modules/presentations/presentationNormalizer.ts';
import { buildPresentationDirective, validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import { evaluatePresentationCompletion, extractPresentationRequirements, mergeSlideBatches } from '../../modules/presentations/presentationRequirements.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import type { PresentationSlideSpec, PresentationSpec } from '../../modules/presentations/presentationTypes.ts';
import { continueProseOnlyWorkflow } from '../../modules/computer-use/workflowContinuation.ts';
import { safeParseToolArgs } from '../../modules/computer-use/toolArgsParser.ts';

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));
import { routeChatStream } from '../../modules/router/router.ts';

const TMP_DIR = path.resolve('tmp/pres-req-enforcement-tests');

function makeSlide(idx: number): PresentationSlideSpec {
  const layouts = ['hero', 'cards', 'split', 'comparison', 'timeline', 'process_diagram', 'conclusion'] as const;
  const layout = idx === 0 ? 'hero' : idx === 29 ? 'conclusion' : layouts[(idx % 4) + 1];
  if (layout === 'hero') return { layout: 'hero', title: `Tytuł ${idx + 1}`, subtitle: 'Podtytuł', badges: ['PL'] };
  if (layout === 'split') return { layout: 'split', title: `Slajd ${idx + 1}`, leftTitle: 'Zakres', leftBullets: ['Punkt A'], rightTitle: 'Efekt', rightBullets: ['Punkt B'] };
  if (layout === 'comparison') return { layout: 'comparison', title: `Porównanie ${idx + 1}`, columns: [{ heading: 'Model A', points: ['Cecha A'] }, { heading: 'Model B', points: ['Cecha B'] }] };
  if (layout === 'timeline') return { layout: 'timeline', title: `Oś czasu ${idx + 1}`, steps: [{ title: 'Etap 1', detail: 'Start' }, { title: 'Etap 2', detail: 'Koniec' }] };
  if (layout === 'conclusion') return { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Kluczowy wniosek'] };
  return { layout: 'cards', title: `Karty ${idx + 1}`, cards: [{ title: `Karta ${idx + 1}`, body: `Treść slajdu ${idx + 1}` }] };
}

function makeSpec(count: number, topic = 'ChatGPT Dots'): PresentationSpec {
  return {
    title: `${topic} — Prezentacja`,
    plan: { topic, coreThesis: `Kompleksowe omówienie ${topic} na podstawie źródeł.` },
    slides: Array.from({ length: count }, (_, i) => makeSlide(i)),
    effects: { enabled: true, transition: 'fade', entranceAnimations: 'subtle' },
  };
}

describe('Presentation Engine Requirements Enforcement (Scenarios A–S)', () => {
  beforeAll(() => { mkdirSync(TMP_DIR, { recursive: true }); });
  beforeEach(() => { vi.clearAllMocks(); killSwitch.release(); computerUseService.resume(); });
  afterEach(() => { killSwitch.release(); computerUseService.resume(); });
  afterAll(() => { try { rmSync(TMP_DIR, { recursive: true, force: true }); } catch { /* ignore */ } });

  it('A: rejects 12-slide plan before execution when user requested 30 slides', async () => {
    const req = extractPresentationRequirements('Stwórz prezentację dokładnie 30 slajdów po polsku o ChatGPT Dots');
    expect(req.requestedSlideCount).toBe(30);
    expect(req.requestedLanguage).toBe('pl');
    const res = await executePresentationTool(
      'presentation_create',
      { outputPath: path.join(TMP_DIR, 'a.pptx'), spec: makeSpec(12), applyEffects: true },
      [TMP_DIR],
      { requirements: req },
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/slide count mismatch/i);
    expect(res.error).toContain('30');
    expect(res.error).toContain('12');
    expect(existsSync(path.join(TMP_DIR, 'a.pptx'))).toBe(false);
  });

  it('B: allows execution when plan contains exact requested 30 slides', async () => {
    const req = extractPresentationRequirements('Stwórz prezentację 30 slajdów po polsku o ChatGPT Dots');
    const check = validatePresentationSpec(makeSpec(30), req);
    expect(check.valid).toBe(true);
    expect(check.sanitizedSpec.slides).toHaveLength(30);
  });

  it('C: triggers controlled repair when PPTX has 12 slides instead of requested 30', async () => {
    const state = createPresentationLoopState();
    const req = extractPresentationRequirements('Utwórz prezentację 30 slajdów');
    const res = handlePresentationToolResult({
      state, toolName: 'presentation_create', callArgs: { outputPath: path.join(TMP_DIR, 'c.pptx') },
      callPayload: '{"slides":12}', taskId: 't-c', canSeeImages: false, requirements: req, emitToolStep: () => {},
      res: {
        ok: false, status: 'error', toolName: 'presentation_create', source: 'local_fs', durationMs: 1, verified: false, text: '',
        error: 'Slide count mismatch after build: requested exactly 30 slides, but generated PPTX has 12.',
      },
    });
    expect(res.allowRepairTurn).toBe(true);
    expect(res.failed).toBe(false);
    expect(state.slideCountRepairCount).toBe(1);
    expect(state.slideCountRepairHint).toContain('30');
  });

  it('D: does NOT mark COMPLETED when repair fails and slide count remains mismatched', async () => {
    const report = evaluatePresentationCompletion({
      ooxmlValid: true, contentQaPassed: true, fileExists: true,
      requestedSlideCount: 30, actualSlideCount: 12,
      visualQaStatus: 'SKIPPED', pngCount: 0, expectedPngCount: 12,
    });
    expect(report.slideCountMatched).toBe(false);
    expect(report.overallStatus).toBe('FAILED');
    expect(report.unmetRequirements.some((u) => /slide count mismatch/i.test(u))).toBe(true);
  });

  it('E: marks COMPLETED when repair succeeds and PPTX has exact 30 slides', async () => {
    const report = evaluatePresentationCompletion({
      ooxmlValid: true, contentQaPassed: true, fileExists: true,
      requestedSlideCount: 30, actualSlideCount: 30,
      requestedEffects: true, effectsSaved: { transitionsCount: 30, animationsCount: 25 },
      visualQaStatus: 'PASSED', pngCount: 30, expectedPngCount: 30,
    });
    expect(report.slideCountMatched).toBe(true);
    expect(report.overallStatus).toBe('COMPLETED');
    expect(report.unmetRequirements).toHaveLength(0);
  });

  it('F & G: preserves infographic insightTitle, insightPoints, and takeaway instead of losing content', () => {
    const slides: Array<Record<string, unknown>> = [{
      layout: 'infographic',
      title: 'Architektura ChatGPT Dots',
      insightTitle: 'Główne komponenty',
      insightPoints: ['Warstwa kontekstu: Utrzymuje spójność sesji.', 'Narzędzia: Wywołuje akcje zewnętrzne.'],
      takeaway: 'Modularność ułatwia weryfikację każdego kroku.',
    }];
    const warnings: string[] = [];
    normalizePresentationSlides(slides, warnings, 'ChatGPT Dots');
    expect(slides[0].layout).toBe('infographic');
    expect(slides[0].centerLabel).toBe('Główne komponenty');
    const cards = slides[0].cards as Array<{ title: string; body: string }>;
    expect(cards.length).toBe(3);
    expect(cards[0].title).toBe('Warstwa kontekstu');
    expect(cards[2].body).toContain('Modularność');
    expect(slides[0].takeaway).toBeUndefined();
    expect(slides[0].insightTitle).toBeUndefined();
    expect(slides[0].insightPoints).toBeUndefined();
  });

  it('H: downgrades infographic with 1 card to cards and leaves empty infographic as validation error', async () => {
    const oneCard: Array<Record<string, unknown>> = [{
      layout: 'infographic',
      title: 'Pojedynczy punkt',
      cards: [{ title: 'Jedyny element', body: 'Rzeczywista treść z analizy.' }],
    }];
    normalizePresentationSlides(oneCard, []);
    expect(oneCard[0].layout).toBe('cards');
    expect((oneCard[0].cards as unknown[]).length).toBe(1);

    const empty = makeSpec(1);
    empty.slides = [{ layout: 'infographic', title: 'Pusta infografika', cards: [] }];
    const val = validatePresentationSpec(empty);
    expect(val.valid).toBe(false);
    expect(val.errors.some((e) => /infographic requires at least 2 cards/i.test(e))).toBe(true);
  });

  it('I: strips hardcoded "NEXUS Orchestrator" from conclusion and spec author', async () => {
    const normalized = normalizePresentationArgs({
      outputPath: path.join(TMP_DIR, 'i.pptx'),
      applyEffects: true,
      spec: {
        title: 'ChatGPT Dots',
        author: 'NEXUS Orchestrator',
        plan: { topic: 'ChatGPT Dots', coreThesis: 'Teza testowa' },
        slides: [{
          layout: 'conclusion',
          title: 'Podsumowanie',
          subtitle: 'Raport — NEXUS Orchestrator',
          footerLabel: 'NEXUS Orchestrator',
          badges: ['NEXUS Orchestrator', 'Źródła'],
          bullets: ['Wnioski końcowe'],
        }],
      },
    });
    const spec = normalized.args.spec as PresentationSpec;
    const val = validatePresentationSpec(spec);
    expect(val.sanitizedSpec.author).toBeUndefined();
    const conclusion = val.sanitizedSpec.slides[0];
    expect(conclusion.footerLabel).toBe('ChatGPT Dots');
    expect(conclusion.subtitle).not.toContain('NEXUS Orchestrator');
    expect(conclusion.badges).not.toContain('NEXUS Orchestrator');
  });

  it('J: rejects fabricated statistics without source and offers qualitative downgrade', async () => {
    const spec: PresentationSpec = {
      title: 'Test stats',
      plan: { topic: 'ChatGPT Dots', coreThesis: 'Teza' },
      slides: [{
        layout: 'statistics',
        title: 'Deklarowane wyniki',
        stats: [
          { value: '65%', label: 'Redukcja czasu', detail: 'Brak źródła' },
          { value: '3.2x', label: 'Przyspieszenie', detail: 'Brak źródła' },
          { value: '< 0.5s', label: 'Latencja', detail: 'Brak źródła' },
        ],
      }],
    };
    const check = validateStatisticalGrounding(spec, 'Brak liczb w źródłach.', 'ChatGPT Dots');
    expect(check.valid).toBe(false);
    expect(check.ungroundedClaims.length).toBeGreaterThanOrEqual(3);

    const downgraded = downgradeUngroundedStatSlide(spec.slides[0]);
    expect(downgraded.layout).toBe('cards');
    expect(downgraded.cards?.length).toBe(3);
  });

  it('K & L: builds explicit GROUNDING CONTEXT with search results and unverified notice when empty', async () => {
    const withResearch = buildGroundingContextBlock('Source: https://openai.com — factual snippet');
    expect(withResearch).toContain('GROUNDING CONTEXT (FROM REAL @web_search RESULTS)');
    expect(withResearch).toContain('https://openai.com');

    const withoutResearch = buildGroundingContextBlock('');
    expect(withoutResearch).toContain('NO WEB RESEARCH RETRIEVED');
    expect(withoutResearch).toContain('NIE wymyślaj statystyk');

    const directive = buildPresentationDirective('Stwórz prezentację 30 slajdów', { requestedSlideCount: 30, requiredContent: ['dostępność'] });
    expect(directive).toContain('targetSlideCount = 30');
    expect(directive).toContain('dostępność');
  });

  it('M: presentation_render_previews SKIPPED keeps Visual QA as SKIPPED (never PASSED)', async () => {
    const fakePptx = path.join(TMP_DIR, 'm.pptx');
    writeFileSync(fakePptx, Buffer.from('PK\x03\x04dummy', 'binary'));
    const state = createPresentationLoopState();
    state.outputPath = fakePptx;
    state.inspectedValid = true;
    state.ooxmlValid = true;
    state.contentQaPassed = true;
    state.actualSlideCount = 30;
    const emittedSteps: Array<{ title: string; verified?: boolean }> = [];
    handlePresentationToolResult({
      state, toolName: 'presentation_render_previews', callArgs: { filePath: fakePptx },
      callPayload: '{}', taskId: 't-m', canSeeImages: true,
      requirements: { requestedSlideCount: 30, requiredContent: [], requestedVisualQA: false },
      res: {
        ok: false, status: 'error', toolName: 'presentation_render_previews', source: 'local_fs', durationMs: 1,
        verified: false, text: '', error: 'Windows PowerPoint COM required for native slide preview export.',
        raw: { visualQaStatus: 'SKIPPED', pngCount: 0, expectedPngCount: 30 },
      },
      emitToolStep: (s) => emittedSteps.push({ title: s.title, verified: s.verified }),
    });
    const report = finalizePresentationReport(state, { requestedSlideCount: 30, requiredContent: [], requestedVisualQA: false }, () => {});
    expect(report?.visualQaStatus).toBe('SKIPPED');
    expect(report?.overallStatus).toBe('COMPLETED');
    expect(report?.completionLevel).toBe('COMPLETED');
    expect(report?.fullyVerified).toBe(false);
    expect(emittedSteps.every((s) => s.verified !== true)).toBe(true);
  });

  it('N & O: verifies complete PNG set as PASSED and incomplete PNG set as PARTIALLY_VERIFIED', async () => {
    const complete = evaluatePresentationCompletion({
      ooxmlValid: true, contentQaPassed: true, fileExists: true,
      requestedSlideCount: 3, actualSlideCount: 3,
      requestedVisualQA: true, visualQaStatus: 'PASSED', pngCount: 3, expectedPngCount: 3,
    });
    expect(complete.overallStatus).toBe('COMPLETED');
    expect(complete.visualQaStatus).toBe('PASSED');

    const partial = evaluatePresentationCompletion({
      ooxmlValid: true, contentQaPassed: true, fileExists: true,
      requestedSlideCount: 3, actualSlideCount: 3,
      requestedVisualQA: true, visualQaStatus: 'PARTIALLY_VERIFIED', pngCount: 2, expectedPngCount: 3,
    });
    expect(partial.overallStatus).toBe('PARTIALLY_COMPLETED');
    expect(partial.visualQaStatus).toBe('PARTIALLY_VERIFIED');
  });

  it('P: task without explicit slide count does NOT force 30 slides', async () => {
    const req = extractPresentationRequirements('Stwórz prezentację o AI');
    expect(req.requestedSlideCount).toBeUndefined();
    const check = validatePresentationSpec(makeSpec(5), req);
    expect(check.valid).toBe(true);
  });

  it('Q: Emergency Stop halts continuation immediately', async () => {
    killSwitch.activate('test stop during repair');
    const cont = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: 'b', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'openrouter', modelId: 'openai/gpt-4o-mini' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.3, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Napraw liczbę slajdów' }],
      initialRawText: 'Poprawiam...',
      requiredTools: ['presentation'],
      knownTools: new Set(['presentation_create']),
      activeProvider: 'openrouter', activeModelId: 'openai/gpt-4o-mini',
    });
    expect(cont.status).toBe('stopped');
    expect(cont.attempts).toBe(0);
    expect(routeChatStream).not.toHaveBeenCalled();
  });

  it('R: mergeSlideBatches preserves order, deduplicates repeated slides, and verifies target count', () => {
    const batch1 = Array.from({ length: 10 }, (_, i) => makeSlide(i));
    const batch2 = [makeSlide(9), ...Array.from({ length: 10 }, (_, i) => makeSlide(i + 10))]; // duplicate slide 10
    const batch3 = Array.from({ length: 10 }, (_, i) => makeSlide(i + 20));
    const merged = mergeSlideBatches([batch1, batch2, batch3], 30);
    expect(merged.complete).toBe(true);
    expect(merged.slides).toHaveLength(30);
    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.missingCount).toBe(0);
  });

  it('S: JSON serialization and safeParseToolArgs remain intact with large 30-slide Polish payload', async () => {
    const spec = makeSpec(30, 'ChatGPT Dots — Żółć i ąęćłńóśźż');
    const raw = JSON.stringify({ outputPath: path.join(TMP_DIR, 's.pptx'), spec, applyEffects: true });
    const parsed = safeParseToolArgs(raw);
    expect(parsed.args).not.toBeNull();
    expect((parsed.args?.spec as PresentationSpec).slides).toHaveLength(30);
    const sha = createHash('sha256').update(raw).digest('hex');
    expect(sha).toHaveLength(64);
  });
});
