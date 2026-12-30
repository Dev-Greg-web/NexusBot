import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import type { MediaProbeResult } from '../media/video/mediaProbe.ts';

export type MotionAspectRatio = '9:16' | '16:9' | '1:1';
export type MotionDurationSec = 6 | 10 | 15 | 30;
export type MotionFps = 30 | 60;
export type MotionSfxType = 'whoosh' | 'pop' | 'tick' | 'click' | 'riser' | 'impact';

export type MotionJobStage =
  | 'writing_scene'
  | 'compiling'
  | 'rendering_frames'
  | 'vision_audit'
  | 'fixing_scene'
  | 'rendering_mp4'
  | 'done'
  | 'failed';

export const DEFAULT_MOTION_MODEL = 'gemini-4-neon';
export const DEFAULT_MOTION_PROVIDER: ProviderId = 'gemini';
export const DEFAULT_MOTION_EFFORT: ReasoningEffort = 'high';

export const VALID_ASPECT_RATIOS: readonly MotionAspectRatio[] = ['9:16', '16:9', '1:1'];
export const VALID_DURATIONS: readonly MotionDurationSec[] = [6, 10, 15, 30];
export const VALID_FPS: readonly MotionFps[] = [30, 60];
export const VALID_SFX_TYPES: readonly MotionSfxType[] = ['whoosh', 'pop', 'tick', 'click', 'riser', 'impact'];

export interface MotionSfxCue {
  timeSec: number;
  type: MotionSfxType;
  volume: number;
}

export interface MotionGenerateRequest {
  prompt: string;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  fps: MotionFps;
  enableSfx: boolean;
  provider?: ProviderId;
  modelId?: string;
  effort?: ReasoningEffort;
  maxVisionIterations?: number;
}

export interface MotionScenePayload {
  title: string;
  code: string;
  sfx: MotionSfxCue[];
  modelId: string;
  provider: ProviderId;
}

export interface MotionPreviewFrame {
  frameIndex: number;
  timeSec: number;
  path: string;
  base64: string;
}

export interface MotionVisionAuditResult {
  approved: boolean;
  score: number;
  issues: string[];
  fixInstructions: string;
}

export interface MotionJobProgressEvent {
  stage: MotionJobStage;
  detail: string;
  visionIteration: number;
  maxVisionIterations: number;
  compileAttempt?: number;
  modelId?: string;
}

export type MotionGenerateResult =
  | {
      ok: true;
      jobId: string;
      title: string;
      filePath: string;
      mediaAssetId: string;
      previewUrl: string;
      downloadUrl: string;
      modelId: string;
      effort: ReasoningEffort;
      visionIterations: number;
      compileAttempts: number;
      sfxCount: number;
      probe: MediaProbeResult;
    }
  | {
      ok: false;
      status?: 'unavailable_in_cloud';
      error: string;
    };

export interface MotionWorkspaceHandle {
  jobId: string;
  jobDir: string;
  sceneFile: string;
  entryFile: string;
  tsconfigFile: string;
  bundleDir: string;
  outputDir: string;
  width: number;
  height: number;
  fps: MotionFps;
  durationSec: MotionDurationSec;
  totalFrames: number;
}

export interface MotionCompileResult {
  ok: boolean;
  stage?: 'tsc' | 'bundle';
  bundleDir?: string;
  error?: string;
}

export interface MotionSavedAsset {
  id: string;
  filePath: string;
  previewUrl: string;
  downloadUrl: string;
}

export interface MotionRunnerDeps {
  isCloud?: () => boolean;
  generateScene?: (req: MotionGenerateRequest, signal?: AbortSignal) => Promise<MotionScenePayload>;
  fixSceneCompile?: (
    code: string,
    compilerError: string,
    req: MotionGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<MotionScenePayload>;
  auditFrames?: (
    frames: MotionPreviewFrame[],
    req: MotionGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<MotionVisionAuditResult>;
  fixSceneVision?: (
    code: string,
    audit: MotionVisionAuditResult,
    req: MotionGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<MotionScenePayload>;
  prepareWorkspace?: (jobId: string, sceneCode: string, req: MotionGenerateRequest) => MotionWorkspaceHandle;
  updateSceneCode?: (ws: MotionWorkspaceHandle, sceneCode: string) => void;
  compileAndBundle?: (ws: MotionWorkspaceHandle, signal?: AbortSignal) => Promise<MotionCompileResult>;
  renderPreviewFrames?: (
    ws: MotionWorkspaceHandle,
    signal?: AbortSignal,
  ) => Promise<MotionPreviewFrame[]>;
  renderFinalMp4?: (
    ws: MotionWorkspaceHandle,
    rawMp4Path: string,
    signal?: AbortSignal,
  ) => Promise<{ ok: boolean; error?: string }>;
  renderSfxWav?: (
    cues: MotionSfxCue[],
    durationSec: number,
    wavPath: string,
  ) => Promise<{ wavPath: string; sizeBytes: number; cueCount: number; durationSec: number }>;
  muxVideoWithSfx?: (
    rawMp4Path: string,
    wavPath: string,
    finalMp4Path: string,
    durationSec: number,
    signal?: AbortSignal,
  ) => Promise<{ ok: boolean; error?: string }>;
  probeFile?: (filePath: string, signal?: AbortSignal) => Promise<MediaProbeResult>;
  saveToVault?: (input: {
    jobId: string;
    title: string;
    prompt: string;
    mp4Path: string;
    thumbnailPath?: string;
    modelId: string;
  }) => Promise<MotionSavedAsset>;
  cleanup?: (ws: MotionWorkspaceHandle) => void;
}

export function resolveMotionDimensions(aspectRatio: MotionAspectRatio): { width: number; height: number } {
  if (aspectRatio === '16:9') return { width: 1920, height: 1080 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}
