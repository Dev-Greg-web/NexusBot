import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from './mediaStorageAdapter.ts';
import { MediaVaultRepository } from './mediaVaultRepo.ts';

export async function registerHtmlFileInVault(filePath: string, titleHint?: string): Promise<string | undefined> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '.html' && ext !== '.htm') return undefined;
  try {
    const storage = createDefaultStorageAdapter();
    const safeName = sanitizeFilename(path.basename(filePath));
    const relPath = path.posix.join(getMediaSubdir('document'), `${Date.now()}_${safeName}`);
    const bytes = readFileSync(filePath);
    await storage.put(relPath, bytes, 'text/html; charset=utf-8');
    const payload = {
      kind: 'document' as const,
      filename: safeName,
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: bytes.byteLength,
      relativePath: relPath,
      storageProvider: storage.provider,
      prompt: titleHint || safeName.replace(/\.[^.]+$/, ''),
    };
    const asset = isCloudPostgresActive()
      ? await new PgMediaVaultRepository().create(payload)
      : new MediaVaultRepository(getDatabase()).create(payload);
    return asset.id;
  } catch {
    return undefined;
  }
}
