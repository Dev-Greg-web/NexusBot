import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { executeDocumentTool } from '../../modules/documents/documentService.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';

describe('Document Design Engine 2.0 (Sprint 2)', () => {
  let tmpDir: string;
  let mediaDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-doc2-test-'));
    mediaDir = path.join(tmpDir, 'media');
    process.env.NEXUS_MEDIA_DIR = mediaDir;
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.NEXUS_MEDIA_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates styled PDF 2.0 with cover, KPIs, callout, table, chart, Polish UTF-8 and registers in Media Vault', async () => {
    const outPath = path.join(tmpDir, 'raport.pdf');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        theme: 'executive_navy',
        title: 'Raport Kwartalny ąćęłńóśźż',
        cover: { enabled: true, subtitle: 'Podsumowanie wyników', badge: 'NEXUS 2.0', date: '2026-12-27' },
        kpis: [
          { label: 'Przychód', value: '125 000 PLN', delta: '+18%' },
          { label: 'Klienci', value: '342', delta: '+24' },
        ],
        callouts: [{ kind: 'insight', title: 'Wniosek', text: 'Wzrost przyspieszył w Q4.' }],
        tables: [[['Kwartał', 'Wynik'], ['Q3', '105k'], ['Q4', '125k']]],
        charts: [{ type: 'bar', title: 'Przychód kwartalny', labels: ['Q3', 'Q4'], values: [105, 125] }],
      },
      { approvedDirs: [tmpDir] },
    );

    expect(res.ok, res.error).toBe(true);
    const header = fs.readFileSync(outPath).subarray(0, 5).toString('ascii');
    expect(header).toBe('%PDF-');

    const raw = res.raw as { mediaAssetId?: string };
    expect(raw.mediaAssetId).toBeTruthy();
    const asset = new MediaVaultRepository(getDatabase()).getById(raw.mediaAssetId!);
    expect(asset?.filename).toBe('raport.pdf');

    const readRes = await executeDocumentTool('doc_read', { path: outPath }, { approvedDirs: [tmpDir] });
    expect(readRes.ok).toBe(true);
    const readRaw = readRes.raw as { text?: string };
    expect(readRaw.text).toContain('Raport Kwartalny');
  }, 30_000);

  it('creates styled DOCX 2.0 with KPIs, callout, table, embedded chart PNG and reads it back', async () => {
    const outPath = path.join(tmpDir, 'brief.docx');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        theme: 'emerald_modern',
        title: 'Brief Produktowy',
        kpis: [{ label: 'NPS', value: '72', delta: '+6' }],
        callouts: [{ kind: 'decision', title: 'Decyzja', text: 'Startujemy z pilotażem.' }],
        tables: [[['Etap', 'Status'], ['Discovery', 'Done']]],
        charts: [{ type: 'line', title: 'Trend', labels: ['M1', 'M2', 'M3'], values: [10, 18, 26] }],
      },
      { approvedDirs: [tmpDir] },
    );

    expect(res.ok, res.error).toBe(true);
    expect(fs.existsSync(outPath)).toBe(true);

    const readRes = await executeDocumentTool('doc_read', { path: outPath }, { approvedDirs: [tmpDir] });
    expect(readRes.ok).toBe(true);
    const readRaw = readRes.raw as { text?: string };
    expect(readRaw.text).toContain('Brief Produktowy');
  }, 30_000);

  it('creates styled XLSX 2.0 with columnFormats, summaryRow, native chart and neutralizes formula injection', async () => {
    const outPath = path.join(tmpDir, 'finanse.xlsx');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        theme: 'tech_slate',
        headers: ['Pozycja', 'Kwota'],
        rows: [
          ['=CMD|"calc"!A0', 100],
          ['Usługi', 250],
        ],
        columnFormats: ['', 'currency_pln'],
        summaryRow: ['Suma', 'SUM'],
        charts: [{ type: 'bar', title: 'Kwoty', categoryCol: 1, valueCol: 2 }],
      },
      { approvedDirs: [tmpDir] },
    );

    expect(res.ok, res.error).toBe(true);
    const readRes = await executeDocumentTool('doc_read', { path: outPath }, { approvedDirs: [tmpDir] });
    expect(readRes.ok).toBe(true);
    const readRaw = readRes.raw as { sheets?: Record<string, unknown[][]> };
    const sheetRows = readRaw.sheets?.Sheet1 ?? [];
    expect(String(sheetRows[1]?.[0] ?? '')).toMatch(/^'=CMD/);
  }, 30_000);

  it('renders PDF 2.0 sections with diagram, card_grid, sources, and word-boundary footer', async () => {
    const outPath = path.join(tmpDir, 'consulting.pdf');
    const res = await executeDocumentTool(
      'doc_create',
      {
        path: outPath,
        theme: 'emerald_modern',
        title: 'Analiza architektury wieloagentowej dla nowoczesnych zespołów produktowych i inżynierskich',
        cover: { enabled: true, kicker: 'RAPORT TECHNICZNY', subtitle: 'Porównanie modeli przepływu', date: '2026-12-27' },
        sections: [
          { type: 'heading', text: '1. Architektura przepływu' },
          {
            type: 'diagram',
            title: 'Porównanie modeli',
            caption: 'Rysunek 1. Przepływ Hub-and-Spoke.',
            lanes: [
              { label: 'Model A', nodes: [{ title: 'User' }, { title: 'Orchestrator', highlight: true }, { title: 'Agent' }] },
            ],
          },
          {
            type: 'card_grid',
            caption: 'Rysunek 2. Trzy poziomy uprawnień.',
            cards: [
              { title: 'Read', badge: 'L1', items: ['Odczyt plików', 'Analiza'] },
              { title: 'Write', badge: 'L2', items: ['Tworzenie dokumentów'] },
            ],
          },
          { type: 'sources', heading: 'Źródła', items: [{ id: '1', citation: 'NEXUS 2.0 Architecture Specification' }] },
        ],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(res.ok, res.error).toBe(true);
    const readRes = await executeDocumentTool('doc_read', { path: outPath }, { approvedDirs: [tmpDir] });
    expect(readRes.ok).toBe(true);
    const text = (readRes.raw as { text?: string }).text ?? '';
    expect(text).toContain('Rysunek 1');
    expect(text).toContain('NEXUS 2.0 Architecture Specification');
  }, 30_000);
});
