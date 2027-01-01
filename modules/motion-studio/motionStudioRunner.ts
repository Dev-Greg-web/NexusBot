import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { EMERGENCY_STOP_MESSAGE_PL, EmergencyStopError, killSwitch } from '../../shared/security/killSwitch.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import { directCinematicSceneIr } from './motionDirector.ts';
import { mixVideoWithMusicAndSfx } from './motionMusicMix.ts';
import { buildDefaultSfxCues, muxVideoWithSfx, renderSfxTrackWav } from './motionSfxSynth.ts';
import { recordProjectRevision } from './projectRevisions.ts';
import { saveVideoProject, saveVideoProjectMeta } from './projectStore.ts';
import { createRemotionRendererAdapter, type RendererPreparedBundle } from './rendererAdapter.ts';
import { CinematicSceneIRSchema } from './sceneIrSchema.ts';
import { getProfileRenderMode } from './sceneIrV2Types.ts';
import { renderSegmentedWithCache } from './segmentedRender.ts';
import { runVideoQualityGate, type QualityReport } from './videoQualityGate.ts';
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
} from './motionTypes.ts';

function toSlug(title: string): string {
  const cleaned = title
    .replace(/→/g, '_')
    .replace(/\.mp4$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return sanitizeFilename(cleaned).slice(0, 64) || 'motion_reel';
}

function formatProfileLabel(profile: MotionQualityProfile): string {
  if (profile === 'preview_540p') return '540p';
  if (profile === 'high_1440p') return '1440p';
  if (profile === 'ultra_4k') return '4K';
  return '1080p';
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
  if (input.profile) metaParts.push(formatProfileLabel(input.profile));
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
  const profileLabel = formatProfileLabel(profile);
  const effort = req.effort ?? DEFAULT_MOTION_EFFORT;
  const targetModel = req.modelId ?? DEFAULT_MOTION_MODEL;
  const dims = resolveMotionDimensions(req.aspectRatio, profile);
  const storeOpts = deps.projectsBaseDir ? { baseDir: deps.projectsBaseDir } : undefined;
  const maxVision = 1;

  const emit = (stage: MotionJobProgressEvent['stage'], detail: string, extra?: Partial<MotionJobProgressEvent>) => {
    opts.onStage?.({ stage, detail, visionIteration: 0, maxVisionIterations: maxVision, modelId: targetModel, ...extra });
  };

  const directIr = deps.directSceneIr ?? directCinematicSceneIr;
  const renderer = deps.rendererAdapter ?? createRemotionRendererAdapter({
    prepareCinematicWorkspace: deps.prepareCinematicWorkspace,
    compileAndBundle: deps.compileAndBundle,
    renderPreviewFrames: deps.renderPreviewFrames,
    renderFinalMp4: deps.renderFinalMp4,
    cleanup: deps.cleanup,
  });
  const synthWav = deps.renderSfxWav ?? renderSfxTrackWav;
  const muxSfx = deps.muxVideoWithSfx ?? muxVideoWithSfx;
  const saveVault = deps.saveToVault ?? defaultSaveToVault;
  const persistProject = deps.saveProject ?? ((id, projectIr) => saveVideoProject(id, projectIr, storeOpts));

  let bundle: RendererPreparedBundle | null = null;
  let compileAttempts = 0;

  try {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    emit('planning_storyboard', `AI Director: tworzę Cinematic Scene IR (${profileLabel}) z ${targetModel}…`);
    const directed = await directIr({ ...req, profile }, opts.signal);
    const { ir } = directed;
    const activeModel = directed.modelId || targetModel;
    const stylePreset = ir.style.preset;
    const projectId = req.projectId ?? ir.projectId ?? randomUUID();
    const projectIr = CinematicSceneIRSchema.parse({ ...ir, projectId, schemaVersion: ir.schemaVersion ?? (2 as const) });
    const savedProject = persistProject(projectId, projectIr);
    if (!deps.skipRevisions) {
      recordProjectRevision(projectId, projectIr, `Render job ${jobId}`, storeOpts);
    }

    emit('writing_scene', `Scene IR gotowy: ${ir.scenes.length} scen · styl ${stylePreset} · model ${activeModel}`, { modelId: activeModel });
    bundle = await renderer.prepare(jobId, projectIr, { ...req, profile });

    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    compileAttempts = 1;
    emit('compiling', 'Pakuję komponenty Remotion (MapLibre 3D + Motion Blur)…', { compileAttempt: compileAttempts, modelId: activeModel });
    const compileRes = await renderer.compile(bundle, opts.signal);
    if (!compileRes.ok) {
      return { ok: false, error: `Kompilacja Cinematic Scene IR nie powiodła się: ${(compileRes.error ?? '').slice(0, 600)}` };
    }

    emit('rendering_frames', 'Renderuję 6 klatek podglądu PNG do weryfikacji i miniatury…', { modelId: activeModel });
    const frames = renderer.renderPreviewFrames ? await renderer.renderPreviewFrames(bundle, opts.signal) : [];
    if (opts.keepFramesDir && frames.length > 0) {
      fs.mkdirSync(opts.keepFramesDir, { recursive: true });
      for (const f of frames) {
        fs.copyFileSync(f.path, path.join(opts.keepFramesDir, path.basename(f.path)));
      }
    }

    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) return { ok: false, error: 'Zadanie zostało anulowane.' };

    const useSegmented = Boolean(req.segmented || getProfileRenderMode(profile).segmented);
    emit('rendering_mp4', req.enableSfx ? `Finalny render MP4 (${dims.width}×${dims.height}) z SFX…` : `Finalny render MP4 (${dims.width}×${dims.height})…`, { modelId: activeModel });

    let sfxCount = 0;
    let wavPath: string | null = null;
    if (req.enableSfx) {
      const cues = ir.sfx.length > 0 ? ir.sfx : buildDefaultSfxCues(req.durationSec);
      wavPath = path.join(bundle.workspace.outputDir, 'sfx_track.wav');
      const wavInfo = await synthWav(cues, req.durationSec, wavPath);
      sfxCount = wavInfo.cueCount;
    }

    const trackMusicPath = req.musicPath
      ?? projectIr.audioTracks?.find((t) => t.kind === 'music' && t.relativePath)?.relativePath
      ?? undefined;
    const expectAudio = Boolean(req.enableSfx || trackMusicPath);

    let finalMp4Path: string;
    let cacheHits: number | undefined;
    let cacheMisses: number | undefined;
    let renderedSceneIds: string[] | undefined;

    if (useSegmented) {
      const segTargetPath = path.join(bundle.workspace.outputDir, trackMusicPath ? 'seg_video.mp4' : 'final_motion.mp4');
      const segRes = await renderSegmentedWithCache({
        projectId, ir: projectIr, bundle, adapter: renderer, audioPath: trackMusicPath ? null : wavPath, outputMp4Path: segTargetPath,
        compilerVersion: deps.compilerVersion, storeOpts, signal: opts.signal,
        onProgress: (detail) => emit('rendering_mp4', detail, { modelId: activeModel }),
      });
      if (!segRes.ok) return { ok: false, error: segRes.error ?? 'Segmented render failed' };
      finalMp4Path = segTargetPath;
      if (trackMusicPath) {
        const muxedPath = path.join(bundle.workspace.outputDir, 'final_motion.mp4');
        const mixRes = await mixVideoWithMusicAndSfx(
          { videoPath: segTargetPath, musicPath: trackMusicPath, sfxWavPath: wavPath, outputPath: muxedPath, durationSec: req.durationSec },
          { signal: opts.signal },
        );
        if (!mixRes.ok) return { ok: false, error: `Miksowanie muzyki/SFX nie powiodło się: ${mixRes.error ?? 'unknown error'}` };
        finalMp4Path = muxedPath;
      }
      cacheHits = segRes.cacheHits;
      cacheMisses = segRes.cacheMisses;
      renderedSceneIds = segRes.renderedSceneIds;
    } else {
      const rawMp4Path = path.join(bundle.workspace.outputDir, 'raw_motion.mp4');
      const mp4Res = await renderer.renderFull(bundle, rawMp4Path, opts.signal);
      if (!mp4Res.ok) return { ok: false, error: `Finalny render MP4 nie powiódł się: ${mp4Res.error ?? 'unknown error'}` };
      finalMp4Path = rawMp4Path;
      if (trackMusicPath) {
        const muxedPath = path.join(bundle.workspace.outputDir, 'final_motion.mp4');
        const mixRes = await mixVideoWithMusicAndSfx(
          { videoPath: rawMp4Path, musicPath: trackMusicPath, sfxWavPath: wavPath, outputPath: muxedPath, durationSec: req.durationSec },
          { signal: opts.signal },
        );
        if (!mixRes.ok) return { ok: false, error: `Miksowanie muzyki/SFX nie powiodło się: ${mixRes.error ?? 'unknown error'}` };
        finalMp4Path = muxedPath;
      } else if (req.enableSfx && wavPath) {
        const muxedPath = path.join(bundle.workspace.outputDir, 'final_motion.mp4');
        const muxRes = await muxSfx(rawMp4Path, wavPath, muxedPath, req.durationSec, opts.signal);
        if (!muxRes.ok) return { ok: false, error: `Miksowanie SFX przez FFmpeg nie powiodło się: ${muxRes.error ?? 'unknown error'}` };
        finalMp4Path = muxedPath;
      }
    }

    const qualityReport: QualityReport = deps.qualityGate
      ? await deps.qualityGate({
          filePath: finalMp4Path, expectedWidth: dims.width, expectedHeight: dims.height,
          expectedFps: req.fps, expectedDurationSec: req.durationSec, expectAudio, signal: opts.signal,
        })
      : deps.probeFile
        ? await (async () => {
            const mp = await deps.probeFile!(finalMp4Path, opts.signal);
            return runVideoQualityGate({
              filePath: finalMp4Path, expectedWidth: dims.width, expectedHeight: dims.height,
              expectedFps: req.fps, expectedDurationSec: req.durationSec, expectAudio, signal: opts.signal,
              deps: {
                verifyVideo: async () => ({
                  verified: mp.exists && mp.hasVideo && (!expectAudio || mp.hasAudio),
                  probe: mp, checks: [], isAllBlack: false, blackSegments: [], previewPaths: [], previewImages: [], issues: [],
                }),
                ffmpegPath: null,
              },
            });
          })()
        : await runVideoQualityGate({
            filePath: finalMp4Path, expectedWidth: dims.width, expectedHeight: dims.height,
            expectedFps: req.fps, expectedDurationSec: req.durationSec, expectAudio, signal: opts.signal,
          });

    if (!qualityReport.passed) {
      return { ok: false, error: `L2 Quality Gate nie przeszedł: ${qualityReport.issues.join(' | ')}` };
    }

    const middleFrame = frames[Math.floor(frames.length / 2)]?.path;
    const saved = await saveVault({
      jobId, title: ir.project.title, prompt: req.prompt, mp4Path: finalMp4Path,
      thumbnailPath: middleFrame, modelId: activeModel, effort, stylePreset, profile,
    });
    try {
      saveVideoProjectMeta(projectId, { lastRenderAssetId: saved.id, previewUrl: saved.previewUrl, downloadUrl: saved.downloadUrl }, storeOpts);
    } catch { /* non-fatal metadata write */ }
    const warning = qualityReport.warnings.length > 0 ? qualityReport.warnings.join(' | ') : undefined;
    emit('done', `Wygenerowano: ${activeModel} · styl ${stylePreset} · ${dims.width}×${dims.height}`, { modelId: activeModel });
    return {
      ok: true, jobId, projectId, projectFilePath: savedProject.filePath,
      title: ir.project.title, filePath: saved.filePath, mediaAssetId: saved.id,
      previewUrl: saved.previewUrl, downloadUrl: saved.downloadUrl, modelId: activeModel,
      effort, stylePreset, profile, visionIterations: directed.repairAttempts,
      compileAttempts, sfxCount, probe: qualityReport.probe, qualityReport,
      cacheHits, cacheMisses, renderedSceneIds, warning,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const message = err instanceof EmergencyStopError || /EMERGENCY_STOP_ACTIVE|Emergency Stop/i.test(rawMsg)
      ? EMERGENCY_STOP_MESSAGE_PL
      : rawMsg;
    emit('failed', message);
    return { ok: false, error: message };
  } finally {
    if (bundle && renderer.cleanup) renderer.cleanup(bundle);
  }
}
