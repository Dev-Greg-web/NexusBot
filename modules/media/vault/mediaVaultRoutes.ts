import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { getDatabase, withTransaction } from '../../../shared/database/db/connection.ts';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../../shared/database/cloud/pgMediaUsageRepos.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from './mediaStorageAdapter.ts';
import { MediaVaultRepository } from './mediaVaultRepo.ts';
import { buildZipFromAssets, listZipEntries } from './mediaArchiveBuilder.ts';
import { checkQuotaBeforeWrite, getConfiguredMediaQuotaBytes } from './mediaQuotaAlerts.ts';
import type { ByteRange, MediaAssetRecord, MediaKind, MediaSortMode } from './mediaVaultTypes.ts';
import { StorageQuotaExceededError } from './mediaVaultTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

function parseRangeHeader(rangeHeader: string | undefined, sizeBytes: number): ByteRange | null {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=') || sizeBytes <= 0) return null;
  const spec = rangeHeader.slice('bytes='.length).split(',')[0]?.trim();
  if (!spec) return null;
  const [startStr, endStr] = spec.split('-');
  let start = startStr ? Number(startStr) : 0;
  let end = endStr ? Number(endStr) : sizeBytes - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (!startStr && endStr) {
    start = Math.max(0, sizeBytes - end);
    end = sizeBytes - 1;
  }
  start = Math.max(0, Math.min(start, sizeBytes - 1));
  end = Math.max(start, Math.min(end, sizeBytes - 1));
  return { start, end };
}

