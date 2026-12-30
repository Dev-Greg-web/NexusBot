import { describe, expect, it } from 'vitest';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

function spec(slide: PresentationSpec['slides'][number]): PresentationSpec {
  return {
    title: 'ChatGPT Dots',
    plan: { topic: 'ChatGPT Dots', coreThesis: 'Opis działania i zastosowań.' },
    slides: [slide],
  };
}

const noResearch = 'NO WEB RESEARCH RETRIEVED. Nie ma potwierdzonych danych liczbowych.';

describe('automatic downgrade of ungrounded statistical slides', () => {
  it('converts an unsupported statistics slide to qualitative cards and omits the fabricated value', () => {
    const result = validatePresentationSpec(spec({
      layout: 'statistics', title: 'Wyniki', takeaway: 'Wniosek końcowy',
      stats: [{ value: '92%', label: 'Wynik 92%', detail: 'Poprawa 92% w nieokreślonym teście.', delta: 'Trend rośnie' }],
    }), { requiredContent: [], requestedTopic: 'ChatGPT Dots', groundingContext: noResearch });

    expect(result.valid).toBe(true);
    expect(result.sanitizedSpec.slides[0].layout).toBe('cards');
    expect(result.sanitizedSpec.slides[0].subtitle).toBe('Wniosek końcowy');
    expect(result.sanitizedSpec.slides[0].cards?.[0]).toEqual({
      title: 'Obserwacja jakościowa',
      body: 'Wartość liczbowa pominięta — brak potwierdzenia w dostępnych źródłach. — Trend rośnie',
    });
    expect(result.warnings.some((warning) => warning.includes('Slide 1') && warning.includes('qualitative cards'))).toBe(true);
    expect(JSON.stringify(result.sanitizedSpec.slides[0])).not.toContain('92%');
  });

  it('keeps grounded statistics unchanged', () => {
    const result = validatePresentationSpec(spec({
      layout: 'statistics', title: 'Wyniki',
      stats: [{ value: '92%', label: 'Wynik', detail: 'Wartość z raportu.' }],
    }), { requiredContent: [], requestedTopic: 'ChatGPT Dots', groundingContext: 'Raport źródłowy podaje wynik 92%.' });

    expect(result.valid).toBe(true);
    expect(result.sanitizedSpec.slides[0].layout).toBe('statistics');
    expect(result.sanitizedSpec.slides[0].stats?.[0].value).toBe('92%');
  });

  it('continues to reject ungrounded chart data rather than silently changing the chart', () => {
    const result = validatePresentationSpec(spec({
      layout: 'chart', title: 'Wykres',
      chart: { type: 'bar', labels: ['A'], values: [92], unit: '%' },
    }), { requiredContent: [], requestedTopic: 'ChatGPT Dots', groundingContext: noResearch });

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes('Ungrounded statistical claim'))).toBe(true);
    expect(result.sanitizedSpec.slides[0].layout).toBe('chart');
  });

  it('does not silently downgrade an oversized statistics slide', () => {
    const result = validatePresentationSpec(spec({
      layout: 'statistics', title: 'Wyniki',
      stats: Array.from({ length: 5 }, (_, index) => ({ value: `${index + 1}%`, label: `Metryka ${index + 1}`, detail: 'Opis.' })),
    }), { requiredContent: [], requestedTopic: 'ChatGPT Dots', groundingContext: noResearch });

    expect(result.valid).toBe(false);
    expect(result.sanitizedSpec.slides[0].layout).toBe('statistics');
    expect(result.errors.some((error) => error.includes('statistics supports at most 4'))).toBe(true);
  });
});
