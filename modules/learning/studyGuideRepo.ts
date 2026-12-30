import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';
import { createObjectStorage } from '../../shared/storage/objectStorage.ts';
import { transliteratePolish } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';

export interface StudyGuideRecord {
  id: string;
  title: string;
  topic: string;
  markdown: string;
  sourceQuizId?: string;
  createdAt: string;
  updatedAt: string;
}

export class StudyGuideRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  list(): StudyGuideRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM learning_study_guides ORDER BY updated_at DESC LIMIT 100')
      .all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      topic: String(r.topic),
      markdown: String(r.markdown),
      sourceQuizId: r.source_quiz_id ? String(r.source_quiz_id) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  getById(id: string): StudyGuideRecord | null {
    const r = this.db
      .prepare('SELECT * FROM learning_study_guides WHERE id = ?')
      .get(id) as unknown as Record<string, unknown> | undefined;
    if (!r) return null;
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

  create(input: { title: string; topic: string; markdown: string; sourceQuizId?: string }): StudyGuideRecord {
    const id = `guide-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO learning_study_guides (id, title, topic, markdown, source_quiz_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.title.trim(), input.topic.trim(), input.markdown, input.sourceQuizId ?? null, now, now);
    return this.getById(id)!;
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM learning_study_guides WHERE id = ?').run(id).changes) > 0;
  }
}

export function saveGeneratedHtmlToVault(
  db: DatabaseSync,
  title: string,
  html: string,
  prompt: string,
): { assetId: string; filename: string; relativePath: string } {
  const dir = path.resolve(process.cwd(), 'data', 'media', 'learning-apps');
  mkdirSync(dir, { recursive: true });
  const base =
    transliteratePolish(title || 'nexus-app')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'nexus_app';
  const filename = `${base}_${Date.now()}.html`;
  const fullPath = path.join(dir, filename);
  writeFileSync(fullPath, html, 'utf8');
  const relativePath = path.posix.join('learning-apps', filename);
  const asset = new MediaVaultRepository(db).create({
    kind: 'document',
    filename,
    mimeType: 'text/html',
    sizeBytes: Buffer.byteLength(html, 'utf8'),
    relativePath,
    storageProvider: 'local',
    prompt: prompt.slice(0, 300),
    provider: 'learning-studio',
  });
  return { assetId: asset.id, filename, relativePath };
}

export async function saveGeneratedHtmlToVaultAsync(
  db: DatabaseSync | null,
  title: string,
  html: string,
  prompt: string,
): Promise<{ assetId: string; filename: string; relativePath: string }> {
  const base =
    transliteratePolish(title || 'nexus-app')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'nexus_app';
  const filename = `${base}_${Date.now()}.html`;
  const relativePath = path.posix.join('learning-apps', filename);
  const bytes = Buffer.from(html, 'utf8');
  const storage = createObjectStorage();
  await storage.put(relativePath, bytes, 'text/html; charset=utf-8');
  const payload = {
    kind: 'document' as const,
    filename,
    mimeType: 'text/html',
    sizeBytes: bytes.byteLength,
    relativePath,
    storageProvider: storage.provider,
    prompt: prompt.slice(0, 300),
    provider: 'learning-studio',
  };
  const asset = isCloudPostgresActive() || !db
    ? await new PgMediaVaultRepository().create(payload)
    : new MediaVaultRepository(db).create(payload);
  return { assetId: asset.id, filename, relativePath };
}
