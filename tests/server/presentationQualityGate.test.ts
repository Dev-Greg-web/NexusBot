import { describe, expect, it } from 'vitest';
import {
  auditSlideLayoutSpec,
  evaluateFinalAcceptance,
  pickReadableTextColor,
  repairSpecForQualityGate,
  wcagContrastRatio,
} from '../../modules/presentations/presentationQualityGate.ts';
import { resolvePalette } from '../../modules/presentations/presentationPlanner.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const baseDeck = (slides: PresentationSpec['slides'], customPalette?: PresentationSpec['customPalette']): PresentationSpec => ({
  title: 'Test Deck',
  theme: 'executive_navy',
  customPalette,
  plan: { topic: 'Versace Eros Flame', coreThesis: 'Kompleksowa analiza produktu i strategii marki.', language: 'pl' },
  slides,
});

describe('Presentation Quality Gate (permanent, topic-agnostic)', () => {
  it('1. passes a clean valid presentation with no layout/contrast errors', () => {
    const spec = baseDeck([
      { layout: 'hero', title: 'Versace Eros Flame', subtitle: 'Kompozycja i strategia rynkowa', badges: ['Premium', '2026'] },
      { layout: 'statistics', title: 'Wyniki', stats: [{ value: '24/7', label: 'Dostępność', detail: 'Kanały globalne' }, { value: '92%', label: 'Satysfakcja', detail: 'Badanie klientów' }] },
      { layout: 'infographic', title: 'Filary', centerLabel: 'Eros Flame', cards: [{ title: 'Nuty', body: 'Cytrusy i pieprz.' }, { title: 'Baza', body: 'Wanilia i cedr.' }] },
    ]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.passed).toBe(true);
    expect(res.errors).toHaveLength(0);
    expect(res.checkedSlides).toBe(3);
  });

  it('2. flags a very long Polish heading as a layout warning', () => {
    const spec = baseDeck([{
      layout: 'hero',
      title: 'Kompleksowa i bardzo szczegółowa analiza architektoniczna współczesnych systemów sztucznej inteligencji w przedsiębiorstwach',
      subtitle: 'Podtytuł',
    }]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.warnings.some((w) => w.code === 'LONG_TITLE')).toBe(true);
  });

  it('3. flags a long subtitle risking crowding body content', () => {
    const spec = baseDeck([{
      layout: 'cards',
      title: 'Karty',
      subtitle: 'Bardzo rozbudowany podtytuł opisujący wszystkie aspekty prezentacji, metodologię badań, kontekst rynkowy, ograniczenia technologiczne oraz wnioski strategiczne dla zarządu firmy.',
      cards: [{ title: 'A', body: 'Krótki opis.' }],
    }]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.warnings.some((w) => w.code === 'LONG_SUBTITLE')).toBe(true);
  });

  it('4. flags an overly long card body that overflows safe fit', () => {
    const spec = baseDeck([{
      layout: 'cards',
      title: 'Przepełniona karta',
      cards: [{ title: 'Opis', body: 'A'.repeat(260) }],
    }]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.passed).toBe(false);
    expect(res.errors.some((e) => e.code === 'CARD_BODY_OVERFLOW')).toBe(true);
  });

  it('5. adapts statistics label/value checks across different card counts (2 vs 4)', () => {
    const twoCards = baseDeck([{ layout: 'statistics', title: 'S', stats: [{ value: 'Multi-task', label: 'Krótka etykieta' }, { value: '100%', label: 'Zasięg' }] }]);
    const fourCards = baseDeck([{
      layout: 'statistics', title: 'S',
      stats: [
        { value: 'Synergia', label: 'Połączenie wiedzy i AI' },
        { value: 'Fast AI', label: 'Szybka odpowiedź i bieżąca sygnalizacja statusu' },
        { value: '24/7', label: 'Dostępność' },
        { value: 'Multi-task', label: 'Obsługa różnorodnych zadań tekstowych i kodowych' },
      ],
    }]);
    expect(auditSlideLayoutSpec(twoCards, resolvePalette(twoCards)).errors).toHaveLength(0);
    const res4 = auditSlideLayoutSpec(fourCards, resolvePalette(fourCards));
    expect(res4.errors.filter((e) => e.code === 'STAT_LABEL_OVERFLOW').length).toBeGreaterThanOrEqual(2);
    expect(res4.warnings.some((w) => w.code === 'STAT_VALUE_WRAP')).toBe(true);
  });

  it('6. detects hero vertical overlap between subtitle, content and badges', () => {
    const spec = baseDeck([{
      layout: 'hero',
      title: 'ChatGPT Dots',
      subtitle: 'Kompleksowa analiza architektury, sposobów dostępu, zastosowań biznesowych oraz wyzwań bezpieczeństwa — Szybka synteza i analiza danych. Wszechstronność zastosowań branżowych.',
      content: 'Współczesne modele konwersacyjne AI redefiniują sposób pracy z informacją. Sygnalizacja stanu przetwarzania oraz intuicyjna interakcja stanowią klucz do efektywnej współpracy człowieka ze sztuczną inteligencją.',
      badges: ['AI Technology', 'ChatGPT Ecosystem', '2026'],
    }]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.errors.some((e) => e.code === 'HERO_VERTICAL_OVERFLOW')).toBe(true);
  });

  it('7. flags infographic centerLabel exceeding safe circle width', () => {
    const spec = baseDeck([{
      layout: 'infographic',
      title: 'Filary',
      centerLabel: 'Podsumowanie Kluczowych Filarów Technologii',
      cards: [{ title: '1', body: 'Opis 1' }, { title: '2', body: 'Opis 2' }],
    }]);
    const res = auditSlideLayoutSpec(spec, resolvePalette(spec));
    expect(res.warnings.some((w) => w.code === 'INFOGRAPHIC_CENTER_OVERFLOW')).toBe(true);
  });

  it('8. detects low contrast and selects readable foreground color', () => {
    const spec = baseDeck([{
      layout: 'comparison',
      title: 'Porównanie',
      columns: [{ heading: 'A', points: ['p1'] }, { heading: 'B', points: ['p2'], highlight: true }],
    }], { bg: '#0F172A', surface: '#1E293B', textPrimary: '#F8FAFC', accent: '#22D3EE' });
    const palette = resolvePalette(spec);
    const res = auditSlideLayoutSpec(spec, palette);
    expect(res.warnings.some((w) => w.code === 'ACCENT_HEADER_LOW_CONTRAST')).toBe(true);
    expect(pickReadableTextColor('#22D3EE')).toBe('#0F172A');
    expect(wcagContrastRatio('#0F172A', '#22D3EE')!).toBeGreaterThan(8);
  });

  it('9. automatically repairs hero subtitle overflow without deleting any content', () => {
    const spec = baseDeck([{
      layout: 'hero',
      title: 'ChatGPT Dots',
      subtitle: 'Kompleksowa analiza architektury, sposobów dostępu, zastosowań biznesowych oraz wyzwań bezpieczeństwa — Szybka synteza i analiza danych. Wszechstronność zastosowań.',
      content: 'Współczesne modele konwersacyjne AI redefiniują sposób pracy z informacją.',
      badges: ['AI', 'Dots'],
    }]);
    const repaired = repairSpecForQualityGate(spec, resolvePalette(spec), 2);
    expect(repaired.repairsApplied.length).toBeGreaterThan(0);
    expect(repaired.spec.slides[0].content).toContain('Szybka synteza');
    expect(repaired.spec.slides[0].subtitle).toContain('Kompleksowa analiza');
    expect(repaired.regressed).toBe(false);
    expect(repaired.succeeded).toBe(true);
  });

  it('10. reports unsuccessful repair when a non-repairable error persists', () => {
    const spec = baseDeck([{
      layout: 'cards',
      title: 'Karty',
      cards: [{ title: 'Zbyt długi opis', body: 'X'.repeat(300) }],
    }]);
    const repaired = repairSpecForQualityGate(spec, resolvePalette(spec), 2);
    expect(repaired.succeeded).toBe(false);
    expect(repaired.after.errors.some((e) => e.code === 'CARD_BODY_OVERFLOW')).toBe(true);
  });

  it('11. blocks COMPLETED when repair failed or regressed', () => {
    const acc = evaluateFinalAcceptance({
      fileExists: true, ooxmlValid: true, contentQaPassed: true,
      requestedSlideCount: 3, actualSlideCount: 3,
      visualQaStatus: 'PASSED', renderedSlideIndices: [1, 2, 3], expectedSlideCount: 3,
      repairRegressed: true,
    });
    expect(acc.overallStatus).toBe('FAILED');
    expect(acc.fullyVerified).toBe(false);
    expect(acc.unmetRequirements.some((r) => /new error/i.test(r))).toBe(true);
  });

  it('12. treats incomplete rendering as PARTIALLY_COMPLETED and lists missing slides', () => {
    const acc = evaluateFinalAcceptance({
      fileExists: true, ooxmlValid: true, contentQaPassed: true,
      requestedSlideCount: 5, actualSlideCount: 5,
      visualQaStatus: 'PARTIALLY_VERIFIED', renderedSlideIndices: [1, 2, 3], expectedSlideCount: 5,
    });
    expect(acc.overallStatus).toBe('PARTIALLY_COMPLETED');
    expect(acc.visualCoverage.missingIndices).toEqual([4, 5]);
    expect(acc.fullyVerified).toBe(false);
  });

  it('13. marks partial Visual QA as VISUAL_QA_PARTIAL even when file is valid', () => {
    const acc = evaluateFinalAcceptance({
      fileExists: true, ooxmlValid: true, contentQaPassed: true,
      requestedSlideCount: 30, actualSlideCount: 30,
      requestedVisualQA: true,
      visualQaStatus: 'PARTIALLY_VERIFIED', renderedSlideIndices: [1, 2, 3, 4, 5, 6], expectedSlideCount: 30,
    });
    expect(acc.overallStatus).toBe('PARTIALLY_COMPLETED');
    expect(acc.completionLevel).toBe('VISUAL_QA_PARTIAL');
    expect(acc.visualCoverage.rendered).toBe(6);
    expect(acc.unmetRequirements.some((r) => /6\/30/.test(r))).toBe(true);
  });

  it('14. passes final acceptance only when all slides and checks are verified', () => {
    const acc = evaluateFinalAcceptance({
      fileExists: true, ooxmlValid: true, contentQaPassed: true,
      requestedSlideCount: 4, actualSlideCount: 4,
      requestedEffects: true, effectsSaved: { transitionsCount: 4, animationsCount: 4 },
      requestedVisualQA: true,
      visualQaStatus: 'PASSED', renderedSlideIndices: [1, 2, 3, 4], expectedSlideCount: 4,
    });
    expect(acc.overallStatus).toBe('COMPLETED');
    expect(acc.completionLevel).toBe('FULLY_VERIFIED');
    expect(acc.fullyVerified).toBe(true);
    expect(acc.visualCoverage.complete).toBe(true);
  });

  it('15. blocks COMPLETED when a critical layout error remains', () => {
    const acc = evaluateFinalAcceptance({
      fileExists: true, ooxmlValid: true, contentQaPassed: true,
      requestedSlideCount: 2, actualSlideCount: 2,
      visualQaStatus: 'PASSED', renderedSlideIndices: [1, 2], expectedSlideCount: 2,
      layoutErrors: [{ slide: 1, severity: 'error', category: 'layout', code: 'HERO_VERTICAL_OVERFLOW', message: 'Overlap', autoRepairable: true }],
    });
    expect(acc.overallStatus).toBe('FAILED');
    expect(acc.fullyVerified).toBe(false);
  });
});
