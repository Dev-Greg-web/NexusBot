import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { normalizeRelativePath } from './mediaStorageAdapter.ts';
import type {
  MediaAssetRecord,
  MediaKind,
  MediaSortMode,
  QuotaThreshold,
  StorageProvider,
  StorageQuotaSnapshot,
} from './mediaVaultTypes.ts';

interface MediaAssetRow {
  id: string;
  kind: MediaKind;
  filename: string;
  mime_type: string;
  size_bytes: number;
  relative_path: string;
  thumbnail_path: string | null;
  storage_provider: StorageProvider;
  pinned: number;
  prompt: string | null;
  provider: string | null;
  agent_id: string | null;
  task_id: string | null;
  last_accessed_at: string | null;
  created_at: string;
}

const ALL_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document', 'presentation', 'archive', 'other'];

export function computeQuotaThreshold(usedPercent: number): QuotaThreshold {
  if (usedPercent >= 98) return 'blocked_98';
  if (usedPercent >= 90) return 'critical_90';
  if (usedPercent >= 75) return 'warn_75';
  return 'ok';
}

function rowToAsset(row: MediaAssetRow): MediaAssetRecord {
  return {
    id: row.id,
    kind: row.kind,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    relativePath: row.relative_path,
    thumbnailPath: row.thumbnail_path ?? undefined,
    storageProvider: row.storage_provider,
    pinned: Boolean(row.pinned),
    prompt: row.prompt ?? undefined,
    provider: row.provider ?? undefined,
    agentId: row.agent_id ?? undefined,
    taskId: row.task_id ?? undefined,
    lastAccessedAt: row.last_accessed_at ?? undefined,
    createdAt: row.created_at,
  };
}

