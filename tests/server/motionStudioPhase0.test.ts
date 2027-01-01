import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  parseBlackDetectOutput,
  parseFreezeDetectOutput,
  parseSilenceDetectOutput,
  type MediaProbeResult,
} from '../../modules/media/video/mediaProbe.ts';
import {
  deleteVideoProject,
  listVideoProjects,
  loadVideoProject,
  saveVideoProject,
} from '../../modules/motion-studio/projectStore.ts';
import type { RendererAdapter, RendererPreparedBundle } from '../../modules/motion-studio/rendererAdapter.ts';
import {
  CinematicSceneIRSchema,
  getProfileRenderMode,
  resolveProfileDimensions,
  type CinematicSceneIR,
} from '../../modules/motion-studio/sceneIrSchema.ts';
import { runVideoQualityGate } from '../../modules/motion-studio/videoQualityGate.ts';
import type { MotionGenerateRequest } from '../../modules/motion-studio/motionTypes.ts';

const BASE_PROBE: MediaProbeResult = {
  path: '/tmp/test.mp4',
  exists: true,
  sizeBytes: 2048,
  durationSec: 12,
  width: 1080,
  height: 1920,
  fps: 30,
  videoCodec: 'h264',
  audioCodec: 'aac',
  hasVideo: true,
  hasAudio: true,
  bitrate: 2_000_000,
};

const V1_IR = {
  project: { title: 'Legacy V1 Reel', durationSec: 12, fps: 30, aspect: '9:16', profile: 'standard_1080p' },
  style: { preset: 'maplibre_neon', primaryColor: '#38BDF8', accentColor: '#A78BFA', bgColor: '#060811', fontFamily: 'SF Pro Display' },
  scenes: [
    { type: 'map_3d_flyover', from: [21.0, 52.23], to: [21.01, 52.22], label: 'Warsaw', zoom: 14, pitch: 60, bearing: -10, pinDrop: true },
    { type: 'progress_reveal', label: 'Export', fromPct: 10, toPct: 100, doneText: 'Ready.' },
  ],
  transitions: ['zoom_blur'],
  sfx: [{ timeSec: 0.5, type: 'whoosh', volume: 0.7 }],
};

const V2_IR: CinematicSceneIR = {
  schemaVersion: 2,
  projectId: '11111111-2222-4333-8444-555555555555',
  styleProfileRef: 'profiles/neon-warsaw-v2.json',
  assets: [
    {
      id: 'asset-hero',
      kind: 'image',
      vaultAssetId: 'vault-001',
      relativePath: 'media/hero.png',
      sha256: 'a'.repeat(64),
    },
  ],
  project: { title: 'Warsaw V2 4K', durationSec: 12, fps: 30, aspect: '16:9', profile: 'ultra_4k' },
  style: { preset: 'cyber_cyan', primaryColor: '#00F0FF', accentColor: '#7C3AED', bgColor: '#050814', fontFamily: 'Inter' },
  scenes: [
    {
      id: 'scene-intro',
      seed: 42,
      durationFrames: 180,
      dependsOn: [],
      type: 'kinetic_title',
      headline: 'Warsaw 2027',
      backgroundStyle: 'aurora',
      layers: [
        {
          id: 'layer-title',
          kind: 'text',
          x: 0,
          y: -40,
          z: 10,
          scale: 1.05,
          rotateX: 4,
          rotateY: -2,
          rotateZ: 0,
          opacity: 1,
          keyframes: [
            { frame: 0, property: 'opacity', value: 0, easing: 'ease_in' },
            { frame: 20, property: 'opacity', value: 1, easing: 'spring' },
          ],
        },
      ],
    },
    {
      id: 'scene-outro',
      seed: 43,
      durationFrames: 180,
      dependsOn: ['scene-intro'],
      type: 'progress_reveal',
      label: 'Render Queue',
      fromPct: 50,
      toPct: 100,
      doneText: 'Done.',
    },
  ],
  transitions: ['whip_pan'],
  sfx: [{ timeSec: 0.2, type: 'whoosh', volume: 0.6 }],
  audioTracks: [
    { id: 'trk-sfx', kind: 'sfx', volume: 0.8, startSec: 0, cues: [{ timeSec: 0.2, type: 'whoosh', volume: 0.7 }] },
    { id: 'trk-music', kind: 'music', assetId: 'asset-hero', relativePath: 'audio/bed.mp3', volume: 0.35, startSec: 0 },
    { id: 'trk-vo', kind: 'voiceover', relativePath: 'audio/vo.wav', volume: 1, startSec: 0.5 },
  ],
};

