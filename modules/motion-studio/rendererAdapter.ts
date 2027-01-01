import fs from 'node:fs';
import path from 'node:path';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { discoverVideoEnvironment } from '../media/video/resolveDiscovery.ts';
import {
  cleanupJobWorkspace,
  compileAndBundleScene,
  prepareCinematicWorkspace,
  renderFinalMp4,
  renderPreviewFrames,
  resolveReelsTemplatesDir,
} from './motionRemotionBridge.ts';
import {
  DEFAULT_MOTION_PROFILE,
  type CinematicSceneIR,
  type MotionCompileResult,
  type MotionGenerateRequest,
  type MotionPreviewFrame,
  type MotionWorkspaceHandle,
} from './motionTypes.ts';
import { getProfileRenderMode } from './sceneIrV2Types.ts';

export interface SceneFrameRange {
  startFrame: number;
  endFrame: number;
}

export interface RendererPreparedBundle {
  workspace: MotionWorkspaceHandle;
  bundleDir: string;
  project: CinematicSceneIR;
}

export interface RendererAdapter {
  readonly id: 'remotion';
  prepare(
    jobId: string,
    project: CinematicSceneIR,
    req: MotionGenerateRequest,
  ): Promise<RendererPreparedBundle> | RendererPreparedBundle;
  compile(bundle: RendererPreparedBundle, signal?: AbortSignal): Promise<MotionCompileResult>;
  renderStill(
    bundle: RendererPreparedBundle,
    frame: number,
    outPath: string,
    signal?: AbortSignal,
  ): Promise<MotionPreviewFrame>;
  renderPreviewFrames?(bundle: RendererPreparedBundle, signal?: AbortSignal): Promise<MotionPreviewFrame[]>;
  renderSceneSegment(
    bundle: RendererPreparedBundle,
    sceneId: string,
    range: SceneFrameRange,
    outPath: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; outPath?: string; error?: string }>;
  renderFull(bundle: RendererPreparedBundle, outPath: string, signal?: AbortSignal): Promise<{ ok: boolean; error?: string }>;
  concatSegments(
    segmentPaths: string[],
    audioPath: string | null,
    outPath: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; error?: string }>;
  cleanup?(bundle: RendererPreparedBundle): void;
}

export interface RemotionAdapterOverrides {
  prepareCinematicWorkspace?: typeof prepareCinematicWorkspace;
  compileAndBundle?: typeof compileAndBundleScene;
  renderPreviewFrames?: typeof renderPreviewFrames;
  renderFinalMp4?: typeof renderFinalMp4;
  cleanup?: typeof cleanupJobWorkspace;
}

