import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { probeMediaFile } from '../media/video/mediaProbe.ts';
import { discoverVideoEnvironment } from '../media/video/resolveDiscovery.ts';
import { callMotionModel } from './motionModelClient.ts';
import { loadVideoProject, resolveVideoProjectsDir, saveVideoProject, type ProjectStoreOptions } from './projectStore.ts';
import {
  ProjectStyleProfileSchema,
  extractStyleProfileJson,
  type ProjectStyleProfile,
} from './styleProfileSchema.ts';
import { DEFAULT_MOTION_MODEL } from './motionTypes.ts';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac']);

export function parseSceneCutTimestamps(stderr: string): number[] {
  const cuts: number[] = [];
  for (const m of stderr.matchAll(/pts_time:\s*([\d.]+)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val >= 0) cuts.push(val);
  }
  for (const m of stderr.matchAll(/lavfi\.scd\.time:\s*([\d.]+)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val >= 0) cuts.push(val);
  }
  return Array.from(new Set(cuts.map((c) => Number(c.toFixed(3))))).sort((a, b) => a - b);
}

export function computeCutRhythmSec(cutTimestamps: number[], durationSec: number | null): number {
  const dur = durationSec && durationSec > 0 ? durationSec : 12;
  if (cutTimestamps.length === 0) return Number(Math.min(15, Math.max(0.5, dur / 4)).toFixed(2));
  const points = [0, ...cutTimestamps.filter((t) => t > 0.1 && t < dur - 0.1), dur];
  const diffs: number[] = [];
  for (let i = 1; i < points.length; i++) {
    diffs.push(points[i] - points[i - 1]);
  }
  const avg = diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length);
  return Number(Math.min(15, Math.max(0.4, avg)).toFixed(2));
}

export function parseEbur128IntegratedLufs(stderr: string): number | undefined {
  const match = stderr.match(/I:\s*(-?[\d.]+)\s*LUFS/i);
  if (!match) return undefined;
  const val = Number(match[1]);
  return Number.isFinite(val) && val >= -70 && val <= 0 ? Number(val.toFixed(1)) : undefined;
}

function classifyRefKind(filePath: string): 'video' | 'image' | 'audio' {
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  throw new Error(`Unsupported reference file extension: "${ext}"`);
}

