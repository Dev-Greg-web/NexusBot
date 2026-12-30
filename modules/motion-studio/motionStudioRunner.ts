import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { probeMediaFile } from '../media/video/mediaProbe.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import { directCinematicSceneIr } from './motionDirector.ts';
import {
  cleanupJobWorkspace,
  compileAndBundleScene,
  prepareCinematicWorkspace,
  renderFinalMp4,
  renderPreviewFrames,
} from './motionRemotionBridge.ts';
import { buildDefaultSfxCues, muxVideoWithSfx, renderSfxTrackWav } from './motionSfxSynth.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  DEFAULT_MOTION_PROFILE,
  resolveMotionDimensions,
  type MotionGenerateRequest,
  type MotionGenerateResult,
  type MotionJobProgressEvent,
  type MotionQualityProfile,
  type MotionRunnerDeps,
  type MotionSavedAsset,
  type MotionWorkspaceHandle,
} from './motionTypes.ts';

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
  effort?: string;
  stylePreset?: string;
  profile?: MotionQualityProfile;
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

  const metaParts = [input.modelId];
  if (input.stylePreset) metaParts.push(input.stylePreset);
  if (input.profile) metaParts.push(input.profile === 'preview_540p' ? '540p' : '1080p');
  if (input.effort) metaParts.push(input.effort);

  const asset = new MediaVaultRepository(getDatabase()).create({
    kind: 'video', filename, mimeType: 'video/mp4', sizeBytes: mp4Buf.byteLength,
    relativePath, thumbnailPath: thumbRel, storageProvider: storage.provider,
    prompt: input.prompt, provider: `motion-studio:${metaParts.join(' · ')}`,
  });
  const resolvedPath = storage.resolveSafePath ? storage.resolveSafePath(relativePath) : input.mp4Path;
  return { id: asset.id, filePath: resolvedPath, previewUrl: `/api/media/${asset.id}/preview`, downloadUrl: `/api/media/${asset.id}/download` };
}

export async function runMotionStudioJob(
  req: MotionGenerateRequest,
  opts: {
    jobId?: string;
    signal?: AbortSignal;
    onStage?: (ev: MotionJobProgressEvent) => void;
    deps?: MotionRunnerDeps;
    keepFramesDir?: string;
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
  const profile = req.profile ?? DEFAULT_MOTION_PROFILE;
  const effort = req.effort ?? DEFAULT_MOTION_EFFORT;
  const targetModel = req.modelId ?? DEFAULT_MOTION_MODEL;
  const dims = resolveMotionDimensions(req.aspectRatio, profile);
  const maxVision = 1;

  const emit = (stage: MotionJobProgressEvent['stage'], detail: string, extra?: Partial<MotionJobProgressEvent>) => {
    opts.onStage?.({ stage, detail, visionIteration: 0, maxVisionIterations: maxVision, modelId: targetModel, ...extra });
  };

  const directIr = deps.directSceneIr ?? directCinematicSceneIr;
  const prepWs = deps.prepareCinematicWorkspace ?? prepareCinematicWorkspace;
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

  try {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    emit('planning_storyboard', `AI Director: tworzę Cinematic Scene IR (${profile === 'preview_540p' ? '540p' : '1080p'}) z ${targetModel}…`);
    const directed = await directIr({ ...req, profile }, opts.signal);
    const { ir } = directed;
    const activeModel = directed.modelId || targetModel;
    const stylePreset = ir.style.preset;

    emit('writing_scene', `Scene IR gotowy: ${ir.scenes.length} scen · styl ${stylePreset} · model ${activeModel}`, { modelId: activeModel });
    ws = prepWs(jobId, ir, { ...req, profile });

    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    compileAttempts = 1;
    emit('compiling', 'Pakuję komponenty Remotion (MapLibre 3D + Motion Blur)…', { compileAttempt: compileAttempts, modelId: activeModel });
    const compileRes = await compileWs(ws, opts.signal);
    if (!compileRes.ok) {
      return { ok: false, error: `Kompilacja Cinematic Scene IR nie powiodła się: ${(compileRes.error ?? '').slice(0, 600)}` };
    }

    emit('rendering_frames', 'Renderuję 6 klatek podglądu PNG do weryfikacji i miniatury…', { modelId: activeModel });
    const frames = await renderFrames(ws, opts.signal);
    if (opts.keepFramesDir && frames.length > 0) {
      fs.mkdirSync(opts.keepFramesDir, { recursive: true });
      for (const f of frames) {
        fs.copyFileSync(f.path, path.join(opts.keepFramesDir, path.basename(f.path)));
      }
    }

    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    emit('rendering_mp4', req.enableSfx ? `Finalny render MP4 (${dims.width}×${dims.height}) z SFX…` : `Finalny render MP4 (${dims.width}×${dims.height})…`, { modelId: activeModel });
    const rawMp4Path = path.join(ws.outputDir, 'raw_motion.mp4');
    const mp4Res = await renderMp4(ws, rawMp4Path, opts.signal);
    if (!mp4Res.ok) {
      return { ok: false, error: `Finalny render MP4 nie powiódł się: ${mp4Res.error ?? 'unknown error'}` };
    }

    let finalMp4Path = rawMp4Path;
    let sfxCount = 0;
    if (req.enableSfx) {
      const cues = ir.sfx.length > 0 ? ir.sfx : buildDefaultSfxCues(req.durationSec);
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
      return { ok: false, error: `Nieoczekiwana rozdzielczość: ${probeResult.width}x${probeResult.height} (oczekiwano ${dims.width}x${dims.height}).` };
    }

    const middleFrame = frames[Math.floor(frames.length / 2)]?.path;
    const saved = await saveVault({
      jobId, title: ir.project.title, prompt: req.prompt, mp4Path: finalMp4Path,
      thumbnailPath: middleFrame, modelId: activeModel, effort, stylePreset, profile,
    });
    emit('done', `Wygenerowano: ${activeModel} · styl ${stylePreset} · ${dims.width}×${dims.height}`, { modelId: activeModel });
    return {
      ok: true, jobId, title: ir.project.title, filePath: saved.filePath, mediaAssetId: saved.id,
      previewUrl: saved.previewUrl, downloadUrl: saved.downloadUrl, modelId: activeModel,
      effort, stylePreset, profile, visionIterations: directed.repairAttempts,
      compileAttempts, sfxCount, probe: probeResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit('failed', message);
    return { ok: false, error: message };
  } finally {
    if (ws) cleanupWs(ws);
  }
}
