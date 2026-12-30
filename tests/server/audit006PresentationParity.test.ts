import { describe, expect, it } from 'vitest';
import { evaluateFinalAcceptance } from '../../modules/presentations/presentationQualityGate.ts';
import { evaluatePresentationCompletion, type VisualQaStatus } from '../../modules/presentations/presentationRequirements.ts';

describe('AUDIT-006: parity between evaluateFinalAcceptance and evaluatePresentationCompletion', () => {
  const cases: Array<{
    name: string;
    requestedVisualQA: boolean;
    visualQaStatus: VisualQaStatus;
    renderedSlideIndices: number[];
    actualSlideCount: number;
    requestedSlideCount: number;
  }> = [
    { name: 'SKIPPED (visual QA not requested)', requestedVisualQA: false, visualQaStatus: 'SKIPPED', renderedSlideIndices: [], actualSlideCount: 10, requestedSlideCount: 10 },
    { name: 'SKIPPED (visual QA requested)', requestedVisualQA: true, visualQaStatus: 'SKIPPED', renderedSlideIndices: [], actualSlideCount: 10, requestedSlideCount: 10 },
    { name: 'NOT_RUN (visual QA not requested)', requestedVisualQA: false, visualQaStatus: 'NOT_RUN', renderedSlideIndices: [], actualSlideCount: 10, requestedSlideCount: 10 },
    { name: 'PARTIALLY_VERIFIED', requestedVisualQA: false, visualQaStatus: 'PARTIALLY_VERIFIED', renderedSlideIndices: [1, 2], actualSlideCount: 10, requestedSlideCount: 10 },
    { name: 'PASSED (full coverage)', requestedVisualQA: true, visualQaStatus: 'PASSED', renderedSlideIndices: [1, 2, 3], actualSlideCount: 3, requestedSlideCount: 3 },
    { name: 'FAILED', requestedVisualQA: false, visualQaStatus: 'FAILED', renderedSlideIndices: [], actualSlideCount: 5, requestedSlideCount: 5 },
    { name: 'slide count mismatch', requestedVisualQA: false, visualQaStatus: 'SKIPPED', renderedSlideIndices: [], actualSlideCount: 8, requestedSlideCount: 10 },
  ];

  for (const c of cases) {
    it(`matches on ${c.name}`, () => {
      const a = evaluateFinalAcceptance({
        fileExists: true,
        ooxmlValid: true,
        contentQaPassed: true,
        requestedSlideCount: c.requestedSlideCount,
        actualSlideCount: c.actualSlideCount,
        requestedVisualQA: c.requestedVisualQA,
        visualQaStatus: c.visualQaStatus,
        renderedSlideIndices: c.renderedSlideIndices,
        expectedSlideCount: c.actualSlideCount,
      });
      const b = evaluatePresentationCompletion({
        fileExists: true,
        ooxmlValid: true,
        contentQaPassed: true,
        requestedSlideCount: c.requestedSlideCount,
        actualSlideCount: c.actualSlideCount,
        requestedVisualQA: c.requestedVisualQA,
        visualQaStatus: c.visualQaStatus,
        pngCount: c.renderedSlideIndices.length,
        expectedPngCount: c.actualSlideCount,
      });

      expect(a.overallStatus).toBe(b.overallStatus);
      expect(a.completionLevel).toBe(b.completionLevel);
      expect(a.fullyVerified).toBe(b.fullyVerified);
      if (c.visualQaStatus !== 'PASSED') {
        expect(a.fullyVerified).toBe(false);
      }
    });
  }
});