function hashFileSha256(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export function resolveProjectRefsDir(projectId: string, opts?: ProjectStoreOptions): { rootDir: string; projectDir: string; refsDir: string; profilePath: string } {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid video projectId: "${projectId}"`);
  }
  const rootDir = resolveVideoProjectsDir(opts);
  const projectDir = validateApprovedPath(path.join(rootDir, projectId), [rootDir]);
  const refsDir = validateApprovedPath(path.join(projectDir, 'refs'), [rootDir]);
  const profilePath = validateApprovedPath(path.join(projectDir, 'styleProfile.json'), [rootDir]);
  return { rootDir, projectDir, refsDir, profilePath };
}

export function loadProjectStyleProfile(projectId: string, opts?: ProjectStoreOptions): ProjectStyleProfile | null {
  const { profilePath } = resolveProjectRefsDir(projectId, opts);
  if (!fs.existsSync(profilePath)) return null;
  const raw = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as unknown;
  const parsed = ProjectStyleProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface AnalyzeReferenceOptions {
  projectId: string;
  referencePaths: string[];
  storeOpts?: ProjectStoreOptions;
  signal?: AbortSignal;
  deps?: {
    runFfmpeg?: (args: string[], signal?: AbortSignal) => Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }>;
    probeFile?: typeof probeMediaFile;
    callModel?: typeof callMotionModel;
    ffmpegPath?: string | null;
  };
}

export async function analyzeProjectReferences(opts: AnalyzeReferenceOptions): Promise<ProjectStyleProfile> {
  killSwitch.assertAuthorized();
  if (!Array.isArray(opts.referencePaths) || opts.referencePaths.length < 1 || opts.referencePaths.length > 5) {
    throw new Error('Provide between 1 and 5 reference files.');
  }

  const { projectDir, refsDir, profilePath } = resolveProjectRefsDir(opts.projectId, opts.storeOpts);
  fs.mkdirSync(refsDir, { recursive: true });

  const ffmpegBin = opts.deps?.ffmpegPath !== undefined ? opts.deps.ffmpegPath : discoverVideoEnvironment().ffmpegPath;
  const execFfmpeg =
    opts.deps?.runFfmpeg ??
    ((args: string[], signal?: AbortSignal) =>
      ffmpegBin
        ? runProcessAsync(ffmpegBin, args, { timeoutMs: 45_000, maxOutputBytes: 8 * 1024 * 1024, signal })
        : Promise.resolve({ ok: false, stdout: '', stderr: 'ffmpeg not found', code: null }));
  const probe = opts.deps?.probeFile ?? probeMediaFile;
  const callModel = opts.deps?.callModel ?? callMotionModel;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `nexus-ref-${opts.projectId.slice(0, 8)}-`));
  const sourceRefs: ProjectStyleProfile['sourceRefs'] = [];
  const cutRhythms: number[] = [];
  let audioEnergyLufs: number | undefined;
  let contactSheetCreated = false;

  try {
    for (const rawPath of opts.referencePaths) {
      killSwitch.assertAuthorized();
      const safePath = validateApprovedPath(rawPath, [refsDir]);
      if (!fs.existsSync(safePath)) throw new Error(`Reference file not found: "${path.basename(safePath)}"`);
      const kind = classifyRefKind(safePath);
      sourceRefs.push({ fileName: path.basename(safePath), sha256: hashFileSha256(safePath), kind });

      if (kind === 'video') {
        const meta = await probe(safePath, opts.signal);
        if (ffmpegBin || opts.deps?.runFfmpeg) {
          const cutRes = await execFfmpeg(
            ['-hide_banner', '-i', safePath, '-vf', "select='gt(scene,0.35)',showinfo", '-an', '-f', 'null', '-'],
            opts.signal,
          );
          const cuts = parseSceneCutTimestamps(cutRes.stderr);
          cutRhythms.push(computeCutRhythmSec(cuts, meta.durationSec));

          const sheetPath = path.join(tempDir, `sheet_${sourceRefs.length}.png`);
          const fpsRate = meta.durationSec && meta.durationSec > 0 ? Math.max(0.2, 9 / meta.durationSec) : 1;
          const sheetRes = await execFfmpeg(
            ['-y', '-hide_banner', '-i', safePath, '-vf', `fps=${fpsRate.toFixed(3)},scale=320:-1,tile=3x3`, '-frames:v', '1', sheetPath],
            opts.signal,
          );
          if (sheetRes.ok && fs.existsSync(sheetPath)) contactSheetCreated = true;

          if (meta.hasAudio) {
            const audRes = await execFfmpeg(['-hide_banner', '-i', safePath, '-af', 'ebur128', '-vn', '-f', 'null', '-'], opts.signal);
            audioEnergyLufs = parseEbur128IntegratedLufs(audRes.stderr) ?? audioEnergyLufs;
          }
        }
      } else if (kind === 'audio' && (ffmpegBin || opts.deps?.runFfmpeg)) {
        const audRes = await execFfmpeg(['-hide_banner', '-i', safePath, '-af', 'ebur128', '-vn', '-f', 'null', '-'], opts.signal);
        audioEnergyLufs = parseEbur128IntegratedLufs(audRes.stderr) ?? audioEnergyLufs;
      }
    }

    const avgCutRhythm = cutRhythms.length > 0
      ? Number((cutRhythms.reduce((a, b) => a + b, 0) / cutRhythms.length).toFixed(2))
      : 2.5;

    const system = 'You are NEXUS Reference Style Analyzer. Return ONLY a JSON object matching ProjectStyleProfile (palette, typography, cutRhythmSec, cameraEnergy, lightingStyle, transitionPreference, compositionDensity, visualNotes). Never output explanations.';
    const user = [
      `projectId=${opts.projectId}`,
      `refs=${sourceRefs.map((r) => `${r.fileName}(${r.kind})`).join(', ')}`,
      `measuredCutRhythmSec=${avgCutRhythm}`,
      `audioEnergyLufs=${audioEnergyLufs ?? 'n/a'}`,
      `contactSheetReady=${contactSheetCreated}`,
      'Infer a concise cohesive style profile JSON for THIS project only.',
    ].join('\n');

    const modelRes = await callModel({
      req: { prompt: user, aspectRatio: '16:9', durationSec: 12, fps: 30, enableSfx: false, modelId: DEFAULT_MOTION_MODEL },
      system,
      user,
      temperature: 0.25,
      maxTokens: 900,
      signal: opts.signal,
    });

    const jsonStr = extractStyleProfileJson(modelRes.text);
    const parsedRaw = jsonStr ? (JSON.parse(jsonStr) as Record<string, unknown>) : {};
    const profile = ProjectStyleProfileSchema.parse({
      ...parsedRaw,
      projectId: opts.projectId,
      sourceRefs,
      cutRhythmSec: typeof parsedRaw.cutRhythmSec === 'number' ? parsedRaw.cutRhythmSec : avgCutRhythm,
      audioEnergyLufs,
      analyzedAt: new Date().toISOString(),
    });

    // Strictly isolated per-project persistence (NEVER writes to modules/memory/)
    fs.mkdirSync(projectDir, { recursive: true });
    const tmp = `${profilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(profile, null, 2), 'utf8');
    fs.renameSync(tmp, profilePath);

    const existingProject = loadVideoProject(opts.projectId, opts.storeOpts);
    if (existingProject) {
      saveVideoProject(opts.projectId, { ...existingProject, styleProfileRef: 'styleProfile.json' }, opts.storeOpts);
    }

    return profile;
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