function getRemotionCliPath(templatesDir: string): string | null {
  const cli = path.join(templatesDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
  return fs.existsSync(cli) ? cli : null;
}

function resolveTargetSource(ws: MotionWorkspaceHandle, templatesDir: string): string {
  return fs.existsSync(path.join(ws.bundleDir, 'index.html'))
    ? ws.bundleDir
    : path.relative(templatesDir, ws.entryFile).replace(/\\/g, '/');
}

export function createRemotionRendererAdapter(overrides: RemotionAdapterOverrides = {}): RendererAdapter {
  const prepWs = overrides.prepareCinematicWorkspace ?? prepareCinematicWorkspace;
  const compileWs = overrides.compileAndBundle ?? compileAndBundleScene;
  const previewWs = overrides.renderPreviewFrames ?? renderPreviewFrames;
  const renderMp4 = overrides.renderFinalMp4 ?? renderFinalMp4;
  const cleanupWs = overrides.cleanup ?? cleanupJobWorkspace;

  return {
    id: 'remotion',

    prepare(jobId, project, req) {
      const workspace = prepWs(jobId, project, req);
      return { workspace, bundleDir: workspace.bundleDir, project };
    },

    async compile(bundle, signal) {
      return compileWs(bundle.workspace, signal);
    },

    async renderStill(bundle, frame, outPath, signal) {
      killSwitch.assertAuthorized();
      const templatesDir = resolveReelsTemplatesDir();
      const remCli = getRemotionCliPath(templatesDir);
      if (!remCli) throw new Error('Brak @remotion/cli w reels-templates/node_modules.');
      const targetSource = resolveTargetSource(bundle.workspace, templatesDir);
      const scale = bundle.workspace.width <= 960 ? '1' : '0.5';
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const res = await runProcessAsync(
        process.execPath,
        [
          remCli, 'still', targetSource, 'MotionScene', outPath,
          '--frame', String(frame), '--image-format', 'png',
          '--scale', scale, '--gl', 'angle', '--overwrite', '--quiet',
        ],
        { cwd: templatesDir, timeoutMs: 90_000, signal },
      );
      if (!res.ok || !fs.existsSync(outPath)) {
        throw new Error(`Błąd renderu klatki ${frame}: ${res.stderr || res.stdout || `exit ${res.code}`}`);
      }
      const timeSec = Number((frame / Math.max(1, bundle.workspace.fps)).toFixed(2));
      return { frameIndex: frame, timeSec, path: outPath, base64: fs.readFileSync(outPath).toString('base64') };
    },

    async renderPreviewFrames(bundle, signal) {
      return previewWs(bundle.workspace, signal);
    },

    async renderSceneSegment(bundle, sceneId, range, outPath, signal) {
      killSwitch.assertAuthorized();
      if (range.endFrame < range.startFrame) {
        return { ok: false, error: `Invalid frame range for scene "${sceneId}": ${range.startFrame}-${range.endFrame}` };
      }
      const templatesDir = resolveReelsTemplatesDir();
      const remCli = getRemotionCliPath(templatesDir);
      if (!remCli) return { ok: false, error: 'Brak @remotion/cli w reels-templates/node_modules.' };
      const targetSource = resolveTargetSource(bundle.workspace, templatesDir);
      const mode = getProfileRenderMode(bundle.project.project.profile ?? DEFAULT_MOTION_PROFILE);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });

      const res = await runProcessAsync(
        process.execPath,
        [
          remCli, 'render', targetSource, 'MotionScene', outPath,
          '--frames', `${range.startFrame}-${range.endFrame}`,
          '--codec', 'h264', '--pixel-format', 'yuv420p',
          '--concurrency', String(mode.concurrency),
          '--gl', 'angle', '--overwrite', '--quiet',
        ],
        { cwd: templatesDir, timeoutMs: 240_000, signal },
      );
      if (!res.ok || !fs.existsSync(outPath)) {
        return {
          ok: false,
          error: [res.stdout, res.stderr].filter(Boolean).join('\n').trim() || `segment render failed (code ${res.code})`,
        };
      }
      return { ok: true, outPath };
    },

    async renderFull(bundle, outPath, signal) {
      return renderMp4(bundle.workspace, outPath, signal);
    },

    async concatSegments(segmentPaths, audioPath, outPath, signal) {
      killSwitch.assertAuthorized();
      if (segmentPaths.length === 0) {
        return { ok: false, error: 'No segments provided for concat.' };
      }
      const env = discoverVideoEnvironment();
      const ffmpegBin = env.ffmpegPath ?? 'ffmpeg';
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const listPath = `${outPath}.concat.txt`;
      const listContent = segmentPaths
        .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
        .join('\n');
      fs.writeFileSync(listPath, listContent, 'utf8');

      try {
        const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath];
        if (audioPath) {
          args.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest');
        } else {
          args.push('-c', 'copy');
        }
        args.push('-movflags', '+faststart', outPath);

        const res = await runProcessAsync(ffmpegBin, args, { timeoutMs: 120_000, signal });
        if (!res.ok || !fs.existsSync(outPath)) {
          return { ok: false, error: res.stderr || `FFmpeg concat exited with code ${res.code}` };
        }
        return { ok: true };
      } finally {
        try { fs.rmSync(listPath, { force: true }); } catch { /* ignore */ }
      }
    },

    cleanup(bundle) {
      cleanupWs(bundle.workspace);
    },
  };
}
