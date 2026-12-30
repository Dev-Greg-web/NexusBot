import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertPublicHttpUrl, executeBrowserTool, isPrivateOrReservedIp } from '../../modules/browser/browserService.ts';
import { executeDocumentTool } from '../../modules/documents/documentService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildSpecializationsSnapshot } from '../../modules/computer-use/specializationsSnapshot.ts';
import { probeLiveResolveConnection } from '../../modules/media/video/resolveDiscovery.ts';
import { executeVideoEditingTool, getDaVinciCapabilitySnapshot } from '../../modules/media/video/videoEditingService.ts';
import { verifyDocxFile } from '../../modules/tasks/taskVerifier.ts';

describe('Documents engine (DOCX, PDF, XLSX)', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-docs-test-'));
    killSwitch.release();
  });

  afterEach(() => {
    killSwitch.release();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates, reads, edits, and protects DOCX files; rejects fake DOCX', async () => {
    const file = path.join(tmpDir, 'report.docx');
    const created = await executeDocumentTool(
      'doc_create',
      {
        path: file,
        title: 'Raport testowy NEXUS',
        paragraphs: ['Treść początkowa z polskimi znakami: ąćęłńóśźż.'],
        bullets: ['Punkt pierwszy', 'Punkt drugi'],
        tables: [[['Kolumna', 'Wartość'], ['Status', 'OK']]],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(created.ok).toBe(true);
    expect(verifyDocxFile(file).valid).toBe(true);

    // Overwrite protection
    const blocked = await executeDocumentTool('doc_create', { path: file, title: 'Nadpisanie' }, { approvedDirs: [tmpDir] });
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe('blocked');

    const read1 = await executeDocumentTool('doc_read', { path: file }, { approvedDirs: [tmpDir] });
    expect(read1.ok).toBe(true);
    expect(read1.text).toContain('ąćęłńóśźż');

    const edited = await executeDocumentTool(
      'doc_edit',
      {
        path: file,
        replace_text: [{ find: 'początkowa', replace: 'zaktualizowana' }],
        append_paragraphs: ['Dopisany akapit końcowy.'],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(edited.ok).toBe(true);

    const read2 = await executeDocumentTool('doc_read', { path: file }, { approvedDirs: [tmpDir] });
    expect(read2.ok).toBe(true);
    expect(read2.text).toContain('zaktualizowana');
    expect(read2.text).toContain('Dopisany akapit końcowy.');

    const fake = path.join(tmpDir, 'fake.docx');
    writeFileSync(fake, 'not a docx zip', 'utf8');
    const fakeRead = await executeDocumentTool('doc_read', { path: fake }, { approvedDirs: [tmpDir] });
    expect(fakeRead.ok).toBe(false);
    expect(fakeRead.error).toMatch(/OOXML|ZIP/i);
  }, 15_000);

  it('creates, reads, edits PDF files with Polish diacritics; rejects fake PDF', async () => {
    const file = path.join(tmpDir, 'report.pdf');
    const created = await executeDocumentTool(
      'doc_create',
      {
        path: file,
        title: 'Dokument PDF NEXUS',
        paragraphs: ['Zażółć gęślą jaźń — weryfikacja PDF.'],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(created.ok).toBe(true);
    expect(existsSync(file)).toBe(true);

    const read1 = await executeDocumentTool('doc_read', { path: file }, { approvedDirs: [tmpDir] });
    expect(read1.ok).toBe(true);
    expect(read1.text).toContain('Zażółć');

    const edited = await executeDocumentTool(
      'doc_edit',
      { path: file, append_paragraphs: ['Druga strona dodana bezpiecznie.'] },
      { approvedDirs: [tmpDir] },
    );
    expect(edited.ok).toBe(true);
    const read2 = await executeDocumentTool('doc_read', { path: file }, { approvedDirs: [tmpDir] });
    expect(read2.ok).toBe(true);
    expect((read2.raw as { pageCount: number }).pageCount).toBe(2);

    const fake = path.join(tmpDir, 'fake.pdf');
    writeFileSync(fake, 'plain text pretending to be pdf', 'utf8');
    const fakeRead = await executeDocumentTool('doc_read', { path: fake }, { approvedDirs: [tmpDir] });
    expect(fakeRead.ok).toBe(false);
    expect(fakeRead.error).toMatch(/%PDF-/i);
  }, 15_000);

  it('creates, reads, edits XLSX workbooks; rejects fake XLSX', async () => {
    const file = path.join(tmpDir, 'data.xlsx');
    const created = await executeDocumentTool(
      'doc_create',
      {
        path: file,
        sheets: [{ name: 'Dane', headers: ['Nazwa', 'Wartość'], rows: [['A', 10], ['B', 20]] }],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(created.ok).toBe(true);

    const edited = await executeDocumentTool(
      'doc_edit',
      {
        path: file,
        sheet: 'Dane',
        updates: [{ cell: 'B2', value: 42 }],
        append_rows: [['C', 30]],
      },
      { approvedDirs: [tmpDir] },
    );
    expect(edited.ok).toBe(true);

    const read = await executeDocumentTool('doc_read', { path: file }, { approvedDirs: [tmpDir] });
    expect(read.ok).toBe(true);
    expect(read.text).toContain('42');
    expect(read.text).toContain('30');

    const fake = path.join(tmpDir, 'fake.xlsx');
    writeFileSync(fake, 'not an xlsx archive', 'utf8');
    const fakeRead = await executeDocumentTool('doc_read', { path: fake }, { approvedDirs: [tmpDir] });
    expect(fakeRead.ok).toBe(false);
    expect(fakeRead.error).toMatch(/OOXML|ZIP/i);
  }, 15_000);
});

describe('Browser SSRF protection & URL handling', () => {
  it('blocks private IPs, localhost, link-local, non-HTTP schemes, and embedded credentials', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);

    await expect(assertPublicHttpUrl('http://localhost:8787/api/health')).rejects.toThrow(/SSRF blocked/i);
    await expect(assertPublicHttpUrl('http://127.0.0.1:8787/api/health')).rejects.toThrow(/SSRF blocked/i);
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/SSRF blocked/i);
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow(/Blocked URL scheme/i);
    await expect(assertPublicHttpUrl('https://user:pass@example.com')).rejects.toThrow(/embedded credentials/i);

    const blocked = await executeBrowserTool('browser_open_url', { url: 'http://127.0.0.1:8787/api/health' });
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe('blocked');
  });

  it('reports HTTP error status honestly on unreachable/404 responses', async () => {
    const fakeFetch: typeof fetch = async () => new Response('Not Found', { status: 404, statusText: 'Not Found' });
    const res = await executeBrowserTool('browser_open_url', { url: 'https://93.184.216.34/missing' }, { fetcher: fakeFetch });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('HTTP 404');
  });
});

describe('DaVinci Resolve probe & Capability Registry separated states', () => {
  it('never leaks raw python command errors and separates installed/connected/ready', async () => {
    const snap = getDaVinciCapabilitySnapshot();
    expect(snap.ready).toBe(false);
    expect(snap.connected).toBe(false);
    const live = await probeLiveResolveConnection();
    expect(live.error ?? '').not.toMatch(/Command failed:.*python/i);

    const toolRes = await executeVideoEditingTool('davinci_probe_environment', {}, { approvedDirs: [process.cwd()] });
    expect(toolRes.ok).toBe(true);
    expect(toolRes.text).not.toMatch(/Command failed:.*python/i);
  }, 15_000);

  it('exposes explicit separated capabilityState and states flags across specializations', async () => {
    const items = buildSpecializationsSnapshot(null);
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get('documents')?.capabilityState).toBe('READY');
    expect(byId.get('documents')?.capabilities).toEqual(expect.arrayContaining(['docx', 'pdf', 'xlsx']));
    expect(byId.get('browser')?.capabilities).toEqual(expect.arrayContaining(['open_url', 'web_search']));
    expect(byId.get('image-studio')?.capabilityState).toBe('UNAVAILABLE');
    expect(byId.get('image-studio')?.states?.unavailable).toBe(true);

    const dvr = byId.get('davinci-resolve');
    expect(dvr?.states?.connected).toBe(false);
    expect(dvr?.states?.ready).toBe(false);
  }, 15_000);
});
