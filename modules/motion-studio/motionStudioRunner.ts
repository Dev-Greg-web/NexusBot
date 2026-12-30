import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { probeMediaFile } from '../media/video/mediaProbe.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import {
  auditMotionFramesWithVision,
  fixMotionSceneCompileWithAi,
  fixMotionSceneVisionWithAi,
  generateMotionSceneWithAi,
  validateSceneCodeSafety,
} from './motionModelClient.ts';
import {
  cleanupJobWorkspace,
  compileAndBundleScene,
  prepareJobWorkspace,
  renderFinalMp4,
  renderPreviewFrames,
  updateSceneCode,
} from './motionRemotionBridge.ts';
import { buildDefaultSfxCues, muxVideoWithSfx, renderSfxTrackWav } from './motionSfxSynth.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  resolveMotionDimensions,
  type MotionGenerateRequest,
  type MotionGenerateResult,
  type MotionJobProgressEvent,
  type MotionPreviewFrame,
  type MotionRunnerDeps,
  type MotionSavedAsset,
  type MotionWorkspaceHandle,
} from './motionTypes.ts';

const MAX_COMPILE_REPAIRS = 2;

function toSlug(title: string): string {
  return sanitizeFilename(title.replace(/\s+/g, '_').replace(/\.mp4$/i, '')).slice(0, 64) || 'motion_reel';
}

async function defaultSaveToVault(input: {
  jobId: string;
  title: string;
  prompt: string;
  mp4Path: string;
  thumbnailPath?: string;
  modelId: string;
}): Promise<MotionSavedAsset> {
  const storage = createDefaultStorageAdapter();
  const filename = `${toSlug(input.title)}_${input.jobId.slice(-6)}.mp4`;
  const relativePath = path.posix.join(getMediaSubdir('video'), `${randomUUID().slice(0, 8)}_${filename}`);
  const mp4Buf = await fs.promises.readFile(input.mp4Path);
  await storage.put(relativePath, mp4Buf, 'video/mp4');

  let thumbRel: string | undefined;
  if (input.thumbnailPath && fs.existsSync(input.thumbnailPath)) {
    thumbRel = path.posix.join(getMediaSubdir('image'), `${randomUUID().slice(0, 8)}_${toSlug(input.title)}_thumb.png`);
    const thumbBuf = await fs.promises.readFile(input.thumbnailPath);
    await storage.put(thumbRel, thumbBuf, 'image/png');
  }

  const asset = new MediaVaultRepository(getDatabase()).create({
    kind: 'video',
    filename,
    mimeType: 'video/mp4',
    sizeBytes: mp4Buf.byteLength,
    relativePath,
    thumbnailPath: thumbRel,
    storageProvider: storage.provider,
    prompt: input.prompt,
    provider: `motion-studio:${input.modelId}`,
  });

  const resolvedPath = storage.resolveSafePath ? storage.resolveSafePath(relativePath) : input.mp4Path;
  return {
    id: asset.id,
    filePath: resolvedPath,
    previewUrl: `/api/media/${asset.id}/preview`,
    downloadUrl: `/api/media/${asset.id}/download`,
  };
}

