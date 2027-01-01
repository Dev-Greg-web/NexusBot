import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { parsePythonJsonOutput } from '../presentations/presentationEngineRunner.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import type { MediaKind } from '../media/vault/mediaVaultTypes.ts';
import type { ArtifactFormat } from './artifactThemes.ts';

const MIME_MAP: Record<ArtifactFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  html: 'text/html; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
};

export async function registerArtifactInVault(
  filePath: string,
  format: ArtifactFormat,
  title: string,
): Promise<{ ok: true; mediaAssetId: string } | { ok: false; error: string }> {
  try {
    const storage = createDefaultStorageAdapter();
    const kind: MediaKind = format === 'pptx' ? 'presentation' : 'document';
    const safeName = sanitizeFilename(path.basename(filePath));
    const relPath = path.posix.join(getMediaSubdir(kind), `${Date.now()}_${safeName}`);
    const bytes = readFileSync(filePath);
    await storage.put(relPath, bytes, MIME_MAP[format]);
    const payload = {
      kind, filename: safeName, mimeType: MIME_MAP[format], sizeBytes: bytes.byteLength,
      relativePath: relPath, storageProvider: storage.provider, prompt: title,
    };
    const asset = isCloudPostgresActive()
      ? await new PgMediaVaultRepository().create(payload)
      : new MediaVaultRepository(getDatabase()).create(payload);
    return { ok: true, mediaAssetId: asset.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function verifyGeneratedPdf(
  filePath: string,
): Promise<{ ok: boolean; pageCount: number; textLen: number; error?: string }> {
  const proc = await runProcessAsync(
    resolvePythonBin(),
    [
      '-c',
      `import json, sys; from pypdf import PdfReader; r=PdfReader(sys.argv[1]); pages=[(p.extract_text() or '').strip() for p in r.pages]; print(json.dumps({'pageCount':len(pages),'textLen':sum(len(p) for p in pages)}))`,
      filePath,
    ],
    { timeoutMs: 20_000, maxOutputBytes: 1024 * 1024, extraEnv: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } },
  );
  if (!proc.ok) {
    return { ok: false, pageCount: 0, textLen: 0, error: 'Nie udało się zweryfikować pliku PDF (pypdf).' };
  }
  const parsed = parsePythonJsonOutput<{ pageCount: number; textLen: number }>(proc.stdout);
  if (!parsed.ok || !parsed.value) {
    return { ok: false, pageCount: 0, textLen: 0, error: 'Nie udało się odczytać metadanych PDF.' };
  }
  const { pageCount, textLen } = parsed.value;
  if (pageCount < 1 || textLen < 120) {
    return {
      ok: false,
      pageCount,
      textLen,
      error: `Wygenerowany PDF okazał się pusty lub niekompletny (strony: ${pageCount}, znaków tekstu: ${textLen}).`,
    };
  }
  return { ok: true, pageCount, textLen };
}
