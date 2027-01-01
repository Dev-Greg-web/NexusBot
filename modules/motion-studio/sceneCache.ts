import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { resolveVideoProjectsDir, type ProjectStoreOptions } from './projectStore.ts';
import type { CinematicSceneIR, CinematicSceneIRItem, MotionTransition } from './sceneIrSchema.ts';

export const DEFAULT_COMPILER_VERSION = 'remotion-bridge-v1';
const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const SAFE_HASH_RE = /^[a-f0-9]{64}$/;

export interface SceneRenderProfile {
  width: number;
  height: number;
  fps: number;
  codec: string;
}

export interface SceneFrameRangeItem {
  sceneId: string;
  index: number;
  startFrame: number;
  endFrame: number;
}

export interface SceneCacheEntry {
  cacheKey: string;
  sceneId: string;
  fileName: string;
  startFrame: number;
  endFrame: number;
  sizeBytes: number;
  createdAt: string;
}

export interface SceneCacheIndex {
  version: 1;
  projectId: string;
  entries: Record<string, SceneCacheEntry>;
}

export interface SceneCacheKeyInput {
  scene: CinematicSceneIRItem;
  sceneIndex: number;
  project: CinematicSceneIR;
  renderProfile: SceneRenderProfile;
  rendererId?: string;
  compilerVersion?: string;
  fontHashes?: Record<string, string>;
  transitionIn?: MotionTransition | null;
  transitionOut?: MotionTransition | null;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function getSceneStableId(scene: CinematicSceneIRItem, index: number): string {
  return scene.id && scene.id.trim() ? scene.id.trim() : `scene_${index}`;
}

function collectUsedAssetHashes(scene: CinematicSceneIRItem, project: CinematicSceneIR): Record<string, string> {
  const assets = project.assets ?? [];
  if (assets.length === 0) return {};
  const referencedIds = new Set<string>();
  for (const layer of scene.layers ?? []) {
    if (layer.assetId) referencedIds.add(layer.assetId);
  }
  const out: Record<string, string> = {};
  for (const asset of assets) {
    if (referencedIds.size === 0 || referencedIds.has(asset.id)) {
      out[asset.id] = asset.sha256;
    }
  }
  return out;
}

export function computeSceneCacheKey(input: SceneCacheKeyInput): string {
  const sceneId = getSceneStableId(input.scene, input.sceneIndex);
  const payload = {
    rendererId: input.rendererId ?? 'remotion',
    compilerVersion: input.compilerVersion ?? DEFAULT_COMPILER_VERSION,
    sceneId,
    scene: input.scene,
    style: input.project.style,
    renderProfile: input.renderProfile,
    assets: collectUsedAssetHashes(input.scene, input.project),
    fonts: input.fontHashes ?? {},
    transitionIn: input.transitionIn ?? null,
    transitionOut: input.transitionOut ?? null,
  };
  return sha256(stableStringify(payload));
}

export function computeTransitionCacheKey(params: {
  tailKeyA: string;
  headKeyB: string;
  transitionType: MotionTransition;
  renderProfile: SceneRenderProfile;
  compilerVersion?: string;
}): string {
  return sha256(
    stableStringify({
      kind: 'transition',
      tailKeyA: params.tailKeyA,
      headKeyB: params.headKeyB,
      transitionType: params.transitionType,
      renderProfile: params.renderProfile,
      compilerVersion: params.compilerVersion ?? DEFAULT_COMPILER_VERSION,
    }),
  );
}

export function computeSceneFrameRanges(ir: CinematicSceneIR, totalFrames: number): SceneFrameRangeItem[] {
  const safeTotal = Math.max(1, Math.round(totalFrames));
  const scenes = ir.scenes;
  if (scenes.length === 0) return [];

  const allHaveExplicit = scenes.every((s) => typeof s.durationFrames === 'number' && s.durationFrames > 0);
  const ranges: SceneFrameRangeItem[] = [];
  let cursor = 0;

  if (allHaveExplicit) {
    for (let i = 0; i < scenes.length; i++) {
      const dur = Math.max(1, scenes[i].durationFrames ?? 1);
      const startFrame = cursor;
      const endFrame = i === scenes.length - 1 ? Math.max(startFrame, safeTotal - 1) : startFrame + dur - 1;
      ranges.push({ sceneId: getSceneStableId(scenes[i], i), index: i, startFrame, endFrame });
      cursor = endFrame + 1;
    }
    return ranges;
  }

  const weights = scenes.map((s) => (typeof s.durationWeight === 'number' && s.durationWeight > 0 ? s.durationWeight : 1));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  for (let i = 0; i < scenes.length; i++) {
    const startFrame = cursor;
    const isLast = i === scenes.length - 1;
    const alloc = isLast ? safeTotal - cursor : Math.max(1, Math.round((weights[i] / totalWeight) * safeTotal));
    const endFrame = Math.min(safeTotal - 1, Math.max(startFrame, startFrame + alloc - 1));
    ranges.push({ sceneId: getSceneStableId(scenes[i], i), index: i, startFrame, endFrame });
    cursor = endFrame + 1;
  }
  return ranges;
}

function resolveCachePaths(
  projectId: string,
  opts?: ProjectStoreOptions,
): { rootDir: string; cacheDir: string; indexPath: string } {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid video projectId for cache: "${projectId}"`);
  }
  const rootDir = resolveVideoProjectsDir(opts);
  const cacheDir = validateApprovedPath(path.join(rootDir, projectId, 'cache'), [rootDir]);
  const indexPath = validateApprovedPath(path.join(cacheDir, 'cacheIndex.json'), [rootDir]);
  return { rootDir, cacheDir, indexPath };
}

export function loadCacheIndex(projectId: string, opts?: ProjectStoreOptions): SceneCacheIndex {
  const { indexPath } = resolveCachePaths(projectId, opts);
  if (!fs.existsSync(indexPath)) {
    return { version: 1, projectId, entries: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as SceneCacheIndex;
    if (parsed && parsed.entries && typeof parsed.entries === 'object') {
      return { version: 1, projectId, entries: parsed.entries };
    }
  } catch {
    // Recover cleanly from corrupt index
  }
  return { version: 1, projectId, entries: {} };
}

export function saveCacheIndex(projectId: string, index: SceneCacheIndex, opts?: ProjectStoreOptions): void {
  const { cacheDir, indexPath } = resolveCachePaths(projectId, opts);
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmp = `${indexPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
  fs.renameSync(tmp, indexPath);
}

export function getCachedSceneSegment(
  projectId: string,
  cacheKey: string,
  opts?: ProjectStoreOptions,
): string | null {
  if (!SAFE_HASH_RE.test(cacheKey)) return null;
  const { rootDir, cacheDir } = resolveCachePaths(projectId, opts);
  const index = loadCacheIndex(projectId, opts);
  const entry = index.entries[cacheKey];
  if (!entry) return null;
  const segmentPath = validateApprovedPath(path.join(cacheDir, entry.fileName), [rootDir]);
  if (!fs.existsSync(segmentPath)) return null;
  const st = fs.statSync(segmentPath);
  if (!st.isFile() || st.size <= 0) return null;
  return segmentPath;
}

export function putCachedSceneSegment(
  projectId: string,
  sceneId: string,
  cacheKey: string,
  sourceMp4Path: string,
  range: { startFrame: number; endFrame: number },
  opts?: ProjectStoreOptions,
): string {
  if (!SAFE_HASH_RE.test(cacheKey)) {
    throw new Error(`Invalid scene cacheKey: "${cacheKey}"`);
  }
  const { rootDir, cacheDir } = resolveCachePaths(projectId, opts);
  fs.mkdirSync(cacheDir, { recursive: true });
  const fileName = `${cacheKey}.mp4`;
  const targetPath = validateApprovedPath(path.join(cacheDir, fileName), [rootDir]);
  const tmpPath = `${targetPath}.tmp`;
  fs.copyFileSync(sourceMp4Path, tmpPath);
  fs.renameSync(tmpPath, targetPath);

  const st = fs.statSync(targetPath);
  const index = loadCacheIndex(projectId, opts);
  index.entries[cacheKey] = {
    cacheKey,
    sceneId,
    fileName,
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    sizeBytes: st.size,
    createdAt: new Date().toISOString(),
  };
  saveCacheIndex(projectId, index, opts);
  return targetPath;
}
