import fs from 'node:fs';
import path from 'node:path';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import {
  resolveMotionDimensions,
  type MotionCompileResult,
  type MotionGenerateRequest,
  type MotionPreviewFrame,
  type MotionWorkspaceHandle,
} from './motionTypes.ts';

const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;

export function resolveReelsTemplatesDir(): string {
  return path.resolve(process.cwd(), 'reels-templates');
}

function buildEntryWrapper(width: number, height: number, fps: number, totalFrames: number): string {
  return [
    "import React from 'react';",
    "import { AbsoluteFill, Composition, registerRoot } from 'remotion';",
    "import { MotionFonts } from '../../motionFonts';",
    "import { MotionScene } from './Scene';",
    '',
    'const WrappedScene: React.FC = () => (',
    '  <AbsoluteFill>',
    '    <MotionFonts />',
    '    <MotionScene />',
    '  </AbsoluteFill>',
    ');',
    '',
    'const Root: React.FC = () => (',
    '  <Composition',
    '    id="MotionScene"',
    '    component={WrappedScene}',
    `    fps={${fps}}`,
    `    width={${width}}`,
    `    height={${height}}`,
    `    durationInFrames={${totalFrames}}`,
    '  />',
    ');',
    '',
    'registerRoot(Root);',
    '',
  ].join('\n');
}

function buildTsconfigContent(): string {
  return JSON.stringify(
    {
      extends: '../../../tsconfig.json',
      compilerOptions: {
        noEmit: true,
        strict: true,
        skipLibCheck: true,
        noUnusedLocals: false,
        noUnusedParameters: false,
      },
      include: ['./Scene.tsx', './entry.tsx', '../../motionFonts.tsx'],
    },
    null,
    2,
  );
}

export function computePreviewFrameIndices(totalFrames: number, fps: number): Array<{ frameIndex: number; timeSec: number }> {
  const maxIdx = Math.max(0, totalFrames - 1);
  const rawFrames = [
    Math.round(0.5 * fps),
    Math.round(0.2 * totalFrames),
    Math.round(0.4 * totalFrames),
    Math.round(0.6 * totalFrames),
    Math.round(0.8 * totalFrames),
    Math.round(0.95 * totalFrames),
  ];
  const seen = new Set<number>();
  const out: Array<{ frameIndex: number; timeSec: number }> = [];
  for (const f of rawFrames) {
    let idx = Math.max(0, Math.min(maxIdx, f));
    while (seen.has(idx) && idx < maxIdx) idx += 1;
    while (seen.has(idx) && idx > 0) idx -= 1;
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push({ frameIndex: idx, timeSec: Number((idx / Math.max(1, fps)).toFixed(2)) });
    }
  }
  return out.sort((a, b) => a.frameIndex - b.frameIndex);
}