describe('NEXUS Motion Studio Phase 0', () => {
  it('parses FFmpeg blackdetect, freezedetect and silencedetect outputs accurately', () => {
    const black = parseBlackDetectOutput('black_start:0.0 black_end:2.5 black_duration:2.5');
    expect(black).toEqual([{ start: 0, end: 2.5, duration: 2.5 }]);

    const freeze = parseFreezeDetectOutput([
      '[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 1.2',
      '[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 7.0',
      '[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 8.2',
    ].join('\n'));
    expect(freeze).toEqual([{ start: 1.2, end: 8.2, duration: 7 }]);

    const silence = parseSilenceDetectOutput([
      '[silencedetect @ 0x2] silence_start: 0.0',
      '[silencedetect @ 0x2] silence_end: 11.5 | silence_duration: 11.5',
    ].join('\n'));
    expect(silence).toEqual([{ start: 0, end: 11.5, duration: 11.5 }]);
  });

  it('videoQualityGate passes clean videos and fails black, frozen, silent or mismatched outputs', async () => {
    const clean = await runVideoQualityGate({
      filePath: '/tmp/clean.mp4',
      expectedWidth: 1080,
      expectedHeight: 1920,
      expectedFps: 30,
      expectedDurationSec: 12,
      expectAudio: true,
      deps: {
        verifyVideo: async () => ({
          verified: true,
          probe: BASE_PROBE,
          checks: [],
          isAllBlack: false,
          blackSegments: [],
          previewPaths: [],
          previewImages: [],
          issues: [],
        }),
        runFfmpeg: async () => ({ ok: true, stdout: '', stderr: '', code: 0 }),
      },
    });
    expect(clean.passed).toBe(true);
    expect(clean.issues).toEqual([]);
    expect(clean.warnings).toEqual([]);

    const bad = await runVideoQualityGate({
      filePath: '/tmp/bad.mp4',
      expectedWidth: 1080,
      expectedHeight: 1920,
      expectedFps: 30,
      expectedDurationSec: 12,
      expectAudio: true,
      deps: {
        verifyVideo: async () => ({
          verified: false,
          probe: { ...BASE_PROBE, durationSec: 10.5, fps: 24, width: 720, height: 1280 },
          checks: [],
          isAllBlack: true,
          blackSegments: [{ start: 0, end: 10.5, duration: 10.5 }],
          previewPaths: [],
          previewImages: [],
          issues: ['Rendered video is predominantly black.'],
        }),
        runFfmpeg: async (args) => {
          const joined = args.join(' ');
          if (joined.includes('freezedetect')) {
            return {
              ok: true,
              stdout: '',
              stderr: 'lavfi.freezedetect.freeze_start: 0.0\nlavfi.freezedetect.freeze_duration: 9.0\nlavfi.freezedetect.freeze_end: 9.0\n',
              code: 0,
            };
          }
          return {
            ok: true,
            stdout: '',
            stderr: 'silence_start: 0.0\nsilence_end: 10.5 | silence_duration: 10.5\n',
            code: 0,
          };
        },
      },
    });
    expect(bad.passed).toBe(false);
    expect(bad.blackSegments).toHaveLength(1);
    expect(bad.freezeSegments).toHaveLength(1);
    expect(bad.silenceSegments).toHaveLength(1);
    expect(bad.issues.some((i) => /black/i.test(i))).toBe(true);
    expect(bad.issues.some((i) => /resolution/i.test(i))).toBe(true);
    expect(bad.issues.some((i) => /FPS/i.test(i))).toBe(true);
    expect(bad.issues.some((i) => /Duration/i.test(i))).toBe(true);
    expect(bad.issues.some((i) => /Frozen/i.test(i))).toBe(true);
    expect(bad.issues.some((i) => /silent/i.test(i))).toBe(true);
  });

  it('supports mocked RendererAdapter prepare -> renderSceneSegment -> concatSegments flow', async () => {
    const calls: string[] = [];
    const req: MotionGenerateRequest = {
      prompt: 'Test segmented render',
      aspectRatio: '16:9',
      durationSec: 12,
      fps: 30,
      profile: 'high_1440p',
      enableSfx: true,
    };
    const fakeBundle: RendererPreparedBundle = {
      bundleDir: '/tmp/.bundle',
      project: V2_IR,
      workspace: {
        jobId: 'job_seg', jobDir: '/tmp/job', sceneFile: '/tmp/job/sceneIr.json',
        entryFile: '/tmp/job/entry.tsx', tsconfigFile: '/tmp/job/tsconfig.json',
        bundleDir: '/tmp/.bundle', outputDir: '/tmp/out',
        width: 2560, height: 1440, fps: 30, durationSec: 12, totalFrames: 360,
      },
    };
    const adapter: RendererAdapter = {
      id: 'remotion',
      prepare: vi.fn(async () => { calls.push('prepare'); return fakeBundle; }),
      compile: vi.fn(async () => { calls.push('compile'); return { ok: true, bundleDir: fakeBundle.bundleDir }; }),
      renderStill: vi.fn(async (_b, frame, outPath) => {
        calls.push(`still:${frame}`);
        return { frameIndex: frame, timeSec: frame / 30, path: outPath, base64: 'AA==' };
      }),
      renderSceneSegment: vi.fn(async (_b, sceneId, range, outPath) => {
        calls.push(`segment:${sceneId}:${range.startFrame}-${range.endFrame}`);
        return { ok: true, outPath };
      }),
      renderFull: vi.fn(async () => { calls.push('full'); return { ok: true }; }),
      concatSegments: vi.fn(async (segs, audio) => {
        calls.push(`concat:${segs.length}:${audio ? 'audio' : 'noaudio'}`);
        return { ok: true };
      }),
    };

    const bundle = await adapter.prepare('job_seg', V2_IR, req);
    await adapter.renderSceneSegment(bundle, 'scene-intro', { startFrame: 0, endFrame: 179 }, '/tmp/seg1.mp4');
    await adapter.renderSceneSegment(bundle, 'scene-outro', { startFrame: 180, endFrame: 359 }, '/tmp/seg2.mp4');
    await adapter.concatSegments(['/tmp/seg1.mp4', '/tmp/seg2.mp4'], '/tmp/sfx.wav', '/tmp/final.mp4');

    expect(adapter.id).toBe('remotion');
    expect(calls).toEqual([
      'prepare',
      'segment:scene-intro:0-179',
      'segment:scene-outro:180-359',
      'concat:2:audio',
    ]);
  });

  it('validates both Scene IR v1 (backward compatibility) and CinematicProjectIR v2 with 1440p/4K modes', () => {
    const v1Parsed = CinematicSceneIRSchema.safeParse(V1_IR);
    expect(v1Parsed.success).toBe(true);

    const v2Parsed = CinematicSceneIRSchema.safeParse(V2_IR);
    expect(v2Parsed.success).toBe(true);
    if (v2Parsed.success) {
      expect(v2Parsed.data.schemaVersion).toBe(2);
      expect(v2Parsed.data.projectId).toBe('11111111-2222-4333-8444-555555555555');
      expect(v2Parsed.data.scenes[0].id).toBe('scene-intro');
      expect(v2Parsed.data.scenes[0].layers?.[0].keyframes).toHaveLength(2);
      expect(v2Parsed.data.audioTracks).toHaveLength(3);
    }

    expect(resolveProfileDimensions('16:9', 'high_1440p')).toEqual({ width: 2560, height: 1440 });
    expect(resolveProfileDimensions('16:9', 'ultra_4k')).toEqual({ width: 3840, height: 2160 });
    expect(getProfileRenderMode('high_1440p')).toMatchObject({ segmented: true, concurrency: 1 });
    expect(getProfileRenderMode('ultra_4k')).toMatchObject({ segmented: true, concurrency: 1 });
  });

  it('projectStore saves, loads, lists, deletes and blocks path traversal', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-proj-store-'));
    try {
      const saved = saveVideoProject(V2_IR.projectId!, V2_IR, { baseDir: tmpRoot });
      expect(fs.existsSync(saved.filePath)).toBe(true);
      expect(saved.filePath.startsWith(tmpRoot)).toBe(true);

      const loaded = loadVideoProject(V2_IR.projectId!, { baseDir: tmpRoot });
      expect(loaded?.project.title).toBe('Warsaw V2 4K');
      expect(loaded?.audioTracks).toHaveLength(3);

      const list = listVideoProjects({ baseDir: tmpRoot });
      expect(list.map((p) => p.projectId)).toEqual([V2_IR.projectId!]);

      expect(() => saveVideoProject('../escape', V2_IR, { baseDir: tmpRoot })).toThrow();
      expect(deleteVideoProject(V2_IR.projectId!, { baseDir: tmpRoot })).toBe(true);
      expect(loadVideoProject(V2_IR.projectId!, { baseDir: tmpRoot })).toBeNull();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
