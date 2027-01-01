import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDirectorPrompt,
  directCinematicSceneIr,
} from '../../modules/motion-studio/motionDirector.ts';
import { loadVideoProject, saveVideoProject } from '../../modules/motion-studio/projectStore.ts';
import {
  analyzeProjectReferences,
  computeCutRhythmSec,
  loadProjectStyleProfile,
  parseEbur128IntegratedLufs,
  parseSceneCutTimestamps,
} from '../../modules/motion-studio/referenceAnalyzer.ts';
import { CinematicSceneIRSchema, type CinematicSceneIR } from '../../modules/motion-studio/sceneIrSchema.ts';
import type { ProjectStyleProfile } from '../../modules/motion-studio/styleProfileSchema.ts';
import type { MotionGenerateRequest } from '../../modules/motion-studio/motionTypes.ts';

const MIXED_V2_IR: CinematicSceneIR = {
  schemaVersion: 2,
  projectId: '22222222-3333-4444-8555-666666666666',
  project: { title: 'ThreeD + Shader Mix', durationSec: 12, fps: 30, aspect: '16:9', profile: 'standard_1080p' },
  style: { preset: 'cyber_cyan', primaryColor: '#00F0FF', accentColor: '#A78BFA', bgColor: '#050814', fontFamily: 'Inter' },
  scenes: [
    {
      id: 's1-shader',
      type: 'shader_backdrop',
      preset: 'aurora_nebula',
      headline: 'Next Wave',
      speed: 1.2,
      glowIntensity: 1.1,
    },
    {
      id: 's2-three',
      type: 'three_d_scene',
      headline: 'Spatial Glass',
      subheadline: 'Deterministic Three.js',
      stagePreset: 'orbital_rings',
      cameraPreset: 'dolly_in',
      cameraIntensity: 1.1,
      backdropPreset: 'neon_grid',
      particleCount: 56,
    },
    {
      id: 's3-progress',
      type: 'progress_reveal',
      label: 'Compile',
      fromPct: 40,
      toPct: 100,
      doneText: 'Ready.',
    },
  ],
  transitions: ['zoom_blur', 'whip_pan'],
  sfx: [],
};

const SAMPLE_STYLE_PROFILE: ProjectStyleProfile = {
  projectId: 'proj-apple-ad',
  sourceRefs: [{ fileName: 'ref.mp4', sha256: 'a'.repeat(64), kind: 'video' }],
  palette: { bg: '#050507', primary: '#F5F5F7', secondary: '#86868B', accent: '#2997FF', text: '#FFFFFF' },
  typography: { headingStyle: 'SF Pro Display', weight: 'bold', tracking: '-0.03em' },
  cutRhythmSec: 1.8,
  cameraEnergy: 'dynamic',
  lightingStyle: 'clean studio rim light',
  transitionPreference: ['cross_dissolve', 'zoom_blur'],
  compositionDensity: 'minimal',
  visualNotes: 'Apple-style minimalist dark studio lighting',
  audioEnergyLufs: -14.2,
  analyzedAt: '2026-12-31T10:00:00.000Z',
};

