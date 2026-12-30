import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { normalizePresentationSlides } from '../../modules/presentations/presentationNormalizer.ts';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import {
  evaluatePresentationCompletion,
  extractPresentationRequirements,
  formatVisualQaStatusNote,
} from '../../modules/presentations/presentationRequirements.ts';
import { createPresentationLoopState, handlePresentationToolResult } from '../../modules/presentations/presentationLoopGuard.ts';
import { continueProseOnlyWorkflow } from '../../modules/computer-use/workflowContinuation.ts';
import type { PresentationSlideSpec, PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

vi.mock('../../modules/router/router.ts', () => ({ routeChatStream: vi.fn() }));
import { routeChatStream } from '../../modules/router/router.ts';

const TMP_DIR = path.resolve('tmp/pres-final-acceptance-tests');

describe('Presentation Engine Final Acceptance Audit (10 Regressions)', () => {
  beforeAll(() => { mkdirSync(TMP_DIR, { recursive: true }); });
  beforeEach(() => { vi.clearAllMocks(); killSwitch.release(); computerUseService.resume(); });
  afterEach(() => { killSwitch.release(); computerUseService.resume(); });
  afterAll(() => { try { rmSync(TMP_DIR, { recursive: true, force: true }); } catch { /* ignore */ } });

  it('1. COMPLETED does NOT mean FULLY_VERIFIED when Visual QA is SKIPPED/NOT_RUN', () => {
    const report = evaluatePresentationCompletion({
      fileExists: true,
      ooxmlValid: true,
      contentQaPassed: true,
      requestedSlideCount: 30,
      actualSlideCount: 30,
      visualQaStatus: 'SKIPPED',
      pngCount: 0,
      expectedPngCount: 30,
    });
    expect(report.overallStatus).toBe('COMPLETED');
    expect(report.completionLevel).toBe('COMPLETED');
    expect(report.fullyVerified).toBe(false);
    expect(formatVisualQaStatusNote(report)).toContain('SKIPPED');
    expect(formatVisualQaStatusNote(report)).toContain('[COMPLETED]');
  });

  it('2. partial Visual QA returns VISUAL_QA_PARTIAL', () => {
    const report = evaluatePresentationCompletion({
      fileExists: true,
      ooxmlValid: true,
      contentQaPassed: true,
      requestedSlideCount: 30,
      actualSlideCount: 30,
      visualQaStatus: 'PARTIALLY_VERIFIED',
      pngCount: 30,
      expectedPngCount: 30,
    });
    expect(report.completionLevel).toBe('VISUAL_QA_PARTIAL');
    expect(report.fullyVerified).toBe(false);
  });

  it('3. full Visual QA with all functional requirements returns FULLY_VERIFIED', () => {
    const report = evaluatePresentationCompletion({
      fileExists: true,
      ooxmlValid: true,
      contentQaPassed: true,
      requestedSlideCount: 30,
      actualSlideCount: 30,
      requestedEffects: true,
      effectsSaved: { transitionsCount: 30, animationsCount: 30 },
      requestedVisualQA: true,
      visualQaStatus: 'PASSED',
      pngCount: 30,
      expectedPngCount: 30,
    });
    expect(report.completionLevel).toBe('FULLY_VERIFIED');
    expect(report.fullyVerified).toBe(true);
    expect(report.unmetRequirements).toHaveLength(0);
  });

  it('4. missing critical requirement blocks COMPLETED and yields FAILED/PARTIALLY_COMPLETED', () => {
    const missingFile = evaluatePresentationCompletion({
      fileExists: false,
      ooxmlValid: false,
      contentQaPassed: false,
      requestedSlideCount: 30,
      actualSlideCount: 0,
      visualQaStatus: 'NOT_RUN',
      pngCount: 0,
      expectedPngCount: 30,
    });
    expect(missingFile.completionLevel).toBe('FAILED');
    expect(missingFile.overallStatus).toBe('FAILED');

    const badCount = evaluatePresentationCompletion({
      fileExists: true,
      ooxmlValid: true,
      contentQaPassed: true,
      requestedSlideCount: 30,
      actualSlideCount: 12,
      visualQaStatus: 'PASSED',
      pngCount: 12,
      expectedPngCount: 12,
    });
    expect(badCount.completionLevel).toBe('FAILED');
    expect(badCount.fullyVerified).toBe(false);
  });

  it('5. STEP 1 placeholder phase is replaced during normalization so it never enters PPTX', () => {
    const slides: Array<Record<string, unknown>> = [{
      layout: 'timeline',
      title: 'Plan wdrożenia',
      steps: [
        { phase: 'STEP 1', title: 'Analiza', detail: 'Zbieramy wymagania.' },
        { phase: 'STEP 2', title: 'Realizacja', detail: 'Budujemy prezentację.' },
      ],
    }];
    const warnings: string[] = [];
    normalizePresentationSlides(slides, warnings, 'Test', 'pl');
    const steps = slides[0].steps as Array<{ phase: string }>;
    expect(steps[0].phase).toBe('Etap 1');
    expect(steps[1].phase).toBe('Etap 2');
    expect(JSON.stringify(slides)).not.toMatch(/STEP\s*1|STEP\s*2/i);
  });

  it('6. timeline without phase receives localized default phase labels', () => {
    const plSlides: Array<Record<string, unknown>> = [{
      layout: 'timeline',
      title: 'Harmonogram',
      steps: [
        { title: 'Start', detail: 'Otwarcie projektu.' },
        { title: 'Finał', detail: 'Weryfikacja wyniku.' },
      ],
    }];
    normalizePresentationSlides(plSlides, [], 'Test', 'pl');
    expect((plSlides[0].steps as Array<{ phase: string }>).map((s) => s.phase)).toEqual(['Etap 1', 'Etap 2']);

    const enSlides: Array<Record<string, unknown>> = [{
      layout: 'process_diagram',
      title: 'Workflow',
      steps: [
        { title: 'Input', detail: 'Collect requirements.' },
        { title: 'Verify', detail: 'Inspect output.' },
      ],
    }];
    normalizePresentationSlides(enSlides, [], 'Test', 'en');
    expect((enSlides[0].steps as Array<{ phase: string }>).map((s) => s.phase)).toEqual(['Stage 1', 'Stage 2']);
  });

  it('7. tracks all 30 slides across five batches of 6 slides to reach PASSED', () => {
    const fakePptx = path.join(TMP_DIR, 'b30.pptx');
    writeFileSync(fakePptx, Buffer.from('PK\x03\x04test', 'binary'));
    const state = createPresentationLoopState();
    state.outputPath = fakePptx;
    state.inspectedValid = true;
    state.ooxmlValid = true;
    state.contentQaPassed = true;
    state.actualSlideCount = 30;
    state.expectedPngCount = 30;

    for (let batch = 0; batch < 5; batch++) {
      const indices = Array.from({ length: 6 }, (_, i) => batch * 6 + i + 1);
      handlePresentationToolResult({
        state,
        toolName: 'presentation_render_previews',
        callArgs: { filePath: fakePptx, slideIndices: indices },
        callPayload: JSON.stringify({ slideIndices: indices }),
        taskId: 't-30-batches',
        canSeeImages: true,
        requirements: { requestedSlideCount: 30, requiredContent: [], requestedVisualQA: true },
        emitToolStep: () => {},
        res: {
          ok: true,
          status: batch === 4 ? 'verified' : 'executed',
          toolName: 'presentation_render_previews',
          source: 'local_fs',
          durationMs: 1,
          verified: batch === 4,
          text: '{}',
          images: indices.map(() => ({ mimeType: 'image/png', data: 'aGVsbG8=' })),
          raw: {
            totalSlides: 30,
            pngCount: 30,
            expectedPngCount: 30,
            attachedSlideIndices: indices,
            visualQaStatus: batch === 4 ? 'PASSED' : 'PARTIALLY_VERIFIED',
          },
        },
      });
    }

    expect(state.renderedSlides.size).toBe(30);
    expect(state.visualQaStatus).toBe('PASSED');
  });

  it('8. failed repair does not produce false COMPLETED or FULLY_VERIFIED', () => {
    const state = createPresentationLoopState();
    state.slideCountRepairCount = 1; // repair already consumed
    const out = handlePresentationToolResult({
      state,
      toolName: 'presentation_create',
      callArgs: { outputPath: path.join(TMP_DIR, 'fail.pptx') },
      callPayload: '{"slides":12}',
      taskId: 't-fail-repair',
      canSeeImages: false,
      requirements: { requestedSlideCount: 30, requiredContent: [] },
      emitToolStep: () => {},
      res: {
        ok: false,
        status: 'error',
        toolName: 'presentation_create',
        source: 'local_fs',
        durationMs: 1,
        verified: false,
        text: '',
        error: 'Slide count mismatch after build: requested exactly 30 slides, but generated PPTX has 12.',
      },
    });
    expect(out.allowRepairTurn).toBe(false);
    expect(out.failed).toBe(true);
  });

  it('9. Emergency Stop halts workflow continuation immediately', async () => {
    killSwitch.activate('final acceptance emergency stop');
    const res = await continueProseOnlyWorkflow({
      routeConfig: {
        botId: 'b', botName: 'B', mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
        fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false,
        params: { temperature: 0.3, maxTokens: 4096 },
      },
      messages: [{ role: 'user', content: 'Utwórz prezentację 30 slajdów' }],
      initialRawText: 'Zaczynam...',
      requiredTools: ['presentation'],
      knownTools: new Set(['presentation_create']),
    });
    expect(res.status).toBe('stopped');
    expect(res.attempts).toBe(0);
    expect(routeChatStream).not.toHaveBeenCalled();
  });

  it('10. existing presentations without explicit slide count still pass validation', () => {
    const req = extractPresentationRequirements('Utwórz prezentację o bezpieczeństwie sieci');
    expect(req.requestedSlideCount).toBeUndefined();
    const spec: PresentationSpec = {
      title: 'Bezpieczeństwo sieci',
      plan: { topic: 'Bezpieczeństwo sieci', coreThesis: 'Warstwowa ochrona zmniejsza ryzyko.' },
      slides: [
        { layout: 'hero', title: 'Wprowadzenie', subtitle: 'Zasady ochrony', badges: ['PL'] },
        { layout: 'cards', title: 'Podstawy', cards: [{ title: 'Segmentacja', body: 'Ograniczanie zasięgu incydentu.' }] },
        { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Regularne audyty i aktualizacje.'] },
      ] as PresentationSlideSpec[],
    };
    const check = validatePresentationSpec(spec, req);
    expect(check.valid).toBe(true);
  });
});
