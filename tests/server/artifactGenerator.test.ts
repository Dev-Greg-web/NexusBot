import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { detectArtifactIntent } from '../../modules/artifacts/artifactIntent.ts';
import {
  listArtifactThemes,
  resetAutoRotationForTests,
  resolveArtifactLayout,
} from '../../modules/artifacts/artifactThemes.ts';
import { renderArtifactHtml, renderArtifactMarkdown } from '../../modules/artifacts/artifactHtmlMdRenderer.ts';
import { generateArtifact } from '../../modules/artifacts/artifactService.ts';

describe('Universal Artifact Generator', () => {
  let tmpDir: string;

  beforeEach(() => {
    resetAutoRotationForTests();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-artifact-test-'));
    process.env.NEXUS_MEDIA_DIR = path.join(tmpDir, 'media');
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.NEXUS_MEDIA_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('provides at least 10 themes and avoids clones in auto mode', () => {
    const themes = listArtifactThemes();
    expect(themes.length).toBeGreaterThanOrEqual(10);

    const topics = [
      'Analiza rynku energii słonecznej w Polsce',
      'Raport finansowy i audyt podatkowy Q4',
      'Strategia marketingowa startupu SaaS',
      'Badania kliniczne w medycynie cyfrowej',
      'Architektura wnętrz i design nowoczesny',
      'Benchmark wydajności systemów DevOps',
    ];
    const used = new Set<string>();
    const sigs = topics.map((t) => {
      const choice = resolveArtifactLayout(t, 'auto', { usedSignatures: used });
      return `${choice.themeId}:${choice.heroVariant}:${choice.sectionVariant}:${choice.cardsVariant}`;
    });
    expect(new Set(sigs).size).toBe(topics.length);
  });

  it('detects artifact intent in chat with ask mode vs fast/default mode', () => {
    const askRes = detectArtifactIntent('wygeneruj PDF o energii słonecznej');
    expect(askRes.isArtifactRequest).toBe(true);
    expect(askRes.format).toBe('pdf');
    expect(askRes.skipQuestions).toBe(false);
    expect(askRes.clarificationPrompt).toContain('PDF');

    const fastRes = detectArtifactIntent('zrób Excela z budżetem domyślnie bez pytań');
    expect(fastRes.isArtifactRequest).toBe(true);
    expect(fastRes.format).toBe('xlsx');
    expect(fastRes.skipQuestions).toBe(true);
    expect(fastRes.clarificationPrompt).toBeNull();

    const nonDoc = detectArtifactIntent('Cześć, jaka jest dzisiaj pogoda?');
    expect(nonDoc.isArtifactRequest).toBe(false);
  });

  it('respects includeSources: false, includeFooter: false, footerText, and replaceFooter in HTML & MD', () => {
    const layout = resolveArtifactLayout('Raport AI', 'midnight_cobalt');
    const html = renderArtifactHtml({
      topic: 'Raport AI',
      format: 'html',
      title: 'Raport AI 2026',
      includeSources: false,
      includeFooter: true,
      footerText: 'Moja własna stopka',
      sources: [{ title: 'Ukryte źródło', url: 'https://example.org' }],
      watermark: {
        enabled: true,
        text: 'POUFNE',
        position: 'bottom_footer',
        opacity: 0.35,
        rotation: 0,
        replaceFooter: true,
      },
    }, layout);
    expect(html).not.toContain('Ukryte źródło');
    expect(html).not.toContain('Moja własna stopka');
    expect(html).toContain('POUFNE');

    const md = renderArtifactMarkdown({
      topic: 'Raport MD',
      format: 'md',
      title: 'Raport MD',
      includeSources: false,
      includeFooter: false,
      footerText: 'NIE MA BYĆ',
      sources: [{ title: 'Brak źródeł' }],
    }, layout);
    expect(md).not.toContain('Brak źródeł');
    expect(md).not.toContain('NIE MA BYĆ');
  });

  it('generates real Playwright PDF with zero overflow and diagonal watermark', async () => {
    const outPath = path.join(tmpDir, 'test_report.pdf');
    const res = await generateArtifact({
      topic: 'Energia słoneczna 2026',
      format: 'pdf',
      title: 'Energia słoneczna w Polsce 2026',
      subtitle: 'Analiza trendów i kosztów instalacji',
      theme: 'forest_gold',
      targetPages: 2,
      includeSources: true,
      includeFooter: true,
      footerText: 'Raport własny — Energia 2026',
      watermark: {
        enabled: true,
        text: 'POUFNE',
        position: 'diagonal_center',
        sizePreset: 'medium',
        opacity: 0.08,
        rotation: -32,
      },
      kpis: [
        { label: 'Moc PV', value: '18,5 GW', delta: '+14%' },
        { label: 'Oszczędność', value: '42%', delta: 'r/r' },
      ],
      sections: [
        { type: 'heading', text: 'Podsumowanie rynku PV 2026' },
        { type: 'paragraph', text: 'Rynek fotowoltaiki w Polsce przekroczył 18,5 GW mocy zainstalowanej. Główny wzrost napędzają instalacje przemysłowe, magazyny energii LFP oraz taryfy dynamiczne zwiększające poziom autokonsumpcji.' },
      ],
      cards: [
        { title: 'Prosument', description: 'Szybki zwrot z mikroinstalacji domowych.', gain: '5-7 lat' },
        { title: 'Magazyny', description: 'Autokonsumpcja rośnie dzięki bateriom LFP.', gain: '+35%' },
      ],
      charts: [
        { type: 'bar', title: 'Przyrost mocy (GW)', labels: ['2023', '2024', '2025', '2026'], values: [13, 15, 17, 18.5] },
      ],
      sources: [{ id: '1', title: 'URE — Raport OZE 2026', url: 'https://www.ure.gov.pl' }],
      outputPath: outPath,
    }, { approvedDirs: [tmpDir] });

    expect(res.ok, res.error).toBe(true);
    expect(fs.existsSync(outPath)).toBe(true);
    expect((res.bytes ?? 0)).toBeGreaterThan(5000);
    expect(res.engine).toBe('playwright');
    expect(res.overflows ?? []).toHaveLength(0);
    expect(fs.readFileSync(outPath).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  }, 45_000);

  it('generates real DOCX with tables, embedded chart, watermark header, and footer', async () => {
    const outPath = path.join(tmpDir, 'test_report.docx');
    const res = await generateArtifact({
      topic: 'Strategia produktu SaaS',
      format: 'docx',
      title: 'Strategia produktu SaaS',
      theme: 'indigo_coral',
      includeFooter: true,
      footerText: 'Wewnętrzny dokument SaaS',
      includeSources: true,
      watermark: {
        enabled: true,
        text: 'SZKIC',
        position: 'side_right',
        opacity: 0.35,
        rotation: 90,
      },
      kpis: [{ label: 'MRR', value: '120k PLN', delta: '+18%' }],
      sections: [
        { type: 'heading', text: 'Strategia wzrostu' },
        { type: 'paragraph', text: 'Plan rozwoju produktu SaaS na rok 2026 zakłada automatyzację onboardingu, rozbudowę publicznego API oraz poprawę retencji klientów enterprise poprzez dedykowane wsparcie wdrożeniowe.' },
      ],
      tables: [{ name: 'Roadmap', headers: ['Kwartał', 'Cel'], rows: [['Q1', 'Onboarding'], ['Q2', 'API']] }],
      charts: [{ type: 'line', title: 'Wzrost MRR', labels: ['Q1', 'Q2', 'Q3'], values: [80, 100, 120] }],
      sources: [{ id: '1', title: 'Dane wewnętrzne', url: 'https://example.org' }],
      outputPath: outPath,
    }, { approvedDirs: [tmpDir] });

    expect(res.ok, res.error).toBe(true);
    const check = execFileSync('python', [
      '-c',
      `import zipfile, json; z=zipfile.ZipFile(r'${outPath}'); names=z.namelist(); print(json.dumps({'hdr':'word/header1.xml' in names,'ftr':'word/footer1.xml' in names,'chart':any('media/chart_' in n for n in names),'hdrText':z.read('word/header1.xml').decode('utf-8') if 'word/header1.xml' in names else ''}))`,
    ], { encoding: 'utf8' });
    const parsed = JSON.parse(check) as { hdr: boolean; ftr: boolean; chart: boolean; hdrText: string };
    expect(parsed.hdr).toBe(true);
    expect(parsed.ftr).toBe(true);
    expect(parsed.chart).toBe(true);
    expect(parsed.hdrText).toContain('SZKIC');
  }, 30_000);

  it('generates real XLSX with Dashboard, formulas, native chart, sources sheet, and footer watermark', async () => {
    const outPath = path.join(tmpDir, 'test_report.xlsx');
    const res = await generateArtifact({
      topic: 'Budżet operacyjny 2026',
      format: 'xlsx',
      title: 'Budżet operacyjny 2026',
      theme: 'editorial_ink',
      xlsxScope: 'standard',
      includeSources: true,
      includeFooter: true,
      watermark: {
        enabled: true,
        text: 'POUFNE',
        position: 'bottom_footer',
        opacity: 0.35,
        rotation: 0,
        replaceFooter: false,
      },
      kpis: [{ label: 'Przychód', value: '500k PLN' }, { label: 'Koszty', value: '320k PLN' }],
      tables: [{
        name: 'Budżet',
        headers: ['Kategoria', 'Kwota'],
        rows: [['Marketing', 120000], ['R&D', 200000]],
        columnFormats: ['', 'currency_pln'],
        summaryRow: ['Suma', 'SUM'],
      }],
      charts: [{ type: 'bar', title: 'Budżet wg działów', categoryCol: 1, valueCol: 2 }],
      sources: [{ id: '1', title: 'Księgowość 2026', url: 'https://example.org' }],
      outputPath: outPath,
    }, { approvedDirs: [tmpDir] });

    expect(res.ok, res.error).toBe(true);
    const check = execFileSync('python', [
      '-c',
      `import openpyxl, json; wb=openpyxl.load_workbook(r'${outPath}'); ws=wb['Budżet']; print(json.dumps({'sheets':wb.sheetnames,'sumFormula':ws['B4'].value,'dashCharts':len(wb['Dashboard']._charts),'wmFooter':ws.oddFooter.center.text}))`,
    ], { encoding: 'utf8' });
    const parsed = JSON.parse(check) as { sheets: string[]; sumFormula: string; dashCharts: number; wmFooter: string };
    expect(parsed.sheets).toContain('Dashboard');
    expect(parsed.sheets).toContain('Źródła');
    expect(parsed.sumFormula).toBe('=SUM(B2:B3)');
    expect(parsed.dashCharts).toBeGreaterThanOrEqual(1);
    expect(parsed.wmFooter).toContain('POUFNE');
  }, 30_000);

  it('rejects empty ArtifactSpec fail-closed without creating an empty PDF', async () => {
    const outPath = path.join(tmpDir, 'empty_should_fail.pdf');
    const res = await generateArtifact({
      topic: 'ChatGPT Astra 6.3',
      format: 'pdf',
      title: 'ChatGPT Astra 6.3',
      theme: 'midnight_cobalt',
      watermark: { enabled: true, text: 'POUFNE', position: 'diagonal_center', opacity: 0.06, rotation: -32 },
      outputPath: outPath,
    }, { approvedDirs: [tmpDir] });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Zbyt mało treści');
    expect(fs.existsSync(outPath)).toBe(false);
  });
});