export class MediaVaultRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getByRelativePath(relativePath: string): MediaAssetRecord | null {
    const target = normalizeRelativePath(relativePath);
    if (!target) return null;
    const rows = this.db.prepare('SELECT * FROM media_assets ORDER BY pinned DESC, created_at ASC').all() as unknown as MediaAssetRow[];
    const match = rows.find((r) => normalizeRelativePath(r.relative_path) === target);
    return match ? rowToAsset(match) : null;
  }

  getByFilenameAndSize(filename: string, sizeBytes: number): MediaAssetRecord | null {
    const name = filename.trim().toLowerCase();
    const size = Math.max(0, Math.round(sizeBytes));
    if (!name || size === 0) return null;
    const row = this.db
      .prepare('SELECT * FROM media_assets WHERE LOWER(filename) = ? AND size_bytes = ? ORDER BY pinned DESC, created_at ASC LIMIT 1')
      .get(name, size) as unknown as MediaAssetRow | undefined;
    return row ? rowToAsset(row) : null;
  }

  deduplicateByPath(): number {
    const rows = this.db.prepare('SELECT * FROM media_assets ORDER BY pinned DESC, created_at ASC').all() as unknown as MediaAssetRow[];
    const seenPath = new Set<string>();
    const seenNameSize = new Set<string>();
    const toDelete: string[] = [];
    for (const r of rows) {
      const pathKey = normalizeRelativePath(r.relative_path);
      const nameKey = Number(r.size_bytes) > 0 ? `${r.filename.trim().toLowerCase()}|${Number(r.size_bytes)}` : '';
      const isDup = (pathKey && seenPath.has(pathKey)) || (nameKey && seenNameSize.has(nameKey));
      if (isDup) {
        toDelete.push(r.id);
      } else {
        if (pathKey) seenPath.add(pathKey);
        if (nameKey) seenNameSize.add(nameKey);
      }
    }
    if (toDelete.length === 0) return 0;
    const del = this.db.prepare('DELETE FROM media_assets WHERE id = ?');
    for (const id of toDelete) del.run(id);
    return toDelete.length;
  }

  create(input: Omit<MediaAssetRecord, 'id' | 'createdAt' | 'pinned'> & { id?: string; pinned?: boolean; createdAt?: string }): MediaAssetRecord {
    const existing = this.getByRelativePath(input.relativePath) ?? this.getByFilenameAndSize(input.filename, input.sizeBytes);
    if (existing) return existing;

    const id = input.id?.trim() || `med-${randomUUID().slice(0, 12)}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const pinned = input.pinned ? 1 : 0;
    this.db.prepare(`
      INSERT INTO media_assets (
        id, kind, filename, mime_type, size_bytes, relative_path, thumbnail_path,
        storage_provider, pinned, prompt, provider, agent_id, task_id, last_accessed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.kind,
      input.filename,
      input.mimeType,
      Math.max(0, Math.round(input.sizeBytes)),
      input.relativePath,
      input.thumbnailPath ?? null,
      input.storageProvider,
      pinned,
      input.prompt ?? null,
      input.provider ?? null,
      input.agentId ?? null,
      input.taskId ?? null,
      input.lastAccessedAt ?? null,
      createdAt,
    );
    return this.getById(id)!;
  }

  getById(id: string): MediaAssetRecord | null {
    const row = this.db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id) as unknown as MediaAssetRow | undefined;
    return row ? rowToAsset(row) : null;
  }

  list(opts: { kind?: MediaKind; sort?: MediaSortMode; q?: string; limit?: number } = {}): MediaAssetRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts.kind && ALL_KINDS.includes(opts.kind)) {
      clauses.push('kind = ?');
      params.push(opts.kind);
    }
    if (opts.q?.trim()) {
      clauses.push('(LOWER(filename) LIKE ? OR LOWER(COALESCE(prompt, \'\')) LIKE ?)');
      const like = `%${opts.q.trim().toLowerCase()}%`;
      params.push(like, like);
    }
    let orderBy = 'created_at DESC';
    if (opts.sort === 'oldest') orderBy = 'created_at ASC';
    else if (opts.sort === 'largest') orderBy = 'size_bytes DESC, created_at DESC';
    else if (opts.sort === 'unused') {
      clauses.push('pinned = 0');
      orderBy = 'COALESCE(last_accessed_at, created_at) ASC';
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Math.round(opts.limit ?? 100)));
    params.push(limit);
    const rows = this.db.prepare(`SELECT * FROM media_assets ${where} ORDER BY ${orderBy} LIMIT ?`).all(...params) as unknown as MediaAssetRow[];
    return rows.map(rowToAsset);
  }

  setPinned(id: string, pinned: boolean): MediaAssetRecord | null {
    const res = this.db.prepare('UPDATE media_assets SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id);
    if (Number(res.changes) === 0) return null;
    return this.getById(id);
  }

  touchAccessed(id: string): void {
    this.db.prepare('UPDATE media_assets SET last_accessed_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  deleteById(id: string): boolean {
    const res = this.db.prepare('DELETE FROM media_assets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  getQuotaSnapshot(quotaBytes: number): StorageQuotaSnapshot {
    const safeQuota = Math.max(1, Math.round(quotaBytes));
    const rows = this.db.prepare(`
      SELECT kind, COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total
      FROM media_assets
      GROUP BY kind
    `).all() as unknown as Array<{ kind: MediaKind; cnt: number; total: number }>;

    const byKind: Record<MediaKind, number> = {
      image: 0, video: 0, audio: 0, document: 0, presentation: 0, archive: 0, other: 0,
    };
    let usedBytes = 0;
    let assetCount = 0;
    for (const row of rows) {
      const bytes = Number(row.total ?? 0);
      byKind[row.kind] = bytes;
      usedBytes += bytes;
      assetCount += Number(row.cnt ?? 0);
    }
    const usedPercent = Math.min(100, Number(((usedBytes / safeQuota) * 100).toFixed(2)));
    return {
      quotaBytes: safeQuota,
      usedBytes,
      usedPercent,
      threshold: computeQuotaThreshold(usedPercent),
      assetCount,
      byKind,
    };
  }
}
