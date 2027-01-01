import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  listProjectRevisions,
  recordProjectRevision,
  undoProjectRevision,
} from '../../modules/motion-studio/projectRevisions.ts';
import { loadVideoProject, saveVideoProject } from '../../modules/motion-studio/projectStore.ts';
import type { RendererAdapter, RendererPreparedBundle } from '../../modules/motion-studio/rendererAdapter.ts';
import { runMotionStudioJob } from '../../modules/motion-studio/motionStudioRunner.ts';
import {
  computeSceneCacheKey,
  computeTransitionCacheKey,
} from '../../modules/motion-studio/sceneCache.ts';
import type { CinematicSceneIR } from '../../modules/motion-studio/sceneIrSchema.ts';
import type { MotionGenerateRequest } from '../../modules/motion-studio/motionTypes.ts';

function makeThreeSceneProject(): CinematicSceneIR {
  return {
    schemaVersion: 2,
    projectId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    assets: [
      { id: 'img-1', kind: 'image', relativePath: 'media/bg.png', sha256: '1'.repeat(64) },
    ],
    project: { title: 'Phase 1 Cache Reel', durationSec: 12, fps: 30, aspect: '16:9', profile: 'high_1440p' },
    style: { preset: 'cyber_cyan', primaryColor: '#00F0FF', accentColor: '#7C3AED', bgColor: '#050814', fontFamily: 'Inter' },
    scenes: [
      {
        id: 'scene-1', seed: 1, durationFrames: 120, type: 'kinetic_title',
        headline: 'Intro', backgroundStyle: 'aurora',
        layers: [{ id: 'l1', kind: 'media', assetId: 'img-1', x: 0, y: 0, z: 0, scale: 1, rotateX: 0, rotateY: 0, rotateZ: 0, opacity: 1, keyframes: [] }],
      },
      {
        id: 'scene-2', seed: 2, durationFrames: 120, type: 'kinetic_title',
        headline: 'Middle v1', backgroundStyle: 'mesh',
      },
      {
        id: 'scene-3', seed: 3, durationFrames: 120, type: 'progress_reveal',
        label: 'Export', fromPct: 0, toPct: 100, doneText: 'Ready.',
      },
    ],
    transitions: ['zoom_blur', 'whip_pan'],
    sfx: [],
  };
}

function makeFakeBundle(tmpDir: string, ir: CinematicSceneIR): RendererPreparedBundle {
  const outDir = path.join(tmpDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  return {
    bundleDir: path.join(tmpDir, '.bundle'),
    project: ir,
    workspace: {
      jobId: 'ms_p1', jobDir: tmpDir, sceneFile: path.join(tmpDir, 'sceneIr.json'),
      entryFile: path.join(tmpDir, 'entry.tsx'), tsconfigFile: path.join(tmpDir, 'tsconfig.json'),
      bundleDir: path.join(tmpDir, '.bundle'), outputDir: outDir,
      width: 2560, height: 1440, fps: 30, durationSec: 12, totalFrames: 360,
    },
  };
}

function createMockAdapter(tmpDir: string, irRef: { current: CinematicSceneIR }) {
  const renderSceneSegment = vi.fn(async (_bundle: RendererPreparedBundle, _sceneId: string, _range: { startFrame: number; endFrame: number }, outPath: string) => {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.alloc(512, 7));
    return { ok: true, outPath };
  });
  const concatSegments = vi.fn(async (_segs: string[], _audio: string | null, outPath: string) => {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.alloc(1024, 9));
    return { ok: true };
  });
  const adapter: RendererAdapter = {
    id: 'remotion',
    prepare: vi.fn(async () => makeFakeBundle(tmpDir, irRef.current)),
    compile: vi.fn(async () => ({ ok: true, bundleDir: path.join(tmpDir, '.bundle') })),
    renderStill: vi.fn(async (_b, frame, outPath) => ({ frameIndex: frame, timeSec: frame / 30, path: outPath, base64: 'AA==' })),
    renderPreviewFrames: vi.fn(async () => []),
    renderSceneSegment,
    renderFull: vi.fn(async () => ({ ok: true })),
    concatSegments,
    cleanup: vi.fn(),
  };
  return { adapter, renderSceneSegment, concatSegments };
}

