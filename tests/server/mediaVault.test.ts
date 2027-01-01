import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { LocalStorageAdapter } from '../../modules/media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository, computeQuotaThreshold } from '../../modules/media/vault/mediaVaultRepo.ts';
import { buildZipBuffer, listZipEntries } from '../../modules/media/vault/mediaArchiveBuilder.ts';
import { checkQuotaBeforeWrite } from '../../modules/media/vault/mediaQuotaAlerts.ts';
import { StorageQuotaExceededError } from '../../modules/media/vault/mediaVaultTypes.ts';
import { createAppServer } from '../../apps/backend/index.ts';

describe('Media Vault (Sprint 1)', () => {
  let tmpDir: string;
  let dbPath: string;
  let mediaDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-media-test-'));
    dbPath = path.join(tmpDir, 'test.sqlite');
    mediaDir = path.join(tmpDir, 'media');
    process.env.NEXUS_MEDIA_DIR = mediaDir;
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.NEXUS_MEDIA_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks path traversal in LocalStorageAdapter', () => {
    const adapter = new LocalStorageAdapter(mediaDir);
    adapter.ensureDirs();
    expect(() => adapter.resolveSafePath('../secret.txt')).not.toThrow(); // normalized inside root
    const resolved = adapter.resolveSafePath('../secret.txt');
    expect(resolved.startsWith(path.resolve(mediaDir))).toBe(true);
    expect(() => adapter.resolveSafePath('/etc/passwd')).toThrow(/absolute paths/i);
    expect(() => adapter.resolveSafePath('bad\0name.txt')).toThrow(/Invalid storage path/i);
  });

  it('creates valid .zip archive and reads entries via listZipEntries', () => {
    const zipBuf = buildZipBuffer([
      { name: 'hello.txt', data: Buffer.from('Hello Nexus!', 'utf8') },
      { name: 'nested/data.json', data: Buffer.from('{"ok":true}', 'utf8') },
    ]);
    const zipPath = path.join(tmpDir, 'bundle.zip');
    fs.writeFileSync(zipPath, zipBuf);

    const entries = listZipEntries(zipPath);
    expect(entries.length).toBe(2);
    expect(entries.map((e) => e.name)).toEqual(['hello.txt', 'nested/data.json']);
    expect(entries[0].sizeBytes).toBe(12);
  });

  it('evaluates quota thresholds warn_75, critical_90, blocked_98', () => {
    expect(computeQuotaThreshold(50)).toBe('ok');
    expect(computeQuotaThreshold(75)).toBe('warn_75');
    expect(computeQuotaThreshold(90)).toBe('critical_90');
    expect(computeQuotaThreshold(98)).toBe('blocked_98');

    const db = getDatabase();
    const repo = new MediaVaultRepository(db);
    repo.create({
      kind: 'video',
      filename: 'clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 950,
      relativePath: 'videos/clip.mp4',
      storageProvider: 'local',
    });

    expect(checkQuotaBeforeWrite(db, 0, 1000).threshold).toBe('critical_90');
    expect(() => checkQuotaBeforeWrite(db, 40, 1000)).toThrow(StorageQuotaExceededError);
  });

  it('serves HTTP 206 Partial Content on Range preview and skips pinned in delete-batch', async () => {
    const storage = new LocalStorageAdapter(mediaDir);
    const content = Buffer.from('0123456789ABCDEF');
    await storage.put('videos/sample.mp4', content);
    await storage.put('images/keep.png', Buffer.from('KEEP'));

    const repo = new MediaVaultRepository(getDatabase());
    const video = repo.create({
      kind: 'video',
      filename: 'sample.mp4',
      mimeType: 'video/mp4',
      sizeBytes: content.byteLength,
      relativePath: 'videos/sample.mp4',
      storageProvider: 'local',
    });
    const pinned = repo.create({
      kind: 'image',
      filename: 'keep.png',
      mimeType: 'image/png',
      sizeBytes: 4,
      relativePath: 'images/keep.png',
      storageProvider: 'local',
      pinned: true,
    });

    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const authRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
      const authData = (await authRes.json()) as { csrfToken?: string };
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const rangeRes = await fetch(`${baseUrl}/api/media/${video.id}/preview`, {
        headers: { Range: 'bytes=0-9', Cookie: cookie },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-9/${content.byteLength}`);
      expect(await rangeRes.text()).toBe('0123456789');

      const delRes = await fetch(`${baseUrl}/api/media/delete-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          ...(authData.csrfToken ? { 'X-Nexus-Csrf': authData.csrfToken } : {}),
        },
        body: JSON.stringify({ ids: [video.id, pinned.id] }),
      });
      expect(delRes.status).toBe(200);
      const delData = (await delRes.json()) as { deletedIds: string[]; skippedPinnedIds: string[]; freedBytes: number };
      expect(delData.deletedIds).toEqual([video.id]);
      expect(delData.skippedPinnedIds).toEqual([pinned.id]);
      expect(delData.freedBytes).toBe(content.byteLength);
      expect(repo.getById(video.id)).toBeNull();
      expect(repo.getById(pinned.id)).not.toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('serves preview and download with RFC 5987 Content-Disposition for Polish letters and arrows', async () => {
    const storage = new LocalStorageAdapter(mediaDir);
    const content = Buffer.from('FAKE-MP4-CONTENT');
    const displayName = 'Zażółć → Łódź.mp4';
    await storage.put('videos/zazolc_lodz.mp4', content);

    const repo = new MediaVaultRepository(getDatabase());
    const video = repo.create({
      kind: 'video',
      filename: displayName,
      mimeType: 'video/mp4',
      sizeBytes: content.byteLength,
      relativePath: 'videos/zazolc_lodz.mp4',
      storageProvider: 'local',
    });

    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const authRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const previewRes = await fetch(`${baseUrl}/api/media/${video.id}/preview`, { headers: { Cookie: cookie } });
      expect(previewRes.status).toBe(200);
      const previewCd = previewRes.headers.get('content-disposition') ?? '';
      expect(previewCd).toContain('inline; filename="');
      expect(previewCd).toContain(`filename*=UTF-8''${encodeURIComponent(displayName)}`);
      expect(await previewRes.text()).toBe('FAKE-MP4-CONTENT');

      const dlRes = await fetch(`${baseUrl}/api/media/${video.id}/download`, { headers: { Cookie: cookie } });
      expect(dlRes.status).toBe(200);
      const dlCd = dlRes.headers.get('content-disposition') ?? '';
      expect(dlCd).toContain('attachment; filename="');
      expect(dlCd).toContain(`filename*=UTF-8''${encodeURIComponent(displayName)}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
