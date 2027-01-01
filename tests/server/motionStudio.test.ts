import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../../apps/backend/index.ts';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import { resolveProviderEffort } from '../../shared/providers/effortMapping.ts';
import { buildDirectorRepairPrompt, directCinematicSceneIr } from '../../modules/motion-studio/motionDirector.ts';
import { buildMotionModelChain, callMotionModel } from '../../modules/motion-studio/motionModelClient.ts';
import { renderSfxTrackWav } from '../../modules/motion-studio/motionSfxSynth.ts';
import { runMotionStudioJob } from '../../modules/motion-studio/motionStudioRunner.ts';
import {
  parseAndValidateSceneIr,
  resolveProfileDimensions,
  type CinematicSceneIR,
} from '../../modules/motion-studio/sceneIrSchema.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  DEFAULT_MOTION_PROFILE,
  type MotionGenerateRequest,
  type MotionRunnerDeps,
  type MotionWorkspaceHandle,
} from '../../modules/motion-studio/motionTypes.ts';

const VALID_IR: CinematicSceneIR = {
  project: { title: 'Warsaw Neon Flyover', durationSec: 12, fps: 30, aspect: '9:16', profile: 'preview_540p' },
  style: { preset: 'maplibre_neon', primaryColor: '#38BDF8', accentColor: '#A78BFA', bgColor: '#060811', fontFamily: 'SF Pro Display' },
  scenes: [
    { type: 'map_3d_flyover', from: [21.0067, 52.2319], to: [21.0122, 52.2297], label: 'Warszawa Centrum', subtitle: 'Neonowy przelot 3D', zoom: 14.5, pitch: 62, bearing: -18, pinDrop: true },
    { type: 'app_showcase_3d', headline: 'Live Route Control', subheadline: 'Plan, preview, fly', searchText: 'Times Square, NYC', mockCards: [{ title: 'Trasa A1', metric: '4.2 km', badge: 'LIVE', description: 'Neon path locked' }], cameraTilt: { rotateX: 12, rotateY: -10 }, zoomTarget: 1.08 },
    { type: 'kinetic_title', headline: 'Precision in Motion', kicker: 'Cinematic Engine', emphasisWord: 'Motion', backgroundStyle: 'aurora' },
    { type: 'progress_reveal', label: 'Rendering Route', fromPct: 72, toPct: 100, doneText: 'Already done.', brandText: 'NEXUS' },
  ],
  transitions: ['zoom_blur', 'whip_pan', 'cross_dissolve', 'flash_cut'],
  sfx: [{ timeSec: 0.2, type: 'whoosh', volume: 0.7 }, { timeSec: 6.1, type: 'riser', volume: 0.6 }, { timeSec: 10.4, type: 'impact', volume: 0.8 }],
};

const BASE_REQ: MotionGenerateRequest = {
  prompt: 'Zrób 12-sekundową cinematic animację przelotu nad Warszawą z neonową trasą i paskiem postępu',
  aspectRatio: '9:16',
  durationSec: 12,
  fps: 30,
  profile: 'preview_540p',
  enableSfx: true,
};

function makeFakeWorkspace(tmpDir: string, width = 540, height = 960): MotionWorkspaceHandle {
  const outputDir = path.join(tmpDir, 'out');
  fs.mkdirSync(outputDir, { recursive: true });
  return {
    jobId: 'ms_test01', jobDir: tmpDir, sceneFile: path.join(tmpDir, 'sceneIr.json'),
    entryFile: path.join(tmpDir, 'entry.tsx'), tsconfigFile: path.join(tmpDir, 'tsconfig.motion.json'),
    bundleDir: path.join(tmpDir, '.bundle'), outputDir,
    width, height, fps: 30, durationSec: 12, totalFrames: 360,
  };
}

