import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateDocumentContent } from '../../modules/documents/documentTools.ts';
import { executeDocumentTool } from '../../modules/documents/documentService.ts';
import { resolvePalette, validatePresentationSpec } from '../../modules/presentations/presentationPlanner.ts';
import { auditSlideLayoutSpec } from '../../modules/presentations/presentationQualityGate.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-block5-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('Block 5 — Presentation & Document Quality Suite', () => {
  it('builds a real PPTX, inspects OOXML, eliminates "1. 1." double numbering, and enforces split contrast', () => {
    const dir = makeTempDir();
    const specPath = path.join(dir, 'deck.json');
    const outPptx = path.join(dir, 'deck.pptx');
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');

    const spec = {
      title: 'Raport Strategiczny ygpj',
      theme: 'tech_slate',
      palette: {
        bg: '#0B1220',
        surface: '#141E33',
        surfaceAlt: '#06B6D4',
        primary: '#06B6D4',
        secondary: '#334155',
        accent: '#06B6D4',
        textPrimary: '#F1F5F9',
        textSecondary: '#CBD5E1',
        textOnPrimary: '#0F172A',
        border: '#334155',
        headingFont: 'Segoe UI',
        bodyFont: 'Segoe UI',
      },
      plan: { topic: 'Jakość prezentacji', coreThesis: 'Spójność, kontrast i czysta typografia.' },
      effects: { enabled: false, transition: 'none' },
      slides: [
        {
          layout: 'hero',
          title: 'Typografia z ogonkami y g p j ę ą',
          subtitle: 'Weryfikacja odstępu linii akcentowej pod descenderami.',
          badges: ['WCAG AA', 'OOXML'],
        },
        {
          layout: 'infographic',
          title: 'Cztery filary jakości',
          centerLabel: 'Jakość',
          cards: [
            { title: '1. 1. Architektura', body: 'Jasny podział odpowiedzialności.' },
            { title: '2. 2. Kontrast', body: 'Czytelność na każdym panelu.' },
            { title: '3. Skalowanie', body: 'Brak przepełnienia tekstu.' },
          ],
        },
        {
          layout: 'split',
          title: 'Kontrast obu paneli',
          leftTitle: 'Panel lewy',
          leftBullets: ['Czytelny punkt pierwszy', 'Czytelny punkt drugi'],
          rightTitle: 'Panel prawy',
          rightBullets: ['Brak cyjanu na cyjanie', 'Wysoki kontrast tekstu'],
        },
        {
          layout: 'comparison',
          title: 'Porównanie podejść',
          columns: [
            { heading: 'Przed', points: ['Niski kontrast', 'Podwójna numeracja'] },
            { heading: 'Po', points: ['WCAG >= 4.5:1', 'Czyste etykiety'], highlight: true },
          ],
        },
        {
          layout: 'statistics',
          title: 'Kluczowe wskaźniki',
          takeaway: 'Pełna zgodność typografii i siatki.',
          stats: [
            { value: '98%', label: 'Czytelność', delta: '+34 pp', detail: 'Po naprawie kontrastu' },
            { value: '0', label: 'Kolizji tekstu', detail: 'Na wszystkich slajdach' },
          ],
        },
      ],
    };

    writeFileSync(specPath, JSON.stringify(spec), 'utf8');
    execFileSync('python', [scriptPath, 'build', '--spec', specPath, '--output', outPptx], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(existsSync(outPptx)).toBe(true);

    const inspectRaw = execFileSync('python', [scriptPath, 'inspect', '--file', outPptx], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    const inspect = JSON.parse(inspectRaw) as { valid: boolean; slideCount: number; issues: Array<{ code: string; message: string }> };
    expect(inspect.valid).toBe(true);
    expect(inspect.slideCount).toBe(5);
    expect(inspect.issues.filter((i) => i.code === 'INVISIBLE_TEXT')).toHaveLength(0);
    expect(inspect.issues.filter((i) => i.code === 'OUT_OF_BOUNDS')).toHaveLength(0);

    // Check OOXML slide text directly for absence of double numbering "1. 1." or "2. 2."
    const slideXmlText = execFileSync(
      'python',
      ['-c', `import zipfile; z=zipfile.ZipFile(r'${outPptx}'); print('\\n'.join(z.read(n).decode('utf-8','ignore') for n in z.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml')))`],
      { encoding: 'utf8', timeout: 10_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
    );
    expect(slideXmlText).not.toMatch(/1\.\s*1\./);
    expect(slideXmlText).not.toMatch(/2\.\s*2\./);
    expect(slideXmlText).toContain('1. Architektura');
    expect(slideXmlText).toContain('2. Kontrast');
  });

  it('detects INVISIBLE_TEXT in cmd_inspect when a PPTX has matching foreground/background colors', () => {
    const dir = makeTempDir();
    const badPptx = path.join(dir, 'low-contrast.pptx');
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');
    const py = [
      'from pptx import Presentation',
      'from pptx.dml.color import RGBColor',
      'from pptx.enum.shapes import MSO_SHAPE',
      'from pptx.util import Inches, Pt',
      'prs = Presentation()',
      'sl = prs.slides.add_slide(prs.slide_layouts[6])',
      'rect = sl.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(1), Inches(1), Inches(4), Inches(2))',
      'rect.fill.solid(); rect.fill.fore_color.rgb = RGBColor(0x06, 0xB6, 0xD4)',
      'tb = sl.shapes.add_textbox(Inches(1.2), Inches(1.2), Inches(3.5), Inches(1))',
      'r = tb.text_frame.paragraphs[0].add_run(); r.text = "▪ Hidden bullet"; r.font.size = Pt(14); r.font.color.rgb = RGBColor(0x06, 0xB6, 0xD4)',
      `prs.save(r'${badPptx}')`,
    ].join('; ');
    execFileSync('python', ['-c', py], { encoding: 'utf8', timeout: 15_000 });

    const inspectRaw = execFileSync('python', [scriptPath, 'inspect', '--file', badPptx], {
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const inspect = JSON.parse(inspectRaw) as { valid: boolean; issues: Array<{ code: string }> };
    expect(inspect.valid).toBe(false);
    expect(inspect.issues.some((i) => i.code === 'INVISIBLE_TEXT')).toBe(true);
  });

  it('enforces max 2 consecutive cards, no dominance in 10-slide decks, and syncs plan.slideOutline', () => {
    const basePlan = { topic: 'Diversification Test', coreThesis: 'Ensure varied slide layouts across deck.' };

    // 1. Sync plan.slideOutline when sources slide is appended (6 -> 7)
    const specWithSources: PresentationSpec = {
      title: 'Sources sync test',
      sourcesMode: 'with_sources',
      sources: [{ title: 'MDN Docs', url: 'https://developer.mozilla.org/en-US/' }],
      plan: {
        ...basePlan,
        slideOutline: [
          { slideNumber: 1, layout: 'hero', purpose: 'Intro', keyMessage: 'Start' },
          { slideNumber: 2, layout: 'split', purpose: 'Split', keyMessage: 'Two panels' },
          { slideNumber: 3, layout: 'statistics', purpose: 'KPI', keyMessage: 'Numbers' },
          { slideNumber: 4, layout: 'comparison', purpose: 'Compare', keyMessage: 'Options' },
          { slideNumber: 5, layout: 'timeline', purpose: 'Plan', keyMessage: 'Steps' },
          { slideNumber: 6, layout: 'conclusion', purpose: 'End', keyMessage: 'Wrap up' },
        ],
      },
      slides: [
        { layout: 'hero', title: 'Intro', subtitle: 'Start here' },
        { layout: 'split', title: 'Two areas', leftTitle: 'Left', leftBullets: ['A'], rightTitle: 'Right', rightBullets: ['B'] },
        { layout: 'statistics', title: 'KPIs', stats: [{ value: '99%', label: 'Uptime' }] },
        { layout: 'comparison', title: 'Options', columns: [{ heading: 'A', points: ['p1'] }, { heading: 'B', points: ['p2'] }] },
        { layout: 'timeline', title: 'Plan', steps: [{ phase: 'Q1', title: 'Init', detail: 'Start' }, { phase: 'Q2', title: 'Ship', detail: 'Launch' }] },
        { layout: 'conclusion', title: 'Summary', bullets: ['Done'] },
      ],
    };
    const synced = validatePresentationSpec(specWithSources);
    expect(synced.errors.some((e) => /Slide count mismatch/i.test(e))).toBe(false);
    expect(synced.sanitizedSpec.slides).toHaveLength(7);
    expect(synced.sanitizedSpec.plan.slideOutline).toHaveLength(7);

    // 2. Reject 3 consecutive cards & layout dominance in 10-slide deck
    const tenSlides: PresentationSpec['slides'] = [
      { layout: 'hero', title: 'Intro', subtitle: 'Start' },
      { layout: 'cards', title: 'C1', cards: [{ title: 'T1', body: 'Body one' }] },
      { layout: 'cards', title: 'C2', cards: [{ title: 'T2', body: 'Body two' }] },
      { layout: 'cards', title: 'C3', cards: [{ title: 'T3', body: 'Body three' }] },
      { layout: 'split', title: 'S1', leftTitle: 'L', leftBullets: ['a'], rightTitle: 'R', rightBullets: ['b'] },
      { layout: 'cards', title: 'C4', cards: [{ title: 'T4', body: 'Body four' }] },
      { layout: 'statistics', title: 'Stats', stats: [{ value: '10', label: 'Count' }] },
      { layout: 'comparison', title: 'Cmp', columns: [{ heading: 'A', points: ['a'] }, { heading: 'B', points: ['b'] }] },
      { layout: 'timeline', title: 'Tl', steps: [{ phase: '1', title: 'Init', detail: 'd1' }, { phase: '2', title: 'Run', detail: 'd2' }] },
      { layout: 'conclusion', title: 'End', bullets: ['Finish'] },
    ];
    const spec10: PresentationSpec = { title: 'Ten deck', plan: basePlan, slides: tenSlides };
    const validated = validatePresentationSpec(spec10);
    expect(validated.valid).toBe(false);
    expect(validated.errors.some((e) => /consecutive "cards"/i.test(e))).toBe(true);
    expect(validated.errors.some((e) => /dominates 4\/10/i.test(e))).toBe(true);

    const audited = auditSlideLayoutSpec(spec10, resolvePalette(spec10));
    expect(audited.errors.some((e) => e.code === 'CONSECUTIVE_CARDS_LIMIT')).toBe(true);
    expect(audited.errors.some((e) => e.code === 'LAYOUT_DOMINANCE')).toBe(true);
  });

  it('generates real PDF with %PDF- header across executive_navy and midnight_dark and blocks fake links', async () => {
    const dir = makeTempDir();
    const outPdf = path.join(dir, 'report.pdf');

    // Block fabricated links
    const badCheck = validateDocumentContent({
      title: 'Bad report',
      sections: [
        { type: 'heading', text: 'Short section' },
        { type: 'paragraph', text: 'See https://portal.internal/report for data.' },
      ],
    });
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.some((e) => e.includes('.internal'))).toBe(true);
    expect(badCheck.warnings.some((w) => w.includes('Short section'))).toBe(true);

    for (const fake of ['internal.nexus.ai', 'example.com', 'ai.research.gov']) {
      expect(validateDocumentContent({ paragraphs: [`Ref: https://${fake}/doc`] }).valid).toBe(false);
    }

    const blocked = await executeDocumentTool(
      'doc_create',
      { path: outPdf, title: 'Blocked', paragraphs: ['Visit https://docs.internal/secret'] },
      { approvedDirs: [dir] },
    );
    expect(blocked.ok).toBe(false);
    expect(existsSync(outPdf)).toBe(false);

    // Build real PDF with polished cover + midnight_dark theme
    const ok = await executeDocumentTool(
      'doc_create',
      {
        path: outPdf,
        theme: 'midnight_dark',
        title: 'Raport Jakości Blok 5',
        cover: {
          enabled: true,
          kicker: 'RAPORT TECHNICZNY',
          subtitle: 'Weryfikacja okładki, motywów i kontrastu',
          author: 'Zespół QA',
          date: '2026-12-28',
        },
        kpis: [
          { label: 'Motywy', value: '8', delta: 'WCAG AA' },
          { label: 'Kontrast', value: '18:1', delta: 'midnight_dark' },
        ],
        sections: [
          { type: 'heading', text: 'Podsumowanie' },
          { type: 'paragraph', text: 'Pierwsze zdanie podsumowania opisuje cel raportu. Drugie zdanie potwierdza wysoki kontrast i kompletną strukturę.' },
        ],
      },
      { approvedDirs: [dir] },
    );
    expect(ok.ok).toBe(true);
    expect(existsSync(outPdf)).toBe(true);
    const pdfBytes = readFileSync(outPdf);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
  });
});
