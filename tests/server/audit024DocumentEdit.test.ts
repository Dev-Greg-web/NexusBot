import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(process.cwd(), 'scripts', 'document_engine.py');

function runDocEngine(action: 'create' | 'read' | 'edit', spec: Record<string, unknown>, tmpDir: string) {
  const specPath = path.join(tmpDir, `spec-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(specPath, JSON.stringify(spec), 'utf8');
  try {
    const out = execFileSync('python', [SCRIPT, action, '--spec', specPath], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return JSON.parse(out.trim()) as Record<string, unknown>;
  } catch (err) {
    const e = err as { stdout?: string };
    return JSON.parse(String(e.stdout ?? '{}').trim()) as Record<string, unknown>;
  }
}

describe('AUDIT-024: DOCX XML safety, split runs & PDF false-success prevention', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit024-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('replaces text without corrupting XML tag names and reports accurate counts', () => {
    const docxPath = path.join(tmpDir, 'safe.docx');
    const created = runDocEngine('create', {
      format: 'docx',
      path: docxPath,
      title: 'body report',
      paragraphs: ['The word w appears twice: w and body and A & B < C.'],
    }, tmpDir);
    expect(created.ok).toBe(true);

    const edited = runDocEngine('edit', {
      format: 'docx',
      path: docxPath,
      replace_text: [
        { find: 'body', replace: 'CONTENT' },
        { find: 'A & B < C', replace: 'X & Y > Z' },
      ],
    }, tmpDir);
    expect(edited.ok).toBe(true);
    expect(edited.replacementsMade).toBe(3);

    const read = runDocEngine('read', { format: 'docx', path: docxPath }, tmpDir);
    expect(read.ok).toBe(true);
    expect(String(read.text)).toContain('CONTENT report');
    expect(String(read.text)).toContain('X & Y > Z');
  });

  it('returns ok: false when DOCX replace_text matches nothing (no false success)', () => {
    const docxPath = path.join(tmpDir, 'nomatch.docx');
    runDocEngine('create', { format: 'docx', path: docxPath, paragraphs: ['Hello world'] }, tmpDir);

    const edited = runDocEngine('edit', {
      format: 'docx',
      path: docxPath,
      replace_text: [{ find: 'DOES_NOT_EXIST_123', replace: 'NEW' }],
    }, tmpDir);
    expect(edited.ok).toBe(false);
    expect(edited.code).toBe('TEXT_NOT_FOUND');
  });

  it('replaces text split across multiple <w:r><w:t> runs', () => {
    const docxPath = path.join(tmpDir, 'split.docx');
    runDocEngine('create', { format: 'docx', path: docxPath, paragraphs: ['placeholder'] }, tmpDir);

    // Rewrite word/document.xml with split runs via Python zipfile
    const py = `
import zipfile
p = ${JSON.stringify(docxPath)}
with zipfile.ZipFile(p, 'r') as z:
    entries = {n: z.read(n) for n in z.namelist()}
entries['word/document.xml'] = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:body><w:p>'
    '<w:r><w:t>Hel</w:t></w:r><w:r><w:t>lo Wor</w:t></w:r><w:r><w:t>ld</w:t></w:r>'
    '</w:p><w:sectPr/></w:body></w:document>'
).encode('utf-8')
with zipfile.ZipFile(p, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    for n, d in entries.items():
        z.writestr(n, d)
`;
    execFileSync('python', ['-c', py], { windowsHide: true });

    const edited = runDocEngine('edit', {
      format: 'docx',
      path: docxPath,
      replace_text: [{ find: 'Hello World', replace: 'Witaj Swiecie' }],
    }, tmpDir);
    expect(edited.ok).toBe(true);
    expect(edited.replacementsMade).toBe(1);

    const read = runDocEngine('read', { format: 'docx', path: docxPath }, tmpDir);
    expect(String(read.text)).toContain('Witaj Swiecie');
  });

  it('rejects replace_text and no-op edits on PDF instead of reporting false success', () => {
    const pdfPath = path.join(tmpDir, 'test.pdf');
    const created = runDocEngine('create', { format: 'pdf', path: pdfPath, paragraphs: ['Original PDF text'] }, tmpDir);
    expect(created.ok).toBe(true);
    const beforeBytes = readFileSync(pdfPath);

    const repRes = runDocEngine('edit', {
      format: 'pdf',
      path: pdfPath,
      replace_text: [{ find: 'Original', replace: 'Changed' }],
    }, tmpDir);
    expect(repRes.ok).toBe(false);
    expect(repRes.code).toBe('UNSUPPORTED_PDF_OPERATION');

    const noopRes = runDocEngine('edit', { format: 'pdf', path: pdfPath }, tmpDir);
    expect(noopRes.ok).toBe(false);
    expect(noopRes.code).toBe('NO_EDIT_OPERATIONS');
    expect(readFileSync(pdfPath).equals(beforeBytes)).toBe(true);
  });
});
