import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../../apps/backend/index.ts';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import {
  buildMusicMixArgs,
  validateMusicPath,
} from '../../modules/motion-studio/motionMusicMix.ts';
import {
  recordProjectRevision,
  undoProjectRevision,
} from '../../modules/motion-studio/projectRevisions.ts';
import { saveVideoProject } from '../../modules/motion-studio/projectStore.ts';
import type { RendererAdapter, RendererPreparedBundle } from '../../modules/motion-studio/rendererAdapter.ts';
import { runMotionStudioJob } from '../../modules/motion-studio/motionStudioRunner.ts';
import type { CinematicSceneIR } from '../../modules/motion-studio/sceneIrSchema.ts';
import type { MotionGenerateRequest } from '../../modules/motion-studio/motionTypes.ts';

function makeProject(): CinematicSceneIR {
  return {
    schemaVersion: 2,
    projectId: '33333333-4444-4555-8666-777777777777',
    project: { title: 'Phase 3 Studio Reel', durationSec: 12, fps: 30, aspect: '16:9', profile: 'high_1440p' },
    style: { preset: 'cyber_cyan', primaryColor: '#2563EB', accentColor: '#10B981', bgColor: '#0B1120', fontFamily: 'Inter' },
    scenes: [
      { id: 'scene-a', seed: 1, durationFrames: 120, type: 'shader_backdrop', preset: 'aurora_nebula', headline: 'Open' },
      { id: 'scene-b', seed: 2, durationFrames: 120, type: 'three_d_scene', headline: 'Core v1', stagePreset: 'orbital_rings', cameraPreset: 'orbit', backdropPreset: 'neon_grid', particleCount: 24 },
      { id: 'scene-c', seed: 3, durationFrames: 120, type: 'progress_reveal', label: 'Export', fromPct: 0, toPct: 100, doneText: 'Done.' },
    ],
    transitions: ['zoom_blur', 'whip_pan'],
    sfx: [],
  };
}