function buildContentDisposition(kind: 'inline' | 'attachment', asciiSource: string, utf8Source = asciiSource): string {
  const asciiFallback = asciiSource.replace(/[^\x20-\x7E]|["\\]/g, '_');
  const cleanUtf8 = utf8Source.replace(/[\r\n\0\\/]/g, '_');
  const utf8Encoded = encodeURIComponent(cleanUtf8).replace(/['()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

function inferMimeType(filename: string, fallback: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  return fallback || 'application/octet-stream';
}

export async function handleMediaVaultRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/media')) return false;
  const usePg = isCloudPostgresActive();
  const db = usePg ? null : getDatabase();
  const repo = db ? new MediaVaultRepository(db) : null;
  const pgRepo = usePg ? new PgMediaVaultRepository() : null;
  const storage = createDefaultStorageAdapter();

  const getById = async (id: string): Promise<MediaAssetRecord | null> =>
    pgRepo ? pgRepo.getById(id) : repo!.getById(id);

  if (method === 'GET' && pathname === '/api/media') {
    if (repo) repo.deduplicateByPath();
    const opts = {
      kind: (searchParams.get('kind') as MediaKind | null) ?? undefined,
      sort: (searchParams.get('sort') as MediaSortMode | null) ?? undefined,
      q: searchParams.get('q') ?? undefined,
      limit: Number(searchParams.get('limit') ?? 100),
    };
    const assets = pgRepo ? await pgRepo.list(opts) : repo!.list(opts);
    sendJson(res, 200, { assets });
    return true;
  }

  if (method === 'GET' && pathname === '/api/media/quota') {
    const qBytes = getConfiguredMediaQuotaBytes();
    const quota = pgRepo ? await pgRepo.getQuotaSnapshot(qBytes) : repo!.getQuotaSnapshot(qBytes);
    sendJson(res, 200, { quota });
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/save') {
    const body = await readJsonBody(req);
    const content = typeof body.content === 'string' ? body.content : '';
    if (!content.trim()) { sendJson(res, 400, { error: 'content is required.' }); return true; }
    const rawName = typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : `canvas-${Date.now()}.html`;
    const filename = sanitizeFilename(rawName);
    const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : inferMimeType(filename, 'text/html');
    const kind = (typeof body.kind === 'string' ? body.kind : 'document') as MediaKind;
    const buf = Buffer.from(content, 'utf8');
    try {
      if (db) checkQuotaBeforeWrite(db, buf.byteLength);
      const relativePath = path.posix.join(getMediaSubdir(kind), `${randomUUID().slice(0, 8)}_${filename}`);
      await storage.put(relativePath, buf, mimeType);
      const payload = {
        kind, filename, mimeType, sizeBytes: buf.byteLength, relativePath,
        storageProvider: storage.provider,
        prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
        provider: 'canvas',
      };
      const created = pgRepo ? await pgRepo.create(payload) : repo!.create(payload);
      sendJson(res, 201, { asset: created });
    } catch (err) {
      if (err instanceof StorageQuotaExceededError) {
        sendJson(res, 507, { error: err.message, code: err.code, quota: err.snapshot });
        return true;
      }
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to save media asset.' });
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/archive') {
    const body = await readJsonBody(req);
    const assetIds = Array.isArray(body.assetIds)
      ? body.assetIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    if (assetIds.length === 0) { sendJson(res, 400, { error: 'assetIds array is required.' }); return true; }
    const fetched = await Promise.all(assetIds.map((id) => getById(id)));
    const assets = fetched.filter((a): a is MediaAssetRecord => a !== null);
    if (assets.length === 0) { sendJson(res, 404, { error: 'No matching assets found.' }); return true; }
    try {
      const zipBuffer = await buildZipFromAssets(assets, storage);
      if (db) checkQuotaBeforeWrite(db, zipBuffer.byteLength);
      const rawName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `archive-${Date.now()}.zip`;
      const filename = sanitizeFilename(rawName.endsWith('.zip') ? rawName : `${rawName}.zip`);
      const relativePath = path.posix.join(getMediaSubdir('archive'), `${randomUUID().slice(0, 8)}_${filename}`);
      await storage.put(relativePath, zipBuffer, 'application/zip');
      const payload = {
        kind: 'archive' as const, filename, mimeType: 'application/zip', sizeBytes: zipBuffer.byteLength,
        relativePath, storageProvider: storage.provider, prompt: `Archive of ${assets.length} asset(s)`,
      };
      const created = pgRepo ? await pgRepo.create(payload) : repo!.create(payload);
      sendJson(res, 201, { asset: created });
    } catch (err) {
      if (err instanceof StorageQuotaExceededError) {
        sendJson(res, 507, { error: err.message, code: err.code, quota: err.snapshot });
        return true;
      }
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to create archive.' });
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/media/delete-batch') {
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    const deletedIds: string[] = [];
    const skippedPinnedIds: string[] = [];
    const filesToDelete: string[] = [];
    let freedBytes = 0;

    if (pgRepo) {
      for (const id of ids) {
        const asset = await pgRepo.getById(id);
        if (!asset) continue;
        if (asset.pinned) { skippedPinnedIds.push(id); continue; }
        await pgRepo.deleteById(id);
        deletedIds.push(id); freedBytes += asset.sizeBytes;
        filesToDelete.push(asset.relativePath);
        if (asset.thumbnailPath) filesToDelete.push(asset.thumbnailPath);
      }
    } else if (db && repo) {
      withTransaction(db, () => {
        for (const id of ids) {
          const asset = repo.getById(id);
          if (!asset) continue;
          if (asset.pinned) { skippedPinnedIds.push(id); continue; }
          repo.deleteById(id);
          deletedIds.push(id); freedBytes += asset.sizeBytes;
          filesToDelete.push(asset.relativePath);
          if (asset.thumbnailPath) filesToDelete.push(asset.thumbnailPath);
        }
      });
    }

    for (const relPath of filesToDelete) {
      try { await storage.delete(relPath); } catch { /* ignore */ }
    }
    sendJson(res, 200, { deletedIds, skippedPinnedIds, freedBytes });
    return true;
  }

  const pinMatch = pathname.match(/^\/api\/media\/([^/]+)\/pin$/);
  if (method === 'PATCH' && pinMatch) {
    const body = await readJsonBody(req);
    const updated = pgRepo
      ? await pgRepo.setPinned(pinMatch[1], Boolean(body.pinned))
      : repo!.setPinned(pinMatch[1], Boolean(body.pinned));
    if (!updated) { sendJson(res, 404, { error: 'Asset not found.' }); return true; }
    sendJson(res, 200, { asset: updated });
    return true;
  }

  const entriesMatch = pathname.match(/^\/api\/media\/([^/]+)\/archive-entries$/);
  if (method === 'GET' && entriesMatch) {
    const asset = await getById(entriesMatch[1]);
    if (!asset || asset.kind !== 'archive') { sendJson(res, 404, { error: 'Archive not found.' }); return true; }
    if (!storage.resolveSafePath) {
      sendJson(res, 501, { error: 'Archive listing requires local filesystem storage.' });
      return true;
    }
    const fullPath = storage.resolveSafePath(asset.relativePath);
    if (!(await storage.exists(asset.relativePath))) { sendJson(res, 404, { error: 'Archive file missing on disk.' }); return true; }
    sendJson(res, 200, { entries: listZipEntries(fullPath) });
    return true;
  }

  const singleMatch = pathname.match(/^\/api\/media\/([^/]+)$/);
  if (method === 'GET' && singleMatch && singleMatch[1] !== 'quota') {
    const asset = await getById(singleMatch[1]);
    if (!asset) { sendJson(res, 404, { error: 'Asset not found.' }); return true; }
    sendJson(res, 200, { asset });
    return true;
  }

  const fileMatch = pathname.match(/^\/api\/media\/([^/]+)\/(preview|download)$/);
  if (method === 'GET' && fileMatch) {
    const [, id, mode] = fileMatch;
    const asset = await getById(id);
    if (!asset) { sendJson(res, 404, { error: 'Asset not found.' }); return true; }
    if (!(await storage.exists(asset.relativePath))) { sendJson(res, 404, { error: 'Asset file missing in storage.' }); return true; }
    if (pgRepo) await pgRepo.touchAccessed(id);
    else repo!.touchAccessed(id);

    const safeName = sanitizeFilename(asset.filename);
    const lowerName = safeName.toLowerCase();
    const wantsInline = mode === 'preview' || searchParams.get('inline') === '1' || searchParams.get('disposition') === 'inline';
    const isHtmlInline = lowerName.endsWith('.html') || lowerName.endsWith('.htm') || asset.mimeType.startsWith('text/html');
    const isSvgInline = lowerName.endsWith('.svg') || asset.mimeType === 'image/svg+xml';
    const isPdf = lowerName.endsWith('.pdf') || asset.mimeType === 'application/pdf';
    const resolvedMime = inferMimeType(safeName, asset.mimeType);
    const effectiveMime = wantsInline && isSvgInline ? 'text/plain; charset=utf-8' : (isHtmlInline ? 'text/html; charset=utf-8' : resolvedMime);
    const disposition = buildContentDisposition(!wantsInline || isSvgInline ? 'attachment' : 'inline', safeName, asset.filename);
    const baseHeaders: Record<string, string> = {
      'Content-Type': effectiveMime,
      'Content-Disposition': disposition,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (wantsInline && isHtmlInline) {
      baseHeaders['Content-Security-Policy'] = 'sandbox allow-scripts allow-forms allow-modals';
    } else if (wantsInline && !isPdf) {
      baseHeaders['Content-Security-Policy'] = 'sandbox';
    }
    const range = mode === 'preview'
      ? parseRangeHeader(Array.isArray(req.headers.range) ? req.headers.range[0] : req.headers.range, asset.sizeBytes)
      : null;
    if (range) {
      res.writeHead(206, { ...baseHeaders, 'Content-Range': `bytes ${range.start}-${range.end}/${asset.sizeBytes}`, 'Content-Length': String(range.end - range.start + 1) });
      (await storage.getStream(asset.relativePath, range)).pipe(res);
      return true;
    }
    res.writeHead(200, { ...baseHeaders, 'Content-Length': String(asset.sizeBytes) });
    (await storage.getStream(asset.relativePath)).pipe(res);
    return true;
  }

  return false;
}