export function prepareJobWorkspace(
  jobId: string,
  sceneCode: string,
  req: MotionGenerateRequest,
): MotionWorkspaceHandle {
  if (!SAFE_JOB_ID_RE.test(jobId)) {
    throw new Error(`Invalid Motion Studio jobId: "${jobId}"`);
  }
  const templatesDir = resolveReelsTemplatesDir();
  const generatedRoot = path.join(templatesDir, 'src', 'generated');
  fs.mkdirSync(generatedRoot, { recursive: true });
  const rawJobDir = path.join(generatedRoot, jobId);
  const jobDir = validateApprovedPath(rawJobDir, [templatesDir]);

  const bundleDir = validateApprovedPath(path.join(jobDir, '.bundle'), [templatesDir]);
  const outputDir = validateApprovedPath(path.join(jobDir, '.out'), [templatesDir]);
  fs.mkdirSync(jobDir, { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  const { width, height } = resolveMotionDimensions(req.aspectRatio);
  const totalFrames = Math.max(1, Math.round(req.durationSec * req.fps));
  const sceneFile = path.join(jobDir, 'Scene.tsx');
  const entryFile = path.join(jobDir, 'entry.tsx');
  const tsconfigFile = path.join(jobDir, 'tsconfig.motion.json');

  fs.writeFileSync(sceneFile, sceneCode, 'utf8');
  fs.writeFileSync(entryFile, buildEntryWrapper(width, height, req.fps, totalFrames), 'utf8');
  fs.writeFileSync(tsconfigFile, buildTsconfigContent(), 'utf8');

  return {
    jobId,
    jobDir,
    sceneFile,
    entryFile,
    tsconfigFile,
    bundleDir,
    outputDir,
    width,
    height,
    fps: req.fps,
    durationSec: req.durationSec,
    totalFrames,
  };
}

export function updateSceneCode(ws: MotionWorkspaceHandle, sceneCode: string): void {
  const templatesDir = resolveReelsTemplatesDir();
  const safeScene = validateApprovedPath(ws.sceneFile, [templatesDir]);
  fs.writeFileSync(safeScene, sceneCode, 'utf8');
}

function getRemotionCliPath(templatesDir: string): string | null {
  const cli = path.join(templatesDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
  return fs.existsSync(cli) ? cli : null;
}

function getTscBinPath(templatesDir: string): string | null {
  const tsc = path.join(templatesDir, 'node_modules', 'typescript', 'bin', 'tsc');
  return fs.existsSync(tsc) ? tsc : null;
}

export async function compileAndBundleScene(
  ws: MotionWorkspaceHandle,
  signal?: AbortSignal,
): Promise<MotionCompileResult> {
  killSwitch.assertAuthorized();
  const templatesDir = resolveReelsTemplatesDir();
  const tscBin = getTscBinPath(templatesDir);
  if (tscBin) {
    const tscRes = await runProcessAsync(
      process.execPath,
      [tscBin, '-p', ws.tsconfigFile, '--noEmit'],
      { cwd: templatesDir, timeoutMs: 45_000, signal },
    );
    if (!tscRes.ok) {
      return {
        ok: false,
        stage: 'tsc',
        error: [tscRes.stdout, tscRes.stderr].filter(Boolean).join('\n').trim() || `tsc failed (code ${tscRes.code})`,
      };
    }
  }

  const remCli = getRemotionCliPath(templatesDir);
  if (!remCli) {
    return { ok: false, stage: 'bundle', error: 'Brak @remotion/cli w reels-templates/node_modules.' };
  }
  const relEntry = path.relative(templatesDir, ws.entryFile).replace(/\\/g, '/');
  fs.rmSync(ws.bundleDir, { recursive: true, force: true });

  const bundleRes = await runProcessAsync(
    process.execPath,
    [remCli, 'bundle', relEntry, '--out-dir', ws.bundleDir, '--quiet'],
    { cwd: templatesDir, timeoutMs: 120_000, signal },
  );
  if (!bundleRes.ok || !fs.existsSync(path.join(ws.bundleDir, 'index.html'))) {
    return {
      ok: false,
      stage: 'bundle',
      error: [bundleRes.stdout, bundleRes.stderr].filter(Boolean).join('\n').trim() || `remotion bundle failed (code ${bundleRes.code})`,
    };
  }
  return { ok: true, bundleDir: ws.bundleDir };
}

export async function renderPreviewFrames(
  ws: MotionWorkspaceHandle,
  signal?: AbortSignal,
): Promise<MotionPreviewFrame[]> {
  killSwitch.assertAuthorized();
  const templatesDir = resolveReelsTemplatesDir();
  const remCli = getRemotionCliPath(templatesDir);
  if (!remCli) throw new Error('Brak @remotion/cli w reels-templates/node_modules.');

  const framesDir = path.join(ws.outputDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const points = computePreviewFrameIndices(ws.totalFrames, ws.fps);
  const targetSource = fs.existsSync(path.join(ws.bundleDir, 'index.html'))
    ? ws.bundleDir
    : path.relative(templatesDir, ws.entryFile).replace(/\\/g, '/');
  const results: MotionPreviewFrame[] = [];

  for (let i = 0; i < points.length; i++) {
    killSwitch.assertAuthorized();
    const { frameIndex, timeSec } = points[i];
    const pngPath = path.join(framesDir, `frame_${i + 1}_f${frameIndex}.png`);
    const res = await runProcessAsync(
      process.execPath,
      [
        remCli,
        'still',
        targetSource,
        'MotionScene',
        pngPath,
        '--frame', String(frameIndex),
        '--image-format', 'png',
        '--scale', '0.5',
        '--overwrite',
        '--quiet',
      ],
      { cwd: templatesDir, timeoutMs: 90_000, signal },
    );
    if (!res.ok || !fs.existsSync(pngPath)) {
      throw new Error(`Błąd renderu klatki ${frameIndex}: ${res.stderr || res.stdout || `exit ${res.code}`}`);
    }
    const base64 = fs.readFileSync(pngPath).toString('base64');
    results.push({ frameIndex, timeSec, path: pngPath, base64 });
  }
  return results;
}

export async function renderFinalMp4(
  ws: MotionWorkspaceHandle,
  rawMp4Path: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; error?: string }> {
  killSwitch.assertAuthorized();
  const templatesDir = resolveReelsTemplatesDir();
  const remCli = getRemotionCliPath(templatesDir);
  if (!remCli) return { ok: false, error: 'Brak @remotion/cli w reels-templates/node_modules.' };

  const targetSource = fs.existsSync(path.join(ws.bundleDir, 'index.html'))
    ? ws.bundleDir
    : path.relative(templatesDir, ws.entryFile).replace(/\\/g, '/');
  fs.mkdirSync(path.dirname(rawMp4Path), { recursive: true });

  const res = await runProcessAsync(
    process.execPath,
    [
      remCli,
      'render',
      targetSource,
      'MotionScene',
      rawMp4Path,
      '--codec', 'h264',
      '--pixel-format', 'yuv420p',
      '--overwrite',
      '--quiet',
    ],
    { cwd: templatesDir, timeoutMs: 240_000, signal },
  );
  if (!res.ok || !fs.existsSync(rawMp4Path)) {
    return {
      ok: false,
      error: [res.stdout, res.stderr].filter(Boolean).join('\n').trim() || `remotion render failed (code ${res.code})`,
    };
  }
  return { ok: true };
}

export function cleanupJobWorkspace(ws: MotionWorkspaceHandle): void {
  try {
    const templatesDir = resolveReelsTemplatesDir();
    const safeDir = validateApprovedPath(ws.jobDir, [templatesDir]);
    fs.rmSync(safeDir, { recursive: true, force: true });
  } catch {
    // Non-fatal cleanup error
  }
}