describe('NEXUS Motion Studio Phase 2', () => {
  it('validates three_d_scene and shader_backdrop scenes alongside existing scenes', () => {
    const parsed = CinematicSceneIRSchema.safeParse(MIXED_V2_IR);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.scenes).toHaveLength(3);
      expect(parsed.data.scenes[0].type).toBe('shader_backdrop');
      expect(parsed.data.scenes[1].type).toBe('three_d_scene');
      if (parsed.data.scenes[1].type === 'three_d_scene') {
        expect(parsed.data.scenes[1].stagePreset).toBe('orbital_rings');
        expect(parsed.data.scenes[1].cameraPreset).toBe('dolly_in');
      }
    }
  });

  it('parses FFmpeg scene cuts & audio energy and isolates styleProfile strictly per projectId', async () => {
    const cuts = parseSceneCutTimestamps('pts_time:1.5\nlavfi.scd.time:3.2\npts_time:5.8');
    expect(cuts).toEqual([1.5, 3.2, 5.8]);
    expect(computeCutRhythmSec(cuts, 8)).toBe(2);
    expect(parseEbur128IntegratedLufs('Summary:\n  I: -14.6 LUFS')).toBe(-14.6);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-p2-ref-'));
    const memDir = path.resolve(process.cwd(), 'modules', 'memory');
    const memBefore = fs.existsSync(memDir)
      ? fs.readdirSync(memDir).sort()
      : [];

    try {
      const projectId = 'proj-isolated-01';
      saveVideoProject(projectId, { ...MIXED_V2_IR, projectId: undefined }, { baseDir: tmpRoot });
      const refsDir = path.join(tmpRoot, projectId, 'refs');
      fs.mkdirSync(refsDir, { recursive: true });
      const refVideo = path.join(refsDir, 'sample_ref.mp4');
      fs.writeFileSync(refVideo, Buffer.from('fake-video-bytes'));

      const profile = await analyzeProjectReferences({
        projectId,
        referencePaths: [refVideo],
        storeOpts: { baseDir: tmpRoot },
        deps: {
          ffmpegPath: 'ffmpeg',
          probeFile: async (filePath) => ({
            path: filePath, exists: true, sizeBytes: 16, durationSec: 8,
            width: 1920, height: 1080, fps: 30, videoCodec: 'h264', audioCodec: 'aac',
            hasVideo: true, hasAudio: true, bitrate: 1000,
          }),
          runFfmpeg: async (args) => {
            const joined = args.join(' ');
            if (joined.includes('select=')) {
              return { ok: true, stdout: '', stderr: 'pts_time:2.0\npts_time:4.0\npts_time:6.0', code: 0 };
            }
            if (joined.includes('ebur128')) {
              return { ok: true, stdout: '', stderr: 'I: -15.2 LUFS', code: 0 };
            }
            return { ok: true, stdout: '', stderr: '', code: 0 };
          },
          callModel: async () => ({
            provider: 'gemini',
            modelId: 'gemini-4-neon',
            text: JSON.stringify({
              palette: { bg: '#060811', primary: '#38BDF8', secondary: '#0EA5E9', accent: '#A78BFA', text: '#F8FAFC' },
              typography: { headingStyle: 'Inter', weight: 'bold', tracking: '-0.02em' },
              cameraEnergy: 'dynamic',
              lightingStyle: 'soft neon edge light',
              transitionPreference: ['zoom_blur'],
              compositionDensity: 'balanced',
              visualNotes: 'Clean pacing',
            }),
          }),
        },
      });

      expect(profile.projectId).toBe(projectId);
      expect(profile.cutRhythmSec).toBe(2);
      expect(profile.audioEnergyLufs).toBe(-15.2);

      const loadedProfile = loadProjectStyleProfile(projectId, { baseDir: tmpRoot });
      expect(loadedProfile?.projectId).toBe(projectId);
      expect(loadVideoProject(projectId, { baseDir: tmpRoot })?.styleProfileRef).toBe('styleProfile.json');
      expect(loadProjectStyleProfile('other-project', { baseDir: tmpRoot })).toBeNull();

      // Hard assertion: global modules/memory/ untouched
      const memAfter = fs.existsSync(memDir) ? fs.readdirSync(memDir).sort() : [];
      expect(memAfter).toEqual(memBefore);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('motionDirector uses styleProfile only for the matching projectId and ignores it for another', async () => {
    const reqSame: MotionGenerateRequest = {
      prompt: 'Launch spot', aspectRatio: '16:9', durationSec: 12, fps: 30,
      profile: 'standard_1080p', enableSfx: false, projectId: 'proj-apple-ad',
    };
    const reqOther: MotionGenerateRequest = {
      ...reqSame,
      projectId: 'proj-different',
    };

    const promptSame = buildDirectorPrompt(reqSame, SAMPLE_STYLE_PROFILE);
    expect(promptSame.system).toContain('three_d_scene');
    expect(promptSame.system).toContain('shader_backdrop');
    expect(promptSame.user).toContain('PROJECT_STYLE_PROFILE');
    expect(promptSame.user).toContain('Apple-style minimalist');

    const promptOther = buildDirectorPrompt(reqOther, SAMPLE_STYLE_PROFILE);
    expect(promptOther.user).not.toContain('PROJECT_STYLE_PROFILE');
    expect(promptOther.user).not.toContain('Apple-style minimalist');

    const callModel = vi.fn(async () => ({
      text: JSON.stringify(MIXED_V2_IR),
      provider: 'gemini' as const,
      modelId: 'gemini-4-neon',
    }));
    const directed = await directCinematicSceneIr(reqSame, undefined, { callModel, styleProfile: SAMPLE_STYLE_PROFILE });
    expect(directed.ir.scenes.some((s) => s.type === 'three_d_scene')).toBe(true);
    expect(callModel.mock.calls[0][0].user).toContain('PROJECT_STYLE_PROFILE');
  });
});
