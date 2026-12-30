import { describe, expect, it } from 'vitest';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { normalizePresentationArgs } from '../../modules/presentations/presentationNormalizer.ts';
import { normalizeOutlineAndSynthesizeSlides } from '../../modules/presentations/presentationOutlineMapper.ts';
import { validateAndNormalizeToolArgs } from '../../modules/computer-use/computerUseLocalDispatch.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { ALL_SLIDE_LAYOUTS } from '../../modules/presentations/presentationTypes.ts';

const createTool = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!;

describe('presentationCreateSchema regression', () => {
  it('maps spec.plan.slideOutline[].title to spec.slides and cleans outline keys before strict validation', () => {
    const raw = {
      outputPath: 'C:/tmp/demo.pptx',
      applyEffects: true,
      spec: {
        title: 'AI Strategy 2026',
        plan: {
          topic: 'Enterprise AI Strategy',
          coreThesis: 'Focus on measurable workflows.',
          slideOutline: [
            { slideNumber: 1, layout: 'hero', title: 'AI Strategy 2026', purpose: 'Open the presentation', keyMessage: 'Focus on measurable workflows.' },
            { slideNumber: 2, layout: 'comparison', title: 'Build vs Buy', purpose: 'Compare options', keyMessage: 'Hybrid wins on speed and control.' },
            { slideNumber: 3, layout: 'conclusion', title: 'Next Steps', purpose: 'Action plan', keyMessage: 'Start pilot in Q1.' },
          ],
        },
      },
    };

    const normalized = normalizePresentationArgs(raw).args;
    const spec = normalized.spec as { plan: { slideOutline: Array<Record<string, unknown>> }; slides: Array<Record<string, unknown>> };
    expect(spec.slides).toHaveLength(3);
    expect(spec.slides[0].layout).toBe('hero');
    expect(spec.slides[0].title).toBe('AI Strategy 2026');
    expect(spec.slides[1].layout).toBe('cards'); // structured fallback without fabricated columns
    expect(spec.plan.slideOutline.every((item) => !('title' in item))).toBe(true);

    const validation = validateToolArgs(createTool.inputSchema, normalized);
    expect(validation.valid).toBe(true);
  });

  it('rejects missing spec.slides when slideOutline is empty or absent', () => {
    const res = validateAndNormalizeToolArgs(createTool, {
      outputPath: 'C:/tmp/demo.pptx',
      applyEffects: true,
      spec: {
        title: 'Empty',
        plan: { topic: 'Topic', coreThesis: 'Thesis', slideOutline: [] },
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('spec.slides');
      expect(res.error).toContain('NEVER put "title" inside spec.plan.slideOutline[]');
    }
  });

  it('does not mask unknown layouts in slideOutline', () => {
    const result = normalizeOutlineAndSynthesizeSlides({
      title: 'Bad Layout',
      plan: {
        topic: 'Topic',
        coreThesis: 'Thesis',
        slideOutline: [{ slideNumber: 1, layout: 'unknown', title: 'Oops', purpose: 'Test', keyMessage: 'Test' }],
      },
    }, new Set(ALL_SLIDE_LAYOUTS));
    const slides = result.spec.slides as Array<{ layout: string }>;
    expect(slides[0].layout).toBe('unknown');

    const validation = validateToolArgs(createTool.inputSchema, {
      outputPath: 'C:/tmp/demo.pptx',
      applyEffects: true,
      spec: result.spec,
    });
    expect(validation.valid).toBe(false);
  });

  it('keeps direct validateToolArgs strict for top-level unknown fields and missing applyEffects', () => {
    const v1 = validateToolArgs(createTool.inputSchema, {
      outputPath: 'C:/tmp/demo.pptx',
      extra: true,
      spec: { title: 'T', plan: { topic: 'T', coreThesis: 'C' }, slides: [{ layout: 'hero', title: 'H' }] },
    });
    expect(v1.valid).toBe(false);
  });
});
