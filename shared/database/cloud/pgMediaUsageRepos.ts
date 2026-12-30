import { randomUUID } from 'node:crypto';
import { computeQuotaThreshold } from '../../../modules/media/vault/mediaVaultRepo.ts';
import type {
  MediaAssetRecord,
  MediaKind,
  MediaSortMode,
  StorageProvider,
  StorageQuotaSnapshot,
} from '../../../modules/media/vault/mediaVaultTypes.ts';
import type { StudyGuideRecord } from '../../../modules/learning/studyGuideRepo.ts';
import { queryWithRetry } from './pgPool.ts';

const ALL_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document', 'presentation', 'archive', 'other'];

function rowToAsset(r: Record<string, unknown>): MediaAssetRecord {
  return {
    id: String(r.id),
    kind: String(r.kind) as MediaKind,
    filename: String(r.filename),
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes ?? 0),
    relativePath: String(r.relative_path),
    thumbnailPath: r.thumbnail_path ? String(r.thumbnail_path) : undefined,
    storageProvider: String(r.storage_provider ?? 'r2') as StorageProvider,
    pinned: Boolean(Number(r.pinned ?? 0)),
    prompt: r.prompt ? String(r.prompt) : undefined,
    provider: r.provider ? String(r.provider) : undefined,
    agentId: r.agent_id ? String(r.agent_id) : undefined,
    taskId: r.task_id ? String(r.task_id) : undefined,
    lastAccessedAt: r.last_accessed_at ? String(r.last_accessed_at) : undefined,
    createdAt: String(r.created_at),
  };
}