describe('NEXUS Motion Studio (Cinematic Scene IR)', () => {
  const origMode = process.env.NEXUS_RUNTIME_MODE;

  afterEach(() => {
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
  });

  it('defaults to gemini-4-neon, medium effort, standard_1080p and resolves profile dimensions', () => {
    expect(DEFAULT_MOTION_MODEL).toBe('gemini-4-neon');
    expect(DEFAULT_MOTION_EFFORT).toBe('medium');
    expect(DEFAULT_MOTION_PROFILE).toBe('standard_1080p');
    expect(resolveProfileDimensions('9:16', 'preview_540p')).toEqual({ width: 540, height: 960 });
    expect(resolveProfileDimensions('16:9', 'preview_540p')).toEqual({ width: 960, height: 540 });
    expect(resolveProfileDimensions('1:1', 'standard_1080p')).toEqual({ width: 1080, height: 1080 });
    expect(resolveProfileDimensions('16:9', 'standard_1080p')).toEqual({ width: 1920, height: 1080 });

    const chain = buildMotionModelChain();
    expect(chain.primary).toEqual({ provider: 'gemini', modelId: 'gemini-4-neon' });
    expect(chain.fallbacks.some((f) => f.provider === 'openrouter' && f.modelId === 'openrouter/auto')).toBe(true);
    expect(chain.fallbacks.some((f) => f.provider === 'groq')).toBe(true);
    expect(resolveProviderEffort('gemini', 'gemini-4-neon', 'medium').supported).toBe(true);
  });

  it('validates all 4 Scene IR types, clamps SFX, and rejects generic Dashboard / Explore the Future copy', () => {
    const withOverflowSfx = {
      ...VALID_IR,
      sfx: [...VALID_IR.sfx, { timeSec: 99, type: 'pop', volume: 0.5 }],
    };
    const ok = parseAndValidateSceneIr(`\`\`\`json\n${JSON.stringify(withOverflowSfx)}\n\`\`\``, {
      durationSec: 12, fps: 30, aspect: '9:16', profile: 'preview_540p',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.ir.scenes).toHaveLength(4);
      expect(ok.ir.sfx[3].timeSec).toBeLessThan(12);
    }

    const badDashboard = {
      ...VALID_IR,
      scenes: [
        { ...VALID_IR.scenes[0], label: 'Dashboard' },
        VALID_IR.scenes[3],
      ],
    };
    const rejected1 = parseAndValidateSceneIr(JSON.stringify(badDashboard), {
      durationSec: 12, fps: 30, aspect: '9:16', profile: 'preview_540p',
    });
    expect(rejected1.ok).toBe(false);

    const badHeadline = {
      ...VALID_IR,
      scenes: [
        { ...VALID_IR.scenes[2], headline: 'Explore the Future' },
        VALID_IR.scenes[3],
      ],
    };
    const rejected2 = parseAndValidateSceneIr(JSON.stringify(badHeadline), {
      durationSec: 12, fps: 30, aspect: '9:16', profile: 'preview_540p',
    });
    expect(rejected2.ok).toBe(false);
  });

  it('repairs invalid AI Director JSON with compact prompts (<3000 tokens) and fails closed if all attempts fail', async () => {
    const repairPrompt = buildDirectorRepairPrompt('x'.repeat(12000), 'Invalid JSON', BASE_REQ);
    expect(repairPrompt.system.length + repairPrompt.user.length).toBeLessThan(10_000);

    let calls = 0;
    const repaired = await directCinematicSceneIr(BASE_REQ, undefined, {
      callModel: async () => {
        calls += 1;
        return {
          text: calls === 1 ? 'not valid json {' : JSON.stringify(VALID_IR),
          provider: 'gemini',
          modelId: 'gemini-4-neon',
        };
      },
    });
    expect(repaired.repairAttempts).toBe(1);
    expect(repaired.ir.scenes).toHaveLength(4);

    await expect(
      directCinematicSceneIr(BASE_REQ, undefined, {
        callModel: async () => ({ text: 'still broken', provider: 'gemini', modelId: 'gemini-4-neon' }),
      }),
    ).rejects.toThrow(/CinematicSceneIR/);
  });

  it('falls back across openrouter and groq when Gemini times out or rate-limits', async () => {
    const tried: string[] = [];
    const res = await callMotionModel({
      req: { ...BASE_REQ, effort: 'high' },
      system: 'sys',
      user: 'usr',
      routeFn: async (routeReq, emit) => {
        tried.push(`${routeReq.primary?.provider}:${routeReq.primary?.modelId}`);
        if (routeReq.primary?.provider === 'gemini') {
          emit({ type: 'error', message: 'TTFT timed out', failureKind: 'timeout' });
          return;
        }
        if (routeReq.primary?.provider === 'openrouter') {
          emit({ type: 'error', message: 'HTTP 429 rate limit', failureKind: 'http_429' });
          return;
        }
        emit({ type: 'meta', provider: routeReq.primary!.provider, modelId: routeReq.primary!.modelId, mode: 'auto_fallback' });
        emit({ type: 'delta', text: JSON.stringify(VALID_IR) });
        emit({ type: 'done', provider: routeReq.primary!.provider, modelId: routeReq.primary!.modelId });
      },
    });
    expect(tried[0]).toBe('gemini:gemini-4-neon');
    expect(res.provider).toBe('groq');
  });

  it('returns unavailable_in_cloud in cloud mode over HTTP and runner', async () => {
    const res = await runMotionStudioJob(BASE_REQ, { deps: { isCloud: () => true } });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe('unavailable_in_cloud');

    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'test-password';
    const tmpDb = path.join(os.tmpdir(), `nexus-motion-cloud-${Date.now()}.db`);
    const server = createAppServer(tmpDb);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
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
          { timeSec: 0.1, type: 'whoosh', volume: 0.7 }, { timeSec: 0.8, type: 'pop', volume: 0.6 },
          { timeSec: 1.4, type: 'tick', volume: 0.5 }, { timeSec: 2.0, type: 'click', volume: 0.65 },
          { timeSec: 2.6, type: 'riser', volume: 0.55 }, { timeSec: 4.1, type: 'impact', volume: 0.8 },
        ],
        5, wavPath,
      );
      expect(info.cueCount).toBe(6);
      const buf = fs.readFileSync(wavPath);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(buf.readUInt16LE(22)).toBe(2);
      expect(buf.readUInt32LE(24)).toBe(44100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes full Scene IR -> bundle -> preview -> MP4 -> SFX -> probe -> Vault pipeline', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-motion-ir-'));
    const stages: string[] = [];
    const deps: MotionRunnerDeps = {
      projectsBaseDir: path.join(tmpDir, 'video-projects'),
      isCloud: () => false,
      directSceneIr: vi.fn(async () => ({ ir: VALID_IR, provider: 'gemini', modelId: 'gemini-4-neon', repairAttempts: 0 })),
      prepareCinematicWorkspace: () => makeFakeWorkspace(tmpDir, 540, 960),
      compileAndBundle: vi.fn(async () => ({ ok: true, bundleDir: path.join(tmpDir, '.bundle') })),
      renderPreviewFrames: vi.fn(async () => {
        const f = path.join(tmpDir, 'f1.png');
        fs.writeFileSync(f, Buffer.alloc(64, 1));
        return [{ frameIndex: 15, timeSec: 0.5, path: f, base64: 'AAAA' }];
      }),
      renderFinalMp4: vi.fn(async (_ws, outPath) => { fs.writeFileSync(outPath, Buffer.alloc(1024, 1)); return { ok: true }; }),
      renderSfxWav: vi.fn(async (_cues, dur, wavPath) => { fs.writeFileSync(wavPath, Buffer.alloc(2048, 2)); return { wavPath, sizeBytes: 2048, cueCount: 3, durationSec: dur }; }),
      muxVideoWithSfx: vi.fn(async (_r, _w, outPath) => { fs.writeFileSync(outPath, Buffer.alloc(4096, 3)); return { ok: true }; }),
      probeFile: vi.fn(async (filePath) => ({
        path: filePath, exists: true, sizeBytes: 4096, durationSec: 12,
        width: 540, height: 960, fps: 30, videoCodec: 'h264', audioCodec: 'aac',
        hasVideo: true, hasAudio: true, bitrate: 1500000,
      })),
      saveToVault: vi.fn(async () => ({
        id: 'med-ir-123', filePath: path.join(tmpDir, 'vault.mp4'),
        previewUrl: '/api/media/med-ir-123/preview', downloadUrl: '/api/media/med-ir-123/download',
      })),
      cleanup: vi.fn(),
    };
    try {
      const result = await runMotionStudioJob(BASE_REQ, { deps, onStage: (ev) => stages.push(ev.stage) });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.mediaAssetId).toBe('med-ir-123');
        expect(result.stylePreset).toBe('maplibre_neon');
        expect(result.profile).toBe('preview_540p');
        expect(result.sfxCount).toBe(3);
      }
      expect(stages).toEqual(['planning_storyboard', 'writing_scene', 'compiling', 'rendering_frames', 'rendering_mp4', 'done']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
