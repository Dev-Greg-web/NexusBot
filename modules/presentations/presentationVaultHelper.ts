import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import { parsePythonJsonOutput, runPythonEngine, verifyFreshArtifact } from './presentationEngineRunner.ts';
import type { PresentationRequirementsContract } from './presentationRequirements.ts';
import type { PresentationInspectResult } from './presentationTypes.ts';

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export async function registerPresentationInVault(
  filePath: string,
  title?: string,
): Promise<{ ok: true; mediaAssetId: string } | { ok: false; error: string }> {
  try {
    const storage = createDefaultStorageAdapter();
    const safeName = sanitizeFilename(path.basename(filePath));
    const relPath = path.posix.join(getMediaSubdir('presentation'), `${Date.now()}_${safeName}`);
    const bytes = readFileSync(filePath);
    await storage.put(relPath, bytes, PPTX_MIME);
    const payload = {
      kind: 'presentation' as const,
      filename: safeName,
      mimeType: PPTX_MIME,
      sizeBytes: bytes.byteLength,
      relativePath: relPath,
      storageProvider: storage.provider,
      prompt: title,
    };
    const asset = isCloudPostgresActive()
      ? await new PgMediaVaultRepository().create(payload)
      : new MediaVaultRepository(getDatabase()).create(payload);
    if (getRuntimeConfig().isCloud && filePath.startsWith(os.tmpdir())) {
      try { rmSync(filePath, { force: true }); } catch { /* noop */ }
    }
    return { ok: true, mediaAssetId: asset.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function executePresentationInspect(params: {
  toolName: string;
  args: Record<string, unknown>;
  approvedDirs: string[];
  opts: { allowAllUserDirs?: boolean; taskId?: string };
  requirements?: PresentationRequirementsContract;
  started: number;
}): Promise<ComputerToolResult> {
  const { toolName, args, approvedDirs, opts, requirements, started } = params;
  const rawPath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
  if (!rawPath) {
    return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Missing required parameter "filePath".', verified: false, durationMs: Date.now() - started };
  }
  let resolvedFilePath: string;
  try {
    resolvedFilePath = validateApprovedPath(rawPath, approvedDirs, opts);
  } catch (err) {
    return { ok: false, status: 'blocked', toolName, source: 'local_fs', text: '', error: err instanceof Error ? err.message : 'File path is not allowed.', verified: false, durationMs: Date.now() - started };
  }
  const fresh = verifyFreshArtifact(opts.taskId, resolvedFilePath);
  if (!fresh.ok) return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: fresh.error, verified: false, durationMs: Date.now() - started };
  const run = await runPythonEngine('inspect', ['--file', resolvedFilePath], 30_000);
  if (!run.ok) {
    return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: `Presentation inspection failed: ${run.stderr || run.stdout}`, verified: false, durationMs: Date.now() - started };
  }
  const parsedInspect = parsePythonJsonOutput<PresentationInspectResult>(run.stdout);
  if (!parsedInspect.ok) {
    return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: `Presentation inspection returned invalid JSON: ${parsedInspect.error}`, verified: false, durationMs: Date.now() - started };
  }
  const inspected = parsedInspect.value;
  const ooxmlValid = Boolean(inspected.valid) && inspected.issues.filter((i) => i.severity === 'error').length === 0;
  const slideCountMatched =
    requirements?.requestedSlideCount === undefined
      ? inspected.slideCount > 0
      : inspected.slideCount === requirements.requestedSlideCount;
  const criticalOk = ooxmlValid && slideCountMatched;
  return {
    ok: criticalOk,
    status: criticalOk ? 'verified' : 'error',
    toolName, source: 'local_fs',
    text: JSON.stringify({ ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount }, null, 2),
    raw: { ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount, execution: fresh.proof },
    error: !ooxmlValid
      ? `Visual/structural QA found ${inspected.issues.length} issue(s). Fix and rebuild before declaring COMPLETED.`
      : !slideCountMatched
        ? `Slide count mismatch: requested exactly ${requirements?.requestedSlideCount} slides, but PPTX contains ${inspected.slideCount}.`
        : undefined,
    verified: criticalOk, durationMs: Date.now() - started,
  };
}