describe('NEXUS Motion Studio Phase 3', () => {
  const origMode = process.env.NEXUS_RUNTIME_MODE;
  const origPw = process.env.NEXUS_ADMIN_PASSWORD;

  afterEach(() => {
    if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = origMode;
    if (origPw === undefined) delete process.env.NEXUS_ADMIN_PASSWORD;
    else process.env.NEXUS_ADMIN_PASSWORD = origPw;
  });

  it('builds FFmpeg music+SFX mix args with 0.8s fade-out and -8dB SFX ducking and validates musicPath', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p3-music-'));
    try {
      const musicFile = path.join(tmpDir, 'lyria.mp3');
      fs.writeFileSync(musicFile, Buffer.from('mp3'));
      expect(validateMusicPath(musicFile, [tmpDir])).toBe(fs.realpathSync(musicFile));
      expect(() => validateMusicPath(path.join(tmpDir, '..', 'escape.mp3'), [tmpDir])).toThrow();
      expect(() => validateMusicPath(path.join(tmpDir, 'bad.exe'), [tmpDir])).toThrow();

      const argsMix = buildMusicMixArgs({
        videoPath: '/tmp/v.mp4',
        musicPath: musicFile,
        sfxWavPath: '/tmp/sfx.wav',
        outputPath: '/tmp/out.mp4',
        durationSec: 12,
      });
      const joined = argsMix.join(' ');
      expect(joined).toContain('atrim=0:12.000');
      expect(joined).toContain('afade=t=out:st=11.200:d=0.8');
      expect(joined).toContain('volume=-8dB');
      expect(joined).toContain('amix=inputs=2:duration=first:dropout_transition=0');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns 503 unavailable_in_cloud on project mutation/analyze routes in cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'test-password';
    const tmpDb = path.join(os.tmpdir(), `nexus-p3-cloud-${Date.now()}.db`);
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
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(loginData.csrfToken ? { 'X-Nexus-Csrf': loginData.csrfToken } : {}),
      };

      for (const reqInfo of [
        { method: 'PATCH', url: '/api/motion/projects/proj1/scenes/s1', body: { scene: { headline: 'X' } } },
        { method: 'POST', url: '/api/motion/projects/proj1/undo', body: { rerender: false } },
        { method: 'POST', url: '/api/motion/projects/proj1/analyze-reference', body: { referencePaths: [] } },
      ]) {
        const res = await fetch(`${baseUrl}${reqInfo.url}`, {
          method: reqInfo.method, headers, body: JSON.stringify(reqInfo.body),
        });
        expect(res.status).toBe(503);
        const body = (await res.json()) as { ok: boolean; status: string };
        expect(body.ok).toBe(false);
        expect(body.status).toBe('unavailable_in_cloud');
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      closeDatabase();
      try { fs.rmSync(tmpDb, { force: true }); } catch { /* ignore */ }
    }
  });

  it('hits sceneCache on unchanged scenes after PATCH and hits 100% cache after Undo', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p3-cache-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p3-ws-'));
    try {
      const irRef = { current: makeProject() };
      const pid = irRef.current.projectId!;
      saveVideoProject(pid, irRef.current, { baseDir: tmpRoot });
      recordProjectRevision(pid, irRef.current, 'Initial', { baseDir: tmpRoot });

      const renderSceneSegment = vi.fn(async (_b: RendererPreparedBundle, _sid: string, _r: { startFrame: number; endFrame: number }, outPath: string) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.alloc(256, 3));
        return { ok: true, outPath };
      });
      const adapter: RendererAdapter = {
        id: 'remotion',
        prepare: vi.fn(async () => ({
          bundleDir: path.join(wsDir, '.bundle'),
          project: irRef.current,
          workspace: {
            jobId: 'ms_p3', jobDir: wsDir, sceneFile: path.join(wsDir, 'sceneIr.json'),
            entryFile: path.join(wsDir, 'entry.tsx'), tsconfigFile: path.join(wsDir, 'tsconfig.json'),
            bundleDir: path.join(wsDir, '.bundle'), outputDir: path.join(wsDir, 'out'),
            width: 2560, height: 1440, fps: 30, durationSec: 12, totalFrames: 360,
          },
        })),
        compile: vi.fn(async () => ({ ok: true, bundleDir: path.join(wsDir, '.bundle') })),
        renderStill: vi.fn(async (_b, f, out) => ({ frameIndex: f, timeSec: f / 30, path: out, base64: 'AA==' })),
        renderPreviewFrames: vi.fn(async () => []),
        renderSceneSegment,
        renderFull: vi.fn(async () => ({ ok: true })),
        concatSegments: vi.fn(async (_s, _a, outPath) => {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, Buffer.alloc(512, 4));
          return { ok: true };
        }),
        cleanup: vi.fn(),
      };
      const req: MotionGenerateRequest = {
        prompt: 'Studio flow', aspectRatio: '16:9', durationSec: 12, fps: 30,
        profile: 'high_1440p', enableSfx: false, projectId: pid, segmented: true,
      };
      const deps = {
        isCloud: () => false,
        projectsBaseDir: tmpRoot,
        skipRevisions: true,
        rendererAdapter: adapter,
        directSceneIr: async () => ({ ir: irRef.current, provider: 'gemini' as const, modelId: 'gemini-4-neon', repairAttempts: 0 }),
        qualityGate: async () => ({
          passed: true, issues: [], warnings: [], blackSegments: [], freezeSegments: [], silenceSegments: [],
          probe: { path: 'x', exists: true, sizeBytes: 512, durationSec: 12, width: 2560, height: 1440, fps: 30, videoCodec: 'h264', audioCodec: null, hasVideo: true, hasAudio: false, bitrate: 1000 },
        }),
        saveToVault: async () => ({ id: 'v-p3', filePath: 'x', previewUrl: '/api/media/v-p3/preview', downloadUrl: '/api/media/v-p3/download' }),
      };

      // 1. Initial render (0 hits, 3 misses)
      await runMotionStudioJob(req, { deps });
      expect(renderSceneSegment).toHaveBeenCalledTimes(3);

      // 2. Patch scene-b -> only 1 miss, 2 hits
      renderSceneSegment.mockClear();
      irRef.current = {
        ...irRef.current,
        scenes: [irRef.current.scenes[0], { ...irRef.current.scenes[1], headline: 'Core v2' } as CinematicSceneIR['scenes'][number], irRef.current.scenes[2]],
      };
      saveVideoProject(pid, irRef.current, { baseDir: tmpRoot });
      recordProjectRevision(pid, irRef.current, 'Edit scene-b', { baseDir: tmpRoot });
      const patched = await runMotionStudioJob(req, { deps });
      expect(renderSceneSegment).toHaveBeenCalledTimes(1);
      if (patched.ok) { expect(patched.cacheHits).toBe(2); expect(patched.cacheMisses).toBe(1); }

      // 3. Undo -> 3 cache hits, 0 renders!
      renderSceneSegment.mockClear();
      const undone = undoProjectRevision(pid, { baseDir: tmpRoot });
      expect(undone.ok).toBe(true);
      if (undone.ok) irRef.current = undone.ir;
      const afterUndo = await runMotionStudioJob(req, { deps });
      expect(renderSceneSegment).toHaveBeenCalledTimes(0);
      if (afterUndo.ok) { expect(afterUndo.cacheHits).toBe(3); expect(afterUndo.cacheMisses).toBe(0); }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });
});
