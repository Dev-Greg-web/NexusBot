import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../../apps/backend/index.ts';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import { resolveProviderEffort } from '../../shared/providers/effortMapping.ts';
import { buildMotionModelChain, parseMotionSceneResponse, validateSceneCodeSafety } from '../../modules/motion-studio/motionModelClient.ts';
import { renderSfxTrackWav } from '../../modules/motion-studio/motionSfxSynth.ts';
import { runMotionStudioJob } from '../../modules/motion-studio/motionStudioRunner.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  type MotionGenerateRequest,
  type MotionRunnerDeps,
  type MotionWorkspaceHandle,
} from '../../modules/motion-studio/motionTypes.ts';

const VALID_SCENE_CODE = `
import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
export const MotionScene: React.FC = () => {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{ backgroundColor: '#050816', color: '#fff' }}>Frame {frame}</AbsoluteFill>;
};
export default MotionScene;
`;

const BASE_REQ: MotionGenerateRequest = {
  prompt: 'Dynamiczna rolka produktowa z kafelkiem 3D i paskiem postępu 0% -> 100%',
  aspectRatio: '9:16',
  durationSec: 6,
  fps: 30,
  enableSfx: true,
};

function makeFakeWorkspace(tmpDir: string): MotionWorkspaceHandle {
  const outputDir = path.join(tmpDir, 'out');
  fs.mkdirSync(outputDir, { recursive: true });
  return {
    jobId: 'ms_test01',
    jobDir: tmpDir,
    sceneFile: path.join(tmpDir, 'Scene.tsx'),
    entryFile: path.join(tmpDir, 'entry.tsx'),
    tsconfigFile: path.join(tmpDir, 'tsconfig.motion.json'),
    bundleDir: path.join(tmpDir, '.bundle'),
    outputDir,
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 6,
    totalFrames: 180,
  };
}

