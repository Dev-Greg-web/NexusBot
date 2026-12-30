import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeCardIcon } from '../../modules/presentations/presentationIconNormalizer.ts';
import {
  hashPresentationPayload,
  hasRepairableQaErrors,
  MAX_QA_REPAIR_ATTEMPTS,
  repairSpecFromContentQaIssues,
} from '../../modules/presentations/presentationQaRepair.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import type { PresentationInspectResult } from '../../modules/presentations/presentationTypes.ts';

describe('Presentation QA, geometry & auto-repair regressions', () => {
  const tempDirs: string[] = [];
  const makeTemp = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-pres-qa-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  it('1. resolves exact Slide 1 hero overflow (6 badges + long subtitle + long content)', async () => {
    const dir = makeTemp();
    const out = path.join(dir, 'hero-overflow.pptx');
    const res = await executePresentationTool(
      'presentation_create',
      {
        outputPath: out,
        applyEffects: true,
        spec: {
          title: 'ChatGPT Dots — Kompleksowy Przewodnik po Autonomicznych Agentach',
          subtitle: 'Nowa generacja proaktywnych asystentów działających w tle z pełną integracją narzędzi firmowych i kontrolą użytkownika',
          theme: 'executive_navy',
          effects: { enabled: true, transition: 'fade', entranceAnimations: 'subtle' },
          plan: { topic: 'ChatGPT Dots', coreThesis: 'Autonomia z kontrolą użytkownika.', language: 'pl' },
          slides: [
            {
              layout: 'hero',
              title: 'ChatGPT Dots — Kompleksowy Przewodnik',
              subtitle: 'Nowa generacja proaktywnych asystentów działających w tle z pełną integracją narzędzi firmowych i kontrolą użytkownika',
              content: 'Integracja z ponad 4000 aplikacji, Silnik planowania wieloetapowego, Stała pamięć kontekstowa oraz pełna ścieżka audytu bezpieczeństwa.',
              badges: ['AI Agent', '4000+ Integracji', 'Enterprise', 'Pamięć', 'Bezpieczeństwo', 'Automatyzacja'],
            },
          ],
        },
      },
      [dir],
      { taskId: 'qa-slide-1' },
    );
    expect(res.ok, res.error).toBe(true);
    expect(existsSync(out)).toBe(true);
    const insp = await executePresentationTool('presentation_inspect', { filePath: out }, [dir], { taskId: 'qa-slide-1' });
    expect(insp.ok, insp.error).toBe(true);
    const raw = insp.raw as PresentationInspectResult;
    expect(raw.issues.filter((i) => i.code === 'TEXT_OVERFLOW' || i.code === 'EFFECTIVE_TEXT_OVERLAP')).toHaveLength(0);
  }, 60_000);

  it('2. resolves exact Slide 17 comparison multi-line heading + subtitle overlap', async () => {
    const dir = makeTemp();
    const out = path.join(dir, 'comparison-slide17.pptx');
    const res = await executePresentationTool(
      'presentation_create',
      {
        outputPath: out,
        applyEffects: true,
        spec: {
          title: 'Porównanie środowisk wdrożeniowych',
          theme: 'tech_slate',
          effects: { enabled: true, transition: 'fade', entranceAnimations: 'subtle' },
          plan: { topic: 'Wdrożenia', coreThesis: 'Dobór środowiska według ryzyka.', language: 'pl' },
          slides: [
            {
              layout: 'comparison',
              title: 'Gdzie warto używać ChatGPT Dots, a gdzie nie?',
              subtitle: 'Porównanie wymagań bezpieczeństwa, regulacji i operacyjnej autonomii.',
              columns: [
                {
                  heading: 'Zespoły Produktowe i Operacyjne',
                  subtitle: 'Środowiska chmurowe SaaS',
                  points: ['Szybka automatyzacja powtarzalnych zadań.', 'Integracja z kalendarzem, pocztą i dokumentami.'],
                  highlight: true,
                },
                {
                  heading: 'Środowiska Regulowane i Finansowe',
                  subtitle: 'Wymagany audyt i kontrola dostępu',
                  points: ['Konieczna weryfikacja przez człowieka.', 'Ograniczone uprawnienia do danych wrażliwych.'],
                },
                {
                  heading: 'Środowiska o Ekstremalnym Rygorze Data-Privacy',
                  subtitle: 'Sektory zamknięte i militarne',
                  points: ['Brak dostępu do zewnętrznych chmur publicznych.', 'Wymagana pełna izolacja sieciowa air-gap.'],
                },
              ],
            },
          ],
        },
      },
      [dir],
      { taskId: 'qa-slide-17' },
    );
    expect(res.ok, res.error).toBe(true);
    const insp = await executePresentationTool('presentation_inspect', { filePath: out }, [dir], { taskId: 'qa-slide-17' });
    expect(insp.ok, insp.error).toBe(true);
    const raw = insp.raw as PresentationInspectResult;
    expect(raw.issues.filter((i) => i.code === 'TEXT_OVERFLOW' || i.code === 'EFFECTIVE_TEXT_OVERLAP' || i.code === 'TEXT_OVERLAP')).toHaveLength(0);
  }, 60_000);

  it('3. detects out-of-bounds shapes via real cmd_inspect QA', async () => {
    const dir = makeTemp();
    const out = path.join(dir, 'oob.pptx');
    const pyScript = `
from pptx import Presentation
from pptx.util import Inches
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
slide = prs.slides.add_slide(prs.slide_layouts[6])
tb = slide.shapes.add_textbox(Inches(1.0), Inches(7.2), Inches(6.0), Inches(0.8))
tb.text_frame.text = "Element exiting slide bottom edge intentionally for QA test."
prs.save(r"${out}")
`;
    const pyPath = path.join(dir, 'make_oob.py');
    writeFileSync(pyPath, pyScript, 'utf8');
    execFileSync('python', [pyPath], { timeout: 15_000 });
    const raw = execFileSync('python', [path.resolve('scripts/presentation_engine.py'), 'inspect', '--file', out], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    const inspected = JSON.parse(raw) as PresentationInspectResult;
    expect(inspected.valid).toBe(false);
    expect(inspected.issues.some((i) => i.code === 'OUT_OF_BOUNDS')).toBe(true);
  });

  it('4. maps unambiguous icon aliases with warning and rejects truly unknown icons', async () => {
    expect(normalizeCardIcon('lock')).toEqual({ icon: 'shield', mappedFrom: 'lock', valid: true });
    expect(normalizeCardIcon('rocket')).toEqual({ icon: 'bolt', mappedFrom: 'rocket', valid: true });
    expect(normalizeCardIcon('shield')).toEqual({ icon: 'shield', valid: true });
    expect(normalizeCardIcon('unicorn_banana_99')).toEqual({ icon: 'unicorn_banana_99', valid: false });

    const dir = makeTemp();
    // Unambiguous alias -> passes schema validation and builds
    const okRes = await executePresentationTool(
      'presentation_create',
      {
        outputPath: path.join(dir, 'alias-icon.pptx'),
        applyEffects: false,
        spec: {
          title: 'Ikony',
          theme: 'executive_navy',
          plan: { topic: 'Ikony', coreThesis: 'Sprawdzenie aliasów.' },
          slides: [
            {
              layout: 'cards',
              title: 'Karty z aliasami ikon',
              cards: [
                { title: 'Ochrona', body: 'Bezpieczne przetwarzanie danych.', icon: 'lock' },
                { title: 'Szybkość', body: 'Błyskawiczne uruchamianie zadań.', icon: 'rocket' },
              ],
            },
          ],
        },
      },
      [dir],
      { taskId: 'qa-icon-alias' },
    );
    expect(okRes.ok, okRes.error).toBe(true);
    expect(okRes.text).toContain('mapped icon alias "lock" to "shield"');

    // Truly unknown icon -> strictly rejected citing field and allowed enum
    const badRes = await executePresentationTool(
      'presentation_create',
      {
        outputPath: path.join(dir, 'bad-icon.pptx'),
        applyEffects: false,
        spec: {
          title: 'Ikony',
          theme: 'executive_navy',
          plan: { topic: 'Ikony', coreThesis: 'Sprawdzenie błędu enum.' },
          slides: [
            {
              layout: 'cards',
              title: 'Błędna ikona',
              cards: [{ title: 'Test', body: 'Opis.', icon: 'unicorn_banana_99' }],
            },
          ],
        },
      },
      [dir],
      { taskId: 'qa-icon-bad' },
    );
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toContain('spec.slides[0].cards[0].icon');
    expect(badRes.error).toContain('shield');
    expect(badRes.error).toContain('target');
  }, 60_000);

  it('5. non-repairable QA issues are flagged non-repairable and repair preserves effects + stops on repeat hash', async () => {
    const nonRepairable: PresentationInspectResult = {
      filePath: '',
      author: '',
      valid: false,
      slideCount: 1,
      issues: [{ slide: 1, severity: 'error', code: 'EMPTY_SLIDE', message: 'Empty slide.' }],
      warnings: [],
      slides: [],
    };
    expect(hasRepairableQaErrors(nonRepairable)).toBe(false);

    const payload = {
      title: 'Test Effects Preservation',
      effects: { enabled: true, transition: 'fade', entranceAnimations: 'subtle' },
      slides: [
        {
          layout: 'comparison',
          title: 'Test',
          columns: [
            { heading: 'A'.repeat(80), subtitle: 'B'.repeat(90), points: ['C'.repeat(160)] },
            { heading: 'OK', points: ['Short point.'] },
          ],
        },
      ],
    };
    const fakeQa: PresentationInspectResult = {
      filePath: '',
      author: '',
      valid: false,
      slideCount: 1,
      issues: [{ slide: 1, severity: 'error', code: 'TEXT_OVERFLOW', message: 'overflow' }],
      warnings: [],
      slides: [],
    };
    expect(MAX_QA_REPAIR_ATTEMPTS).toBe(2);
    const r1 = repairSpecFromContentQaIssues(payload, fakeQa, 1);
    expect(r1.changed).toBe(true);
    expect(r1.payload.effects).toEqual(payload.effects);
    expect(r1.hash).not.toBe(hashPresentationPayload(payload));

    // Re-running same attempt level on already condensed spec terminates cleanly (changed=false or identical hash)
    const rRepeat = repairSpecFromContentQaIssues(r1.payload, fakeQa, 1);
    expect(rRepeat.changed).toBe(false);
    expect(rRepeat.hash).toBe(r1.hash);
  });
});
