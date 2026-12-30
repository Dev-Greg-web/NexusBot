import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizePresentationArgs } from '../../modules/presentations/presentationNormalizer.ts';
import { validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-pres-norm-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

const BASE_PLAN = {
  topic: 'NEXUS Engine Validation',
  coreThesis: 'Strict validation prevents silent data loss across all layouts.',
};

describe('Presentation normalizer & layout contract regressions', () => {
  describe('P1 — chart', () => {
    it('preserves canonical chart object, layout, and all fields', () => {
      const spec: PresentationSpec = {
        title: 'Chart preservation',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'chart',
            title: 'Czas budowy prezentacji',
            chart: {
              type: 'bar',
              title: 'Porównanie metod',
              labels: ['Ręcznie', 'Szablon', 'NEXUS'],
              values: [45, 18, 2],
              unit: 'min',
            },
            insightTitle: 'Kluczowe wnioski',
            insightPoints: ['Redukcja czasu o ponad 90%.', 'Spójna struktura każdego slajdu.'],
          },
        ],
      };

      const res = validatePresentationSpec(spec);
      expect(res.valid).toBe(true);
      const slide = res.sanitizedSpec.slides[0];
      expect(slide.layout).toBe('chart');
      expect(slide.chart).toEqual({
        type: 'bar',
        title: 'Porównanie metod',
        labels: ['Ręcznie', 'Szablon', 'NEXUS'],
        values: [45, 18, 2],
        unit: 'min',
      });
      expect(slide.insightTitle).toBe('Kluczowe wnioski');
      expect(slide.insightPoints).toEqual(['Redukcja czasu o ponad 90%.', 'Spójna struktura każdego slajdu.']);
      expect(res.warnings.some((w) => /unwrapped nested "chart"/i.test(w))).toBe(false);
    });

    it('unwraps an actual nested chart wrapper while keeping the inner chart object intact', async () => {
      const normalized = normalizePresentationArgs({
        outputPath: 'deck.pptx',
        applyEffects: false,
        spec: {
          title: 'Nested chart wrapper',
          plan: BASE_PLAN,
          slides: [
            {
              chart: {
                title: 'Kwartalny wzrost',
                insightTitle: 'Trend',
                insightPoints: ['Stały przyrost w Q1–Q3.'],
                chart: {
                  type: 'line',
                  labels: ['Q1', 'Q2', 'Q3'],
                  values: [12, 19, 27],
                  unit: '%',
                },
              },
            },
          ],
        },
      });
      const slide = (normalized.args.spec as { slides: Array<Record<string, unknown>> }).slides[0];
      expect(slide.layout).toBe('chart');
      expect(slide.title).toBe('Kwartalny wzrost');
      expect(slide.chart).toEqual({
        type: 'line',
        labels: ['Q1', 'Q2', 'Q3'],
        values: [12, 19, 27],
        unit: '%',
      });
      expect(slide.insightTitle).toBe('Trend');
      expect(slide.insightPoints).toEqual(['Stały przyrost w Q1–Q3.']);
    });

    it('still unwraps nested non-chart layout wrappers (e.g. statistics)', async () => {
      const normalized = normalizePresentationArgs({
        outputPath: 'deck.pptx',
        applyEffects: false,
        spec: {
          title: 'Nested statistics wrapper',
          plan: BASE_PLAN,
          slides: [
            {
              statistics: {
                title: 'Kluczowe KPI',
                stats: [{ value: '99.5%', label: 'Dostępność' }],
              },
            },
          ],
        },
      });
      const slide = (normalized.args.spec as { slides: Array<Record<string, unknown>> }).slides[0];
      expect(slide.layout).toBe('statistics');
      expect(slide.title).toBe('Kluczowe KPI');
      expect(slide.stats).toEqual([{ value: '99.5%', label: 'Dostępność' }]);
    });

    it('never downgrades incomplete chart and reports specific validation errors without crashing', async () => {
      const missingChart = validatePresentationSpec({
        title: 'Broken chart',
        plan: BASE_PLAN,
        slides: [{ layout: 'chart', title: 'Brak obiektu chart' }],
      });
      expect(missingChart.valid).toBe(false);
      expect(missingChart.sanitizedSpec.slides[0].layout).toBe('chart');
      expect(missingChart.errors.join(' ')).toMatch(/chart\.labels/i);

      const missingLabels = validatePresentationSpec({
        title: 'Broken chart labels',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'chart',
            title: 'Brak etykiet',
            chart: { type: 'bar', values: [1, 2, 3] } as unknown as NonNullable<PresentationSpec['slides'][number]['chart']>,
          },
        ],
      });
      expect(missingLabels.valid).toBe(false);
      expect(missingLabels.sanitizedSpec.slides[0].layout).toBe('chart');
      expect(missingLabels.errors.join(' ')).toMatch(/chart\.labels/i);

      const mismatched = validatePresentationSpec({
        title: 'Mismatched chart',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'chart',
            title: 'Niezgodna długość danych',
            chart: { type: 'bar', labels: ['A', 'B', 'C'], values: [10, 20] },
          },
        ],
      });
      expect(mismatched.valid).toBe(false);
      expect(mismatched.sanitizedSpec.slides[0].layout).toBe('chart');
      expect(mismatched.errors.join(' ')).toMatch(/matching every chart label/i);
    });

    it('rejects incomplete chart before writing a PPTX file', async () => {
      const dir = makeTempDir();
      const outPptx = path.join(dir, 'incomplete-chart.pptx');
      const res = await executePresentationTool(
        'presentation_create',
        {
          outputPath: outPptx,
          applyEffects: false,
          spec: {
            title: 'Incomplete chart',
            plan: BASE_PLAN,
            slides: [
              {
                layout: 'chart',
                title: 'Niekompletny wykres',
                chart: { type: 'bar', labels: ['Q1', 'Q2'], values: [10] },
              },
            ],
          },
        },
        [dir],
      );
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/matching every chart label/i);
      expect(existsSync(outPptx)).toBe(false);
    });
  });

  describe('P2 — split', () => {
    it('keeps complete split untouched', async () => {
      const res = validatePresentationSpec({
        title: 'Complete split',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'split',
            title: 'Dwa obszary wdrożenia',
            leftTitle: 'Architektura',
            leftBullets: ['Izolowane moduły', 'Jawne kontrakty danych'],
            rightTitle: 'Operacje',
            rightBullets: ['Monitoring błędów', 'Bezpieczne rollbacki'],
          },
        ],
      });
      expect(res.valid).toBe(true);
      expect(res.sanitizedSpec.slides[0]).toMatchObject({
        layout: 'split',
        leftTitle: 'Architektura',
        leftBullets: ['Izolowane moduły', 'Jawne kontrakty danych'],
        rightTitle: 'Operacje',
        rightBullets: ['Monitoring błędów', 'Bezpieczne rollbacki'],
      });
    });

    it('repairs split only from unambiguous explicit 2-column source data', async () => {
      const res = validatePresentationSpec({
        title: 'Unambiguous split repair',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'split',
            title: 'Porównanie dwóch etapów',
            columns: [
              { heading: 'Etap pilotażu', points: ['Mała grupa testowa'] },
              { heading: 'Etap skali', points: ['Stopniowe rozszerzenie'] },
            ],
          },
        ],
      });
      expect(res.valid).toBe(true);
      expect(res.sanitizedSpec.slides[0]).toMatchObject({
        layout: 'split',
        leftTitle: 'Etap pilotażu',
        leftBullets: ['Mała grupa testowa'],
        rightTitle: 'Etap skali',
        rightBullets: ['Stopniowe rozszerzenie'],
      });
    });

    it('never injects Zakres A/B, never splits bullets arbitrarily, and never downgrades incomplete split', () => {
      const res = validatePresentationSpec({
        title: 'Incomplete split',
        plan: BASE_PLAN,
        slides: [
          {
            layout: 'split',
            title: 'Niekompletny podział',
            bullets: ['Punkt pierwszy', 'Punkt drugi', 'Punkt trzeci'],
          },
        ],
      });
      expect(res.valid).toBe(false);
      const slide = res.sanitizedSpec.slides[0];
      expect(slide.layout).toBe('split');
      expect(JSON.stringify(slide)).not.toMatch(/Zakres [AB]/i);
      expect(slide.leftBullets).toBeUndefined();
      expect(slide.rightBullets).toBeUndefined();
      expect(res.errors.join(' ')).toMatch(/leftTitle/i);
      expect(res.errors.join(' ')).toMatch(/rightTitle/i);
      expect(res.errors.join(' ')).toMatch(/leftBullets and rightBullets/i);
    });

    it('rejects incomplete split before writing a PPTX file', async () => {
      const dir = makeTempDir();
      const outPptx = path.join(dir, 'incomplete-split.pptx');
      const res = await executePresentationTool(
        'presentation_create',
        {
          outputPath: outPptx,
          applyEffects: false,
          spec: {
            title: 'Incomplete split',
            plan: BASE_PLAN,
            slides: [
              {
                layout: 'split',
                title: 'Brak prawej kolumny',
                leftTitle: 'Lewa sekcja',
                leftBullets: ['Konkretny punkt'],
              },
            ],
          },
        },
        [dir],
      );
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/rightTitle|leftBullets and rightBullets/i);
      expect(existsSync(outPptx)).toBe(false);
    });
  });

  describe('Remaining layouts — no silent downgrade or placeholder fabrication', () => {
    it.each([
      { layout: 'timeline', title: 'Brak kroków' },
      { layout: 'process_diagram', title: 'Brak etapów' },
      { layout: 'statistics', title: 'Brak metryk' },
      { layout: 'cards', title: 'Brak kart' },
      { layout: 'infographic', title: 'Brak filarów' },
      { layout: 'image_text', title: 'Brak treści' },
      { layout: 'quote', title: 'Tytuł bez cytatu' },
      { layout: 'conclusion', title: 'Brak podsumowania' },
      { layout: 'nonexistent_layout', title: 'Nieznany layout' },
    ] as const)('keeps layout "$layout" intact and fails validation when incomplete', (slideInput) => {
      const res = validatePresentationSpec({
        title: 'Layout integrity check',
        plan: BASE_PLAN,
        slides: [slideInput as unknown as PresentationSpec['slides'][number]],
      });
      expect(res.valid).toBe(false);
      expect(res.sanitizedSpec.slides[0].layout).toBe(slideInput.layout);
      expect(JSON.stringify(res.sanitizedSpec.slides[0])).not.toMatch(/Zakres [AB]|Opcja [12]|Aspekt [AB]|Podsumowanie|Wniosek|Punkt \d+|Element \d+|Kluczowy punkt \d+/i);
    });
  });
});