describe('NEXUS Motion Studio', () => {
  const origMode = process.env.NEXUS_RUNTIME_MODE;

  afterEach(() => {
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
  });

  it('defaults to gemini-4-neon with effort high', () => {
    expect(DEFAULT_MOTION_MODEL).toBe('gemini-4-neon');
    expect(DEFAULT_MOTION_EFFORT).toBe('high');

    const chain = buildMotionModelChain();
    expect(chain.primary).toEqual({ provider: 'gemini', modelId: 'gemini-4-neon' });
    expect(chain.fallbacks.some((f) => f.modelId === 'gemini-4-hydrogen')).toBe(true);

    const mapped = resolveProviderEffort('gemini', 'gemini-4-neon', 'high');
    expect(mapped.supported).toBe(true);
    expect(mapped.effectiveEffort).toBe('high');
    expect(mapped.geminiThinkingLevel).toBe('high');
  });

  it('returns unavailable_in_cloud in cloud mode without crashing', async () => {
    const res = await runMotionStudioJob(BASE_REQ, {
      deps: { isCloud: () => true },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe('unavailable_in_cloud');
    }

    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'test-password';
    const tmpDb = path.join(os.tmpdir(), `nexus-motion-cloud-${Date.now()}.db`);
    const server = createAppServer(tmpDb);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-password' }),
      });
      const loginData = (await loginRes.json()) as { csrfToken?: string };
      const cookie = loginRes.headers.getSetCookie?.()?.[0]?.split(';')[0] ?? '';

      const apiRes = await fetch(`${baseUrl}/api/motion/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(loginData.csrfToken ? { 'X-Nexus-Csrf': loginData.csrfToken } : {}),
        },
        body: JSON.stringify(BASE_REQ),
      });
      expect(apiRes.status).toBe(503);
      const body = (await apiRes.json()) as { ok: boolean; status: string };
      expect(body.ok).toBe(false);
      expect(body.status).toBe('unavailable_in_cloud');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      closeDatabase();
      try { fs.rmSync(tmpDb, { force: true }); } catch { /* ignore Windows temp lock */ }
    }
  });

  it('synthesizes a valid stereo PCM WAV track for all SFX cue types', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sfx-test-'));
    const wavPath = path.join(tmpDir, 'sfx.wav');
    try {
      const info = await renderSfxTrackWav(
        [
          { timeSec: 0.1, type: 'whoosh', volume: 0.7 },
          { timeSec: 0.8, type: 'pop', volume: 0.6 },
          { timeSec: 1.4, type: 'tick', volume: 0.5 },
          { timeSec: 2.0, type: 'click', volume: 0.65 },
          { timeSec: 2.6, type: 'riser', volume: 0.55 },
          { timeSec: 4.1, type: 'impact', volume: 0.8 },
        ],
        5,
        wavPath,
      );
      expect(info.cueCount).toBe(6);
      expect(info.sizeBytes).toBeGreaterThan(44);
      const buf = fs.readFileSync(wavPath);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(buf.readUInt16LE(22)).toBe(2); // stereo
      expect(buf.readUInt32LE(24)).toBe(44100); // 44.1 kHz
      let nonZero = 0;
      for (let i = 44; i < buf.length; i += 2) {
        if (buf.readInt16LE(i) !== 0) {
          nonZero += 1;
          if (nonZero > 100) break;
        }
      }
      expect(nonZero).toBeGreaterThan(100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates scene imports and parses tsx + sfx JSON response', () => {
    const raw = [
      '```tsx',
      VALID_SCENE_CODE.trim(),
      '```',
      '```json',
      JSON.stringify({ title: 'Demo Reel', sfx: [{ timeSec: 0.2, type: 'whoosh', volume: 0.7 }, { timeSec: 99, type: 'pop', volume: 0.5 }] }),
      '```',
    ].join('\n');
    const parsed = parseMotionSceneResponse(raw, 6, { provider: 'gemini', modelId: 'gemini-4-neon' });
    expect(parsed.title).toBe('Demo Reel');
    expect(parsed.sfx).toHaveLength(2);
    expect(parsed.sfx[1].timeSec).toBeLessThan(6);
    expect(validateSceneCodeSafety(parsed.code).ok).toBe(true);
    expect(validateSceneCodeSafety("import { foo } from 'axios'; export const MotionScene = () => null;").ok).toBe(false);
  });

  it('runs compile-error and Vision self-correction loops until approved', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-motion-loop-'));
    let compileCall = 0;
    let visionCall = 0;
    const stages: string[] = [];

    const deps: MotionRunnerDeps = {
      isCloud: () => false,
      generateScene: vi.fn(async () => ({
        title: 'Test Loop',
        code: VALID_SCENE_CODE,
        sfx: [{ timeSec: 0.2, type: 'whoosh', volume: 0.7 }],
        provider: 'gemini',
        modelId: 'gemini-4-neon',
      })),
      fixSceneCompile: vi.fn(async () => ({
        title: 'Test Loop Fixed TS',
        code: VALID_SCENE_CODE,
        sfx: [{ timeSec: 0.2, type: 'whoosh', volume: 0.7 }],
        provider: 'gemini',
        modelId: 'gemini-4-neon',
      })),
      prepareWorkspace: () => makeFakeWorkspace(tmpDir),
      updateSceneCode: vi.fn(),
      compileAndBundle: vi.fn(async () => {
        compileCall += 1;
        if (compileCall === 1) return { ok: false, stage: 'tsc', error: 'TS2304: Cannot find name foo' };
        return { ok: true, bundleDir: path.join(tmpDir, '.bundle') };
      }),
      renderPreviewFrames: vi.fn(async () => [
        { frameIndex: 15, timeSec: 0.5, path: path.join(tmpDir, 'f1.png'), base64: 'AAAA' },
      ]),
      auditFrames: vi.fn(async () => {
        visionCall += 1;
        if (visionCall === 1) {
          return {
            approved: false,
            score: 5,
            issues: ['Headline overlaps top progress bar'],
            fixInstructions: 'Increase top padding to 120px.',
          };
        }
        return { approved: true, score: 9, issues: [], fixInstructions: '' };
      }),
      fixSceneVision: vi.fn(async () => ({
        title: 'Test Loop Vision Fixed',
        code: VALID_SCENE_CODE,
        sfx: [{ timeSec: 0.2, type: 'impact', volume: 0.8 }],
        provider: 'gemini',
        modelId: 'gemini-4-neon',
      })),
      renderFinalMp4: vi.fn(async (_ws, outPath) => {
        fs.writeFileSync(outPath, Buffer.alloc(1024, 1));
        return { ok: true };
      }),
      renderSfxWav: vi.fn(async (_cues, dur, wavPath) => {
        fs.writeFileSync(wavPath, Buffer.alloc(2048, 2));
        return { wavPath, sizeBytes: 2048, cueCount: 1, durationSec: dur };
      }),
      muxVideoWithSfx: vi.fn(async (_raw, _wav, finalPath) => {
        fs.writeFileSync(finalPath, Buffer.alloc(4096, 3));
        return { ok: true };
      }),
      probeFile: vi.fn(async (filePath) => ({
        path: filePath,
        exists: true,
        sizeBytes: 4096,
        durationSec: 6,
        width: 1080,
        height: 1920,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasVideo: true,
        hasAudio: true,
        bitrate: 1500000,
      })),
      saveToVault: vi.fn(async () => ({
        id: 'med-test123',
        filePath: path.join(tmpDir, 'vault.mp4'),
        previewUrl: '/api/media/med-test123/preview',
        downloadUrl: '/api/media/med-test123/download',
      })),
      cleanup: vi.fn(),
    };

    try {
      const result = await runMotionStudioJob(BASE_REQ, {
        deps,
        onStage: (ev) => stages.push(ev.stage),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.visionIterations).toBe(2);
        expect(result.compileAttempts).toBe(3);
        expect(result.modelId).toBe('gemini-4-neon');
        expect(result.effort).toBe('high');
        expect(result.mediaAssetId).toBe('med-test123');
      }
      expect(deps.fixSceneCompile).toHaveBeenCalledTimes(1);
      expect(deps.fixSceneVision).toHaveBeenCalledTimes(1);
      expect(stages).toContain('fixing_scene');
      expect(stages[stages.length - 1]).toBe('done');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
