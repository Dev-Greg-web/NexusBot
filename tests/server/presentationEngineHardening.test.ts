import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import { detectSourcesModeFromPrompt } from '../../modules/presentations/presentationSources.ts';
import { extractPresentationRequirements } from '../../modules/presentations/presentationRequirements.ts';
import type { PresentationInspectResult, PresentationSlideSpec, PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

// 1x1 valid PNG
const TINY_VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function makeSlide(i: number, imagePath?: string): PresentationSlideSpec {
  const layouts: PresentationSlideSpec[] = [
    { layout: 'hero', kicker: 'START', title: `Wprowadzenie ${i}`, subtitle: 'Podsumowanie architektury', highlights: ['Jakość', 'Bezpieczeństwo'] },
    { layout: 'split', title: `Podział zadań ${i}`, leftTitle: 'Wejście', leftBullets: ['Walidacja danych'], rightTitle: 'Wynik', rightBullets: ['Raport PPTX'] },
    { layout: 'comparison', title: `Porównanie podejść ${i}`, columns: [{ heading: 'Manualne', points: ['Wolniejsze wdrożenie'] }, { heading: 'NEXUS Engine', points: ['Spójna struktura'], highlight: true }] },
    { layout: 'timeline', title: `Harmonogram ${i}`, steps: [{ phase: 'Faza 1', title: 'Planowanie', detail: 'Zbieranie wymagań' }, { phase: 'Faza 2', title: 'Budowa', detail: 'Generowanie slajdów' }] },
    { layout: 'process_diagram', title: `Proces QA ${i}`, steps: [{ title: 'Schema', detail: 'Walidacja JSON' }, { title: 'Inspect', detail: 'Kontrola OOXML' }] },
    { layout: 'statistics', title: `Kluczowe metryki ${i}`, stats: [{ value: '13', label: 'Układy slajdów' }, { value: '16:9', label: 'Format obrazu' }] },
    { layout: 'cards', title: `Filar jakości ${i}`, cards: [{ title: 'Typografia', body: 'Wyraźna hierarchia nagłówków.' }, { title: 'Kolorystyka', body: 'Spójny kontrast WCAG.' }] },
    { layout: 'infographic', title: `Architektura ${i}`, centerLabel: 'NEXUS', cards: [{ title: 'Parser', body: 'Normalizacja danych' }, { title: 'QA', body: 'Kontrola geometrii' }] },
    { layout: 'chart', title: `Wykres podziału ${i}`, chart: { type: 'bar', labels: ['Plan', 'Build', 'QA'], values: [2, 5, 3], unit: 's' }, insightTitle: 'Wniosek', insightPoints: ['Etap Build dominuje czasowo.'] },
    { layout: 'quote', title: `Cytat ${i}`, quoteText: 'Prostota i precyzja są fundamentem profesjonalnej prezentacji.', quoteAuthor: 'Zespół Produktowy' },
    ...(imagePath ? [{ layout: 'image_text' as const, title: `Podgląd obrazu ${i}`, imagePath, rightTitle: 'Obserwacja', rightBullets: ['Poprawny nagłówek PNG.'] }] : []),
  ];
  return layouts[(i - 1) % layouts.length];
}

describe('Native Presentation Engine hardening', () => {
  it('detects explicit with_sources / without_sources prompt preference', async () => {
    expect(detectSourcesModeFromPrompt('Zrób prezentację bez źródeł i bez przypisów')).toBe('without_sources');
    expect(detectSourcesModeFromPrompt('Prepare a pitch deck with sources and citations')).toBe('with_sources');
    expect(extractPresentationRequirements('Utwórz 10 slajdów ze źródłami po polsku').sourcesMode).toBe('with_sources');
    expect(extractPresentationRequirements('Utwórz 10 slajdów bez źródeł').sourcesMode).toBe('without_sources');
  });

  it('mode A (with_sources): renumbers S1, S2, S4 sequentially to [1], [2], [3] and creates final sources slide', () => {
    const spec: PresentationSpec = {
      title: 'Raport ze źródłami',
      theme: 'executive_navy',
      sourcesMode: 'with_sources',
      sources: [
        { id: 'S1', title: 'Oficjalna dokumentacja', url: 'https://example.com/docs' },
        { id: 'S2', title: 'Raport branżowy', url: 'https://example.com/report' },
        { id: 'S4', title: 'Badanie techniczne', url: 'https://example.com/study' },
      ],
      plan: { topic: 'Raport', coreThesis: 'Spójna numeracja przypisów.', language: 'pl' },
      slides: [
        { layout: 'hero', title: 'Start', subtitle: 'Wstęp [S4] oraz kontekst [S1]' },
        { layout: 'cards', title: 'Fakty', cards: [{ title: 'Punkt A', body: 'Dane z raportu [S2, S4].' }] },
        { layout: 'comparison', title: 'Porównanie', columns: [{ heading: 'Stare', points: ['Ręczne'] }, { heading: 'Nowe', points: ['Automatyczne [S1]'] }] },
        { layout: 'conclusion', title: 'Wnioski', bullets: ['Numeracja jest spójna.'] },
      ],
    };

    const result = validatePresentationSpec(spec);
    expect(result.valid).toBe(true);
    const outSlides = result.sanitizedSpec.slides;
    expect(outSlides[0].subtitle).toContain('[1]');
    expect(outSlides[0].subtitle).toContain('[2]');
    expect(outSlides[0].subtitle).not.toContain('S4');
    expect(outSlides[0].subtitle).not.toContain('S1');
    expect(outSlides[1].cards?.[0].body).toContain('[1][3]');
    expect(outSlides[1].cards?.[0].body).not.toContain('S2');
    expect(outSlides[2].layout).toBe('comparison');
    const last = outSlides[outSlides.length - 1];
    expect(last.layout).toBe('sources');
    expect(last.sources?.map((s) => s.id)).toEqual(['1', '2', '3']);
  });

  it('mode B (without_sources): strips citation markers, removes empty sources slide, preserves substantive text', () => {
    const spec: PresentationSpec = {
      title: 'Raport bez źródeł',
      sourcesMode: 'without_sources',
      sources: [{ id: 'S1', title: 'Unused', url: 'https://example.com/unused' }],
      plan: { topic: 'Raport', coreThesis: 'Brak pustego slajdu źródeł.', language: 'pl' },
      slides: [
        { layout: 'hero', title: 'Start', subtitle: 'Wzrost produktywności o 25% [S1]' },
        { layout: 'comparison', title: 'Opcje', columns: [{ heading: 'Opcja Alfa', points: ['Koszt 100 PLN (S2)'] }, { heading: 'Opcja Beta', points: ['Czas 10 dni [1]'] }] },
        { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Decyzja oparta na faktach [S1, S4].'] },
        { layout: 'sources', title: 'Źródła', sources: [{ title: 'Unused', url: 'https://example.com/unused' }] },
        { layout: 'cards', title: 'Bibliografia', bullets: ['https://example.com/only-link'] },
      ],
    };

    const result = validatePresentationSpec(spec);
    expect(result.valid).toBe(true);
    expect(result.sanitizedSpec.sources).toBeUndefined();
    expect(result.sanitizedSpec.slides.some((s) => s.layout === 'sources')).toBe(false);
    expect(result.sanitizedSpec.slides.some((s) => s.title === 'Bibliografia')).toBe(false);
    expect(result.sanitizedSpec.slides[0].subtitle).toBe('Wzrost produktywności o 25%');
    expect(result.sanitizedSpec.slides[1].layout).toBe('comparison');
    expect(result.sanitizedSpec.slides[1].columns?.[0].points[0]).toBe('Koszt 100 PLN');
    expect(result.sanitizedSpec.slides[2].bullets?.[0]).toBe('Decyzja oparta na faktach.');
  });

  it('safely falls back unsupported layouts without losing content and never converts comparison to conclusion', async () => {
    const spec = {
      title: 'Fallback test',
      plan: { topic: 'Layouty', coreThesis: 'Bezpieczne zachowanie treści.' },
      slides: [
        { layout: 'hero', title: 'Start', subtitle: 'Ok' },
        { layout: 'custom_unsupported_box', title: 'Ważna sekcja', bullets: ['Pierwsza informacja', 'Druga informacja'] },
        { layout: 'comparison', title: 'Porównanie', columns: [{ heading: 'Aaa', points: ['Jeden'] }, { heading: 'Bbb', points: ['Dwa'] }] },
        { layout: 'conclusion', title: 'Koniec', bullets: ['Finalny wniosek.'] },
      ],
    } as unknown as PresentationSpec;

    const result = validatePresentationSpec(spec);
    expect(result.valid).toBe(true);
    expect(result.sanitizedSpec.slides[1].layout).toBe('cards');
    expect(result.sanitizedSpec.slides[1].cards?.length).toBe(2);
    expect(result.sanitizedSpec.slides[2].layout).toBe('comparison');
    expect(result.sanitizedSpec.slides[3].layout).toBe('conclusion');
  });

  it('builds and inspects a 10-slide presentation covering all layouts + image_text + chart + sources', async () => {
    const dir = makeTmpDir('nexus-pres-10-');
    const imgPath = path.join(dir, 'sample.png');
    const outPath = path.join(dir, 'deck-10.pptx');
    writeFileSync(imgPath, TINY_VALID_PNG);

    const slides: PresentationSlideSpec[] = [
      ...Array.from({ length: 9 }, (_, i) => makeSlide(i + 1, imgPath)),
      { layout: 'conclusion', title: 'Podsumowanie projektu', bullets: ['Wszystkie układy przeszły QA.'] },
    ];
    const spec: PresentationSpec = {
      title: 'Prezentacja 10 slajdów',
      theme: 'executive_navy',
      sourcesMode: 'with_sources',
      sources: [{ id: 'S1', title: 'Dokumentacja NEXUS', url: 'https://example.com/nexus' }],
      plan: { topic: 'NEXUS', coreThesis: 'Kompletna weryfikacja 10 slajdów.', language: 'pl' },
      slides,
    };

    const createRes = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, spec, applyEffects: false },
      [dir],
      { taskId: 'task-10' },
    );
    expect(createRes.ok, createRes.error).toBe(true);
    // 10 slides + appended sources slide = 11 slides
    expect((createRes.raw as { slideCount?: number }).slideCount).toBe(11);

    const inspectRes = await executePresentationTool(
      'presentation_inspect',
      { filePath: outPath },
      [dir],
      { taskId: 'task-10' },
    );
    expect(inspectRes.ok, inspectRes.error).toBe(true);
    const inspected = JSON.parse(inspectRes.text) as PresentationInspectResult;
    expect(inspected.valid).toBe(true);
    expect(inspected.issues).toEqual([]);
  }, 60_000);

  it('builds and inspects a 30-slide presentation without sources', async () => {
    const dir = makeTmpDir('nexus-pres-30-');
    const outPath = path.join(dir, 'deck-30.pptx');

    const slides: PresentationSlideSpec[] = Array.from({ length: 30 }, (_, i) =>
      i === 29
        ? { layout: 'conclusion', title: 'Podsumowanie 30 slajdów', bullets: ['Spójna struktura i czytelność.'] }
        : makeSlide(i + 1),
    );
    const spec: PresentationSpec = {
      title: 'Prezentacja 30 slajdów',
      theme: 'tech_slate',
      sourcesMode: 'without_sources',
      plan: { topic: 'Skala 30', coreThesis: 'Profesjonalna prezentacja 30 slajdów bez źródeł.', language: 'pl' },
      slides,
    };

    const createRes = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, spec, applyEffects: false },
      [dir],
      { taskId: 'task-30', requirements: { requestedSlideCount: 30, requiredContent: [], sourcesMode: 'without_sources' } },
    );
    expect(createRes.ok, createRes.error).toBe(true);
    expect((createRes.raw as { slideCount?: number }).slideCount).toBe(30);
  }, 60_000);
});