export async function runMotionStudioJob(
  req: MotionGenerateRequest,
  opts: {
    jobId?: string;
    signal?: AbortSignal;
    onStage?: (ev: MotionJobProgressEvent) => void;
    deps?: MotionRunnerDeps;
  } = {},
): Promise<MotionGenerateResult> {
  const deps = opts.deps ?? {};
  const isCloud = deps.isCloud ? deps.isCloud() : getRuntimeConfig().isCloud;
  if (isCloud) {
    const payload = unavailableInCloudPayload(
      'motion-studio',
      'NEXUS Motion Studio (render Remotion/Chromium) jest niedostępny w trybie chmurowym (limit pamięci Render). Uruchom lokalnie.',
    );
    return { ok: false, status: payload.status, error: payload.error };
  }

  const jobId = opts.jobId ?? `ms_${randomUUID().slice(0, 10)}`;
  const maxVision = Math.max(1, Math.min(3, req.maxVisionIterations ?? 3));
  const effort = req.effort ?? DEFAULT_MOTION_EFFORT;
  const targetModel = req.modelId ?? DEFAULT_MOTION_MODEL;
  const dims = resolveMotionDimensions(req.aspectRatio);

  const emit = (stage: MotionJobProgressEvent['stage'], detail: string, visionIteration: number, extra?: Partial<MotionJobProgressEvent>) => {
    opts.onStage?.({
      stage,
      detail,
      visionIteration,
      maxVisionIterations: maxVision,
      modelId: targetModel,
      ...extra,
    });
  };

  const genScene = deps.generateScene ?? generateMotionSceneWithAi;
  const fixCompile = deps.fixSceneCompile ?? fixMotionSceneCompileWithAi;
  const auditFrames = deps.auditFrames ?? auditMotionFramesWithVision;
  const fixVision = deps.fixSceneVision ?? fixMotionSceneVisionWithAi;
  const prepWs = deps.prepareWorkspace ?? prepareJobWorkspace;
  const writeScene = deps.updateSceneCode ?? updateSceneCode;
  const compileWs = deps.compileAndBundle ?? compileAndBundleScene;
  const renderFrames = deps.renderPreviewFrames ?? renderPreviewFrames;
  const renderMp4 = deps.renderFinalMp4 ?? renderFinalMp4;
  const synthWav = deps.renderSfxWav ?? renderSfxTrackWav;
  const muxSfx = deps.muxVideoWithSfx ?? muxVideoWithSfx;
  const probe = deps.probeFile ?? probeMediaFile;
  const saveVault = deps.saveToVault ?? defaultSaveToVault;
  const cleanupWs = deps.cleanup ?? cleanupJobWorkspace;

  let ws: MotionWorkspaceHandle | null = null;
  let compileAttempts = 0;
  let visionIterations = 0;

  try {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    emit('writing_scene', `Piszę scenę z ${targetModel} (${effort})…`, 0);
    let scene = await genScene(req, opts.signal);
    const activeModel = scene.modelId || targetModel;

    const initialSafety = validateSceneCodeSafety(scene.code);
    if (!initialSafety.ok) {
      compileAttempts += 1;
      emit('compiling', 'Naprawiam niedozwolone importy lub brak eksportu MotionScene…', 0, { compileAttempt: compileAttempts, modelId: activeModel });
      scene = await fixCompile(scene.code, initialSafety.error, req, opts.signal);
      const retrySafety = validateSceneCodeSafety(scene.code);
      if (!retrySafety.ok) {
        return { ok: false, error: retrySafety.error };
      }
    }

    ws = prepWs(jobId, scene.code, req);
    let lastFrames: MotionPreviewFrame[] = [];

    for (let iter = 1; iter <= maxVision; iter++) {
      visionIterations = iter;
      let compiled = false;
      let lastCompileError = '';

      for (let c = 0; c <= MAX_COMPILE_REPAIRS; c++) {
        killSwitch.assertAuthorized();
        if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

        compileAttempts += 1;
        emit('compiling', c === 0 ? 'Kompiluję i pakuję scenę Remotion…' : `Poprawiam błędy kompilacji (próba ${c + 1})…`, iter, {
          compileAttempt: compileAttempts,
          modelId: scene.modelId || activeModel,
        });

        writeScene(ws, scene.code);
        const compileRes = await compileWs(ws, opts.signal);
        if (compileRes.ok) {
          compiled = true;
          break;
        }
        lastCompileError = compileRes.error ?? 'Nieznany błąd kompilacji Remotion.';
        if (c < MAX_COMPILE_REPAIRS) {
          scene = await fixCompile(scene.code, lastCompileError, req, opts.signal);
          const safety = validateSceneCodeSafety(scene.code);
          if (!safety.ok) {
            lastCompileError = safety.error;
          }
        }
      }

      if (!compiled) {
        return { ok: false, error: `Kompilacja sceny nie powiodła się: ${lastCompileError.slice(0, 600)}` };
      }

      emit('rendering_frames', 'Renderuję 6 klatek podglądu PNG…', iter, { modelId: scene.modelId || activeModel });
      lastFrames = await renderFrames(ws, opts.signal);

      emit('vision_audit', `Sprawdzam obraz (Vision ${iter}/${maxVision})…`, iter, { modelId: scene.modelId || activeModel });
      const audit = await auditFrames(lastFrames, req, opts.signal);
      if (audit.approved || iter >= maxVision) {
        break;
      }

      const reason = audit.issues.slice(0, 2).join('; ') || `ocena ${audit.score}/10`;
      emit('fixing_scene', `Poprawiam scenę po Vision (${reason})…`, iter, { modelId: scene.modelId || activeModel });
      scene = await fixVision(scene.code, audit, req, opts.signal);
    }

    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    emit('rendering_mp4', req.enableSfx ? 'Finalny render MP4 (H.264) z SFX…' : 'Finalny render MP4 (H.264)…', visionIterations, {
      modelId: scene.modelId || activeModel,
    });

    const rawMp4Path = path.join(ws.outputDir, 'raw_motion.mp4');
    const mp4Res = await renderMp4(ws, rawMp4Path, opts.signal);
    if (!mp4Res.ok) {
      return { ok: false, error: `Finalny render MP4 nie powiódł się: ${mp4Res.error ?? 'unknown error'}` };
    }

    let finalMp4Path = rawMp4Path;
    let sfxCount = 0;
    if (req.enableSfx) {
      const cues = scene.sfx.length > 0 ? scene.sfx : buildDefaultSfxCues(req.durationSec);
      const wavPath = path.join(ws.outputDir, 'sfx_track.wav');
      const wavInfo = await synthWav(cues, req.durationSec, wavPath);
      sfxCount = wavInfo.cueCount;

      const muxedPath = path.join(ws.outputDir, 'final_motion.mp4');
      const muxRes = await muxSfx(rawMp4Path, wavPath, muxedPath, req.durationSec, opts.signal);
      if (!muxRes.ok) {
        return { ok: false, error: `Miksowanie SFX przez FFmpeg nie powiodło się: ${muxRes.error ?? 'unknown error'}` };
      }
      finalMp4Path = muxedPath;
    }

    const probeResult = await probe(finalMp4Path, opts.signal);
    if (!probeResult.exists || probeResult.sizeBytes <= 0 || !probeResult.hasVideo) {
      return { ok: false, error: `Weryfikacja mediaProbe nie powiodła się: ${probeResult.error ?? 'brak strumienia wideo'}` };
    }
    if (req.enableSfx && !probeResult.hasAudio) {
      return { ok: false, error: 'Weryfikacja mediaProbe wykryła brak ścieżki audio SFX w finalnym MP4.' };
    }
    if (probeResult.width !== dims.width || probeResult.height !== dims.height) {
      return {
        ok: false,
        error: `Nieoczekiwana rozdzielczość: ${probeResult.width}x${probeResult.height} (oczekiwano ${dims.width}x${dims.height}).`,
      };
    }

    const middleFrame = lastFrames[Math.floor(lastFrames.length / 2)]?.path;
    const saved = await saveVault({
      jobId,
      title: scene.title,
      prompt: req.prompt,
      mp4Path: finalMp4Path,
      thumbnailPath: middleFrame,
      modelId: scene.modelId || activeModel,
    });

    emit('done', 'Gotowe w Media Vault', visionIterations, { modelId: scene.modelId || activeModel });
    return {
      ok: true,
      jobId,
      title: scene.title,
      filePath: saved.filePath,
      mediaAssetId: saved.id,
      previewUrl: saved.previewUrl,
      downloadUrl: saved.downloadUrl,
      modelId: scene.modelId || activeModel,
      effort,
      visionIterations,
      compileAttempts,
      sfxCount,
      probe: probeResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit('failed', message, visionIterations);
    return { ok: false, error: message };
  } finally {
    if (ws) cleanupWs(ws);
  }
}