describe('NEXUS Motion Studio Phase 1', () => {
  afterEach(() => {
    killSwitch.release();
  });

  it('computeSceneCacheKey invalidates only changed dependencies and preserves unchanged scenes', () => {
    const base = makeThreeSceneProject();
    const profile = { width: 2560, height: 1440, fps: 30, codec: 'h264' };
    const k1 = computeSceneCacheKey({ scene: base.scenes[0], sceneIndex: 0, project: base, renderProfile: profile });
    const k2 = computeSceneCacheKey({ scene: base.scenes[1], sceneIndex: 1, project: base, renderProfile: profile });
    const k3 = computeSceneCacheKey({ scene: base.scenes[2], sceneIndex: 2, project: base, renderProfile: profile });

    const editedScene2: CinematicSceneIR = {
      ...base,
      scenes: [
        base.scenes[0],
        { ...base.scenes[1], headline: 'Middle v2' } as CinematicSceneIR['scenes'][number],
        base.scenes[2],
      ],
    };
    expect(computeSceneCacheKey({ scene: editedScene2.scenes[0], sceneIndex: 0, project: editedScene2, renderProfile: profile })).toBe(k1);
    expect(computeSceneCacheKey({ scene: editedScene2.scenes[1], sceneIndex: 1, project: editedScene2, renderProfile: profile })).not.toBe(k2);
    expect(computeSceneCacheKey({ scene: editedScene2.scenes[2], sceneIndex: 2, project: editedScene2, renderProfile: profile })).toBe(k3);

    const changedAsset: CinematicSceneIR = {
      ...base,
      assets: [{ ...base.assets![0], sha256: '2'.repeat(64) }],
    };
    expect(computeSceneCacheKey({ scene: changedAsset.scenes[0], sceneIndex: 0, project: changedAsset, renderProfile: profile })).not.toBe(k1);
    expect(computeSceneCacheKey({ scene: base.scenes[0], sceneIndex: 0, project: base, renderProfile: { ...profile, fps: 60 } })).not.toBe(k1);
    expect(computeSceneCacheKey({ scene: base.scenes[0], sceneIndex: 0, project: base, renderProfile: profile, compilerVersion: 'remotion-bridge-v2' })).not.toBe(k1);

    const txA = computeTransitionCacheKey({ tailKeyA: k1, headKeyB: k2, transitionType: 'zoom_blur', renderProfile: profile });
    const txB = computeTransitionCacheKey({ tailKeyA: k1, headKeyB: k2, transitionType: 'whip_pan', renderProfile: profile });
    expect(txA).not.toBe(txB);
  });

  it('re-renders only scene-2 on edit (scenes 1 and 3 are cache HIT)', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p1-cache-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p1-ws-'));
    try {
      const irRef = { current: makeThreeSceneProject() };
      const { adapter, renderSceneSegment, concatSegments } = createMockAdapter(wsDir, irRef);
      const req: MotionGenerateRequest = {
        prompt: 'Render 3 scenes', aspectRatio: '16:9', durationSec: 12, fps: 30,
        profile: 'high_1440p', enableSfx: false, projectId: irRef.current.projectId, segmented: true,
      };
      const commonDeps = {
        isCloud: () => false,
        projectsBaseDir: tmpRoot,
        rendererAdapter: adapter,
        directSceneIr: async () => ({ ir: irRef.current, provider: 'gemini' as const, modelId: 'gemini-4-neon', repairAttempts: 0 }),
        qualityGate: async () => ({
          passed: true, issues: [], warnings: [], blackSegments: [], freezeSegments: [], silenceSegments: [],
          probe: {
            path: path.join(wsDir, 'out.mp4'), exists: true, sizeBytes: 1024, durationSec: 12,
            width: 2560, height: 1440, fps: 30, videoCodec: 'h264', audioCodec: null, hasVideo: true, hasAudio: false, bitrate: 1000,
          },
        }),
        saveToVault: async () => ({
          id: 'med-p1', filePath: path.join(wsDir, 'vault.mp4'), previewUrl: '/api/media/med-p1/preview', downloadUrl: '/api/media/med-p1/download',
        }),
      };

      const first = await runMotionStudioJob(req, { deps: commonDeps });
      expect(first.ok).toBe(true);
      expect(renderSceneSegment).toHaveBeenCalledTimes(3);
      if (first.ok) {
        expect(first.cacheHits).toBe(0);
        expect(first.cacheMisses).toBe(3);
      }

      renderSceneSegment.mockClear();
      irRef.current = {
        ...irRef.current,
        scenes: [
          irRef.current.scenes[0],
          { ...irRef.current.scenes[1], headline: 'Middle v2' } as CinematicSceneIR['scenes'][number],
          irRef.current.scenes[2],
        ],
      };

      const second = await runMotionStudioJob(req, { deps: commonDeps });
      expect(second.ok).toBe(true);
      expect(renderSceneSegment).toHaveBeenCalledTimes(1);
      expect(renderSceneSegment.mock.calls[0][1]).toBe('scene-2');
      expect(concatSegments).toHaveBeenCalledTimes(2);
      if (second.ok) {
        expect(second.cacheHits).toBe(2);
        expect(second.cacheMisses).toBe(1);
        expect(second.renderedSceneIds).toEqual(['scene-2']);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  it('projectRevisions records changedSceneIds and undoProjectRevision restores previous IR', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p1-rev-'));
    try {
      const ir1 = makeThreeSceneProject();
      const pid = ir1.projectId!;
      saveVideoProject(pid, ir1, { baseDir: tmpRoot });
      const rev1 = recordProjectRevision(pid, ir1, 'Initial draft', { baseDir: tmpRoot });
      expect(rev1.receipt.rev).toBe(1);
      expect(rev1.receipt.changedSceneIds).toEqual(['scene-1', 'scene-2', 'scene-3']);

      const ir2: CinematicSceneIR = {
        ...ir1,
        scenes: [
          ir1.scenes[0],
          { ...ir1.scenes[1], headline: 'Edited Middle' } as CinematicSceneIR['scenes'][number],
          ir1.scenes[2],
        ],
      };
      saveVideoProject(pid, ir2, { baseDir: tmpRoot });
      const rev2 = recordProjectRevision(pid, ir2, 'Edit middle headline', { baseDir: tmpRoot });
      expect(rev2.receipt.rev).toBe(2);
      expect(rev2.receipt.changedSceneIds).toEqual(['scene-2']);
      expect(listProjectRevisions(pid, { baseDir: tmpRoot })).toHaveLength(2);

      const undone = undoProjectRevision(pid, { baseDir: tmpRoot });
      expect(undone.ok).toBe(true);
      if (undone.ok) {
        expect(undone.undoneRev).toBe(2);
        expect(undone.restoredRev).toBe(1);
        expect((undone.ir.scenes[1] as { headline: string }).headline).toBe('Middle v1');
      }
      const persisted = loadVideoProject(pid, { baseDir: tmpRoot });
      expect((persisted?.scenes[1] as { headline: string }).headline).toBe('Middle v1');
      expect(listProjectRevisions(pid, { baseDir: tmpRoot })).toHaveLength(1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('aborts segmented rendering cleanly on AbortSignal and Emergency Stop', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p1-stop-'));
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p1-stop-ws-'));
    try {
      const irRef = { current: makeThreeSceneProject() };
      const controller = new AbortController();
      const { adapter } = createMockAdapter(wsDir, irRef);
      adapter.renderSceneSegment = vi.fn(async (_b, sceneId) => {
        const segPath = path.join(wsDir, `${sceneId}.mp4`);
        fs.writeFileSync(segPath, Buffer.alloc(64, 1));
        if (sceneId === 'scene-1') controller.abort();
        return { ok: true, outPath: segPath };
      });
      const baseDeps = {
        isCloud: () => false,
        projectsBaseDir: tmpRoot,
        rendererAdapter: adapter,
        directSceneIr: async () => ({ ir: irRef.current, provider: 'gemini' as const, modelId: 'gemini-4-neon', repairAttempts: 0 }),
      };
      const req: MotionGenerateRequest = {
        prompt: 'Cancel test', aspectRatio: '16:9', durationSec: 12, fps: 30,
        profile: 'high_1440p', enableSfx: false, projectId: irRef.current.projectId, segmented: true,
      };

      const abortedRes = await runMotionStudioJob(req, { signal: controller.signal, deps: baseDeps });
      expect(abortedRes.ok).toBe(false);
      expect(adapter.concatSegments).not.toHaveBeenCalled();

      killSwitch.activate('test emergency stop');
      const stoppedRes = await runMotionStudioJob(req, { deps: baseDeps });
      expect(stoppedRes.ok).toBe(false);
      if (!stoppedRes.ok) {
        expect(stoppedRes.error).toMatch(/Emergency Stop/i);
      }
    } finally {
      killSwitch.release();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });
});
