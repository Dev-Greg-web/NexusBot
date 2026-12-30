import { describe, expect, it, vi } from 'vitest';
import { createPresentationLoopState, handlePresentationToolResult } from '../../modules/presentations/presentationLoopGuard.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';

describe('presentation preview cumulative coverage', () => {
  it('passes after all slides were delivered in six-image batches', () => {
    const state = createPresentationLoopState();
    state.phase = 'render';
    state.outputPath = 'C:/test/deck.pptx';
    state.inspectedValid = true;
    state.ooxmlValid = true;
    state.actualSlideCount = 30;
    const emitToolStep = vi.fn();

    for (let batch = 0; batch < 5; batch += 1) {
      const attachedSlideIndices = Array.from({ length: 6 }, (_value, index) => batch * 6 + index + 1);
      const result: ComputerToolResult = {
        ok: true,
        status: 'executed',
        toolName: 'presentation_render_previews',
        source: 'local_fs',
        text: '',
        images: attachedSlideIndices.map(() => ({ mimeType: 'image/png', data: 'cG5n' })),
        raw: { visualQaStatus: 'PARTIALLY_VERIFIED', pngCount: 30, totalSlides: 30, attachedSlideIndices },
        verified: false,
        durationMs: 1,
      };
      const outcome = handlePresentationToolResult({
        state,
        toolName: 'presentation_render_previews',
        callArgs: { filePath: state.outputPath },
        callPayload: '{}',
        res: result,
        taskId: 'cumulative-preview-test',
        canSeeImages: true,
        emitToolStep,
      });
      expect(outcome.failed).toBe(false);
      expect(state.visualQaStatus).toBe(batch === 4 ? 'PASSED' : 'PARTIALLY_VERIFIED');
    }

    expect(state.renderedSlides.size).toBe(30);
    expect(state.visualReviewImageDelivered).toBe(true);
  });
});
