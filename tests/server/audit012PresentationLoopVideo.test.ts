import { describe, expect, it } from 'vitest';
import { parsePythonJsonOutput } from '../../modules/presentations/presentationEngineRunner.ts';
import { supportsVision } from '../../modules/computer-use/computerUseLoop.ts';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

describe('AUDIT-012: Python JSON parsing, vision fallback & slide validation order', () => {
  it('parses JSON safely even when Python prints warning lines before JSON', () => {
    const out = 'WARNING: font cache rebuilt\n{"ok":true,"slides":[]}\n';
    const parsed = parsePythonJsonOutput<{ ok: boolean; slides: unknown[] }>(out);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.ok).toBe(true);

    const bad = parsePythonJsonOutput('Traceback (most recent call last): boom');
    expect(bad.ok).toBe(false);
  });

  it('recognizes known OpenRouter vision models when catalog cache is cold', () => {
    expect(supportsVision('openrouter', 'openai/gpt-4o')).toBe(true);
    expect(supportsVision('openrouter', 'anthropic/claude-3.5-sonnet')).toBe(true);
    expect(supportsVision('openrouter', 'google/gemini-2.5-pro')).toBe(true);
    expect(supportsVision('openrouter', 'meta-llama/llama-3.1-8b-instruct')).toBe(false);
  });

  it('validates requestedSlideCount after normalization removes empty sources slide', () => {
    const spec: PresentationSpec = {
      title: 'Test Deck',
      theme: 'executive_navy',
      sourcesMode: 'without_sources',
      plan: { topic: 'Testing', coreThesis: 'Verify slide count after normalization.', language: 'pl' },
      slides: [
        { layout: 'hero', title: 'Intro', subtitle: 'Start' },
        { layout: 'sources', title: 'Źródła', bullets: [] },
        { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Done'] },
      ],
    };
    const res = validatePresentationSpec(spec, { requestedSlideCount: 3, requiredContent: [], sourcesMode: 'without_sources' });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/Slide count mismatch/i);
  });
});
