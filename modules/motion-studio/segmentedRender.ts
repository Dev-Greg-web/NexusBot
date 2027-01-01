import path from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { ProjectStoreOptions } from './projectStore.ts';
import type { RendererAdapter, RendererPreparedBundle } from './rendererAdapter.ts';
import {
  DEFAULT_COMPILER_VERSION,
  computeSceneCacheKey,
  computeSceneFrameRanges,
  getCachedSceneSegment,
  putCachedSceneSegment,
} from './sceneCache.ts';
import type { CinematicSceneIR } from './sceneIrSchema.ts';

export interface SegmentedRenderOptions {
  projectId: string;
  ir: CinematicSceneIR;
  bundle: RendererPreparedBundle;
  adapter: RendererAdapter;
  audioPath: string | null;
  outputMp4Path: string;
  codec?: string;
  compilerVersion?: string;
  storeOpts?: ProjectStoreOptions;
  signal?: AbortSignal;
  onProgress?: (detail: string) => void;
}

export interface SegmentedRenderResult {
  ok: boolean;
  error?: string;
  segmentPaths: string[];
  cacheHits: number;
  cacheMisses: number;
  renderedSceneIds: string[];
}

export async function renderSegmentedWithCache(opts: SegmentedRenderOptions): Promise<SegmentedRenderResult> {
  const { ir, bundle, adapter, projectId, storeOpts, signal } = opts;
  const totalFrames = bundle.workspace.totalFrames;
  const ranges = computeSceneFrameRanges(ir, totalFrames);
  const renderProfile = {
    width: bundle.workspace.width,
    height: bundle.workspace.height,
    fps: bundle.workspace.fps,
    codec: opts.codec ?? 'h264',
  };
  const compilerVersion = opts.compilerVersion ?? DEFAULT_COMPILER_VERSION;
  const segmentPaths: string[] = [];
  const renderedSceneIds: string[] = [];
  let cacheHits = 0;
  let cacheMisses = 0;

  for (let i = 0; i < ranges.length; i++) {
    killSwitch.assertAuthorized();
    if (signal?.aborted) {
      return { ok: false, error: 'Renderowanie segmentowe zostało anulowane.', segmentPaths, cacheHits, cacheMisses, renderedSceneIds };
    }

    const r = ranges[i];
    const scene = ir.scenes[r.index];
    const cacheKey = computeSceneCacheKey({
      scene,
      sceneIndex: r.index,
      project: ir,
      renderProfile,
      rendererId: adapter.id,
      compilerVersion,
    });

    const cached = getCachedSceneSegment(projectId, cacheKey, storeOpts);
    if (cached) {
      cacheHits += 1;
      opts.onProgress?.(`Cache HIT dla sceny ${r.sceneId} (${i + 1}/${ranges.length})`);
      segmentPaths.push(cached);
      continue;
    }

    cacheMisses += 1;
    opts.onProgress?.(`Renderuję segment ${r.sceneId} (klatki ${r.startFrame}-${r.endFrame}, ${i + 1}/${ranges.length})…`);
    const segOutPath = path.join(bundle.workspace.outputDir, `seg_${i}_${r.sceneId}.mp4`);
    const segRes = await adapter.renderSceneSegment(
      bundle,
      r.sceneId,
      { startFrame: r.startFrame, endFrame: r.endFrame },
      segOutPath,
      signal,
    );
    if (!segRes.ok) {
      return {
        ok: false,
        error: `Błąd renderowania segmentu "${r.sceneId}": ${segRes.error ?? 'unknown error'}`,
        segmentPaths,
        cacheHits,
        cacheMisses,
        renderedSceneIds,
      };
    }

    const storedPath = putCachedSceneSegment(
      projectId,
      r.sceneId,
      cacheKey,
      segRes.outPath ?? segOutPath,
      { startFrame: r.startFrame, endFrame: r.endFrame },
      storeOpts,
    );
    segmentPaths.push(storedPath);
    renderedSceneIds.push(r.sceneId);
  }

  killSwitch.assertAuthorized();
  if (signal?.aborted) {
    return { ok: false, error: 'Łączenie segmentów zostało anulowane.', segmentPaths, cacheHits, cacheMisses, renderedSceneIds };
  }

  opts.onProgress?.(`Łączę ${segmentPaths.length} segmentów przez FFmpeg…`);
  const concatRes = await adapter.concatSegments(segmentPaths, opts.audioPath, opts.outputMp4Path, signal);
  if (!concatRes.ok) {
    return {
      ok: false,
      error: `Błąd łączenia segmentów FFmpeg: ${concatRes.error ?? 'unknown error'}`,
      segmentPaths,
      cacheHits,
      cacheMisses,
      renderedSceneIds,
    };
  }

  return { ok: true, segmentPaths, cacheHits, cacheMisses, renderedSceneIds };
}