export class PgMediaVaultRepository {
  async getById(id: string): Promise<MediaAssetRecord | null> {
    const res = await queryWithRetry('SELECT * FROM media_assets WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? rowToAsset(res.rows[0]) : null;
  }

  async getByRelativePath(relativePath: string): Promise<MediaAssetRecord | null> {
    const res = await queryWithRetry('SELECT * FROM media_assets WHERE relative_path = $1 LIMIT 1', [relativePath]);
    return res.rows[0] ? rowToAsset(res.rows[0]) : null;
  }

  async create(
    input: Omit<MediaAssetRecord, 'id' | 'createdAt' | 'pinned'> & { id?: string; pinned?: boolean; createdAt?: string },
  ): Promise<MediaAssetRecord> {
    const existing = await this.getByRelativePath(input.relativePath);
    if (existing) return existing;
    const id = input.id?.trim() || `med-${randomUUID().slice(0, 12)}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const res = await queryWithRetry(
      `INSERT INTO media_assets (
        id, kind, filename, mime_type, size_bytes, relative_path, thumbnail_path,
        storage_provider, pinned, prompt, provider, agent_id, task_id, last_accessed_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [
        id, input.kind, input.filename, input.mimeType, Math.max(0, Math.round(input.sizeBytes)),
        input.relativePath, input.thumbnailPath ?? null, input.storageProvider,
        input.pinned ? 1 : 0, input.prompt ?? null, input.provider ?? null,
        input.agentId ?? null, input.taskId ?? null, input.lastAccessedAt ?? null, createdAt,
      ],
    );
    return rowToAsset(res.rows[0]);
  }

  async list(opts: { kind?: MediaKind; sort?: MediaSortMode; q?: string; limit?: number } = {}): Promise<MediaAssetRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (opts.kind && ALL_KINDS.includes(opts.kind)) {
      clauses.push(`kind = $${params.push(opts.kind)}`);
    }
    if (opts.q?.trim()) {
      const like = `%${opts.q.trim().toLowerCase()}%`;
      const p1 = params.push(like);
      const p2 = params.push(like);
      clauses.push(`(LOWER(filename) LIKE $${p1} OR LOWER(COALESCE(prompt, '')) LIKE $${p2})`);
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
    const pLimit = params.push(limit);
    const res = await queryWithRetry(`SELECT * FROM media_assets ${where} ORDER BY ${orderBy} LIMIT $${pLimit}`, params);
    return res.rows.map(rowToAsset);
  }

  async setPinned(id: string, pinned: boolean): Promise<MediaAssetRecord | null> {
    const res = await queryWithRetry(
      'UPDATE media_assets SET pinned = $1 WHERE id = $2 RETURNING *',
      [pinned ? 1 : 0, id],
    );
    return res.rows[0] ? rowToAsset(res.rows[0]) : null;
  }

  async touchAccessed(id: string): Promise<void> {
    await queryWithRetry('UPDATE media_assets SET last_accessed_at = $1 WHERE id = $2', [new Date().toISOString(), id]);
  }

  async deleteById(id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM media_assets WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async getQuotaSnapshot(quotaBytes: number): Promise<StorageQuotaSnapshot> {
    const safeQuota = Math.max(1, Math.round(quotaBytes));
    const res = await queryWithRetry<{ kind: MediaKind; cnt: string; total: string }>(
      'SELECT kind, COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total FROM media_assets GROUP BY kind',
    );
    const byKind: Record<MediaKind, number> = {
      image: 0, video: 0, audio: 0, document: 0, presentation: 0, archive: 0, other: 0,
    };
    let usedBytes = 0;
    let assetCount = 0;
    for (const row of res.rows) {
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

export class PgUsageRepository {
  async listLedger(limit = 50): Promise<Record<string, unknown>[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    const res = await queryWithRetry(
      'SELECT * FROM usage_ledger ORDER BY created_at DESC LIMIT $1',
      [safeLimit],
    );
    return res.rows;
  }

  async getSummary(): Promise<{ totalRequests: number; totalTokens: number; totalEstimatedCostUsd: number; byProvider: Record<string, { requests: number; tokens: number; costUsd: number }> }> {
    const res = await queryWithRetry<{ provider: string; reqs: string; tokens: string; cost: string }>(
      `SELECT provider, COUNT(*) AS reqs, COALESCE(SUM(total_tokens), 0) AS tokens,
              COALESCE(SUM(COALESCE(estimated_cost_usd, 0)), 0) AS cost
       FROM usage_ledger GROUP BY provider`,
    );
    const byProvider: Record<string, { requests: number; tokens: number; costUsd: number }> = {};
    let totalRequests = 0;
    let totalTokens = 0;
    let totalEstimatedCostUsd = 0;
    for (const r of res.rows) {
      const reqs = Number(r.reqs ?? 0);
      const tokens = Number(r.tokens ?? 0);
      const costUsd = Number(r.cost ?? 0);
      byProvider[r.provider] = { requests: reqs, tokens, costUsd };
      totalRequests += reqs;
      totalTokens += tokens;
      totalEstimatedCostUsd += costUsd;
    }
    return { totalRequests, totalTokens, totalEstimatedCostUsd, byProvider };
  }
}

export class PgStudyGuideRepository {
  private mapRow(r: Record<string, unknown>): StudyGuideRecord {
    return {
      id: String(r.id),
      title: String(r.title),
      topic: String(r.topic),
      markdown: String(r.markdown),
      sourceQuizId: r.source_quiz_id ? String(r.source_quiz_id) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  async list(): Promise<StudyGuideRecord[]> {
    const res = await queryWithRetry('SELECT * FROM learning_study_guides ORDER BY updated_at DESC LIMIT 100');
    return res.rows.map((r) => this.mapRow(r));
  }

  async getById(id: string): Promise<StudyGuideRecord | null> {
    const res = await queryWithRetry('SELECT * FROM learning_study_guides WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? this.mapRow(res.rows[0]) : null;
  }

  async create(input: { title: string; topic: string; markdown: string; sourceQuizId?: string }): Promise<StudyGuideRecord> {
    const id = `guide-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const res = await queryWithRetry(
      `INSERT INTO learning_study_guides (id, title, topic, markdown, source_quiz_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, input.title.trim(), input.topic.trim(), input.markdown, input.sourceQuizId ?? null, now, now],
    );
    return this.mapRow(res.rows[0]);
  }

  async delete(id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM learning_study_guides WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }
}
