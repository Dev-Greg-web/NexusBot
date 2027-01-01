import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import type { MediaProbeResult } from '../media/video/mediaProbe.ts';
import type { SavedVideoProject } from './projectStore.ts';
import type { RendererAdapter } from './rendererAdapter.ts';
import { resolveProfileDimensions, type CinematicSceneIR, type MotionQualityProfile } from './sceneIrSchema.ts';
import type { QualityReport, VideoQualityGateOptions } from './videoQualityGate.ts';

export type MotionAspectRatio = '9:16' | '16:9' | '1:1';
export type MotionDurationSec = number;
export type MotionFps = 30 | 60;
export type MotionSfxType = 'whoosh' | 'pop' | 'tick' | 'click' | 'riser' | 'impact';
export type { MotionQualityProfile, CinematicSceneIR };

export type MotionJobStage =
  | 'planning_storyboard'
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
export const DEFAULT_MOTION_EFFORT: ReasoningEffort = 'medium';
export const DEFAULT_MOTION_PROFILE: MotionQualityProfile = 'standard_1080p';

export const VALID_ASPECT_RATIOS: readonly MotionAspectRatio[] = ['9:16', '16:9', '1:1'];
export const VALID_DURATIONS: readonly number[] = [6, 10, 12, 15, 30];
export const VALID_FPS: readonly MotionFps[] = [30, 60];
export const VALID_QUALITY_PROFILES: readonly MotionQualityProfile[] = [
  'preview_540p',
  'standard_1080p',
  'high_1440p',
  'ultra_4k',
];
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
  profile?: MotionQualityProfile;
  enableSfx: boolean;
  provider?: ProviderId;
  modelId?: string;
  effort?: ReasoningEffort;
  maxVisionIterations?: number;
  projectId?: string;
  segmented?: boolean;
  musicPath?: string;
  stylePresetId?: string;
  customStyle?: string;
  backgroundMode?: string;
  pacing?: string;
  threeDLevel?: string;
}

export interface MotionStoryboardScene {
  id: number;
  startSec: number;
  endSec: number;
  visualGoal: string;
  camera3d: string;
  motion: string;
  keyElements: string[];
  onScreenText: string;
}

export interface MotionStoryboard {
  title: string;
  palette: string[];
  scenes: MotionStoryboardScene[];
  modelId: string;
  provider: ProviderId;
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
  topicMatches?: boolean;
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
      projectId?: string;
      projectFilePath?: string;
      title: string;
      filePath: string;
      mediaAssetId: string;
      previewUrl: string;
      downloadUrl: string;
      modelId: string;
      effort: ReasoningEffort;
      stylePreset?: string;
      profile?: MotionQualityProfile;
      visionIterations: number;
      compileAttempts: number;
      sfxCount: number;
      probe: MediaProbeResult;
      qualityReport?: QualityReport;
      cacheHits?: number;
      cacheMisses?: number;
      renderedSceneIds?: string[];
      warning?: string;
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
  directSceneIr?: (
    req: MotionGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<{ ir: CinematicSceneIR; provider: ProviderId; modelId: string; repairAttempts: number }>;
  prepareCinematicWorkspace?: (
    jobId: string,
    ir: CinematicSceneIR,
    req: MotionGenerateRequest,
  ) => MotionWorkspaceHandle;
  planStoryboard?: (req: MotionGenerateRequest, signal?: AbortSignal) => Promise<MotionStoryboard>;
  generateScene?: (
    req: MotionGenerateRequest,
    signal?: AbortSignal,
    storyboard?: MotionStoryboard,
  ) => Promise<MotionScenePayload>;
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
    storyboard?: MotionStoryboard,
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
  rendererAdapter?: RendererAdapter;
  qualityGate?: (opts: VideoQualityGateOptions) => Promise<QualityReport>;
  saveProject?: (projectId: string, ir: CinematicSceneIR) => SavedVideoProject;
  projectsBaseDir?: string;
  compilerVersion?: string;
  skipRevisions?: boolean;
  saveToVault?: (input: {
    jobId: string;
    title: string;
    prompt: string;
    mp4Path: string;
    thumbnailPath?: string;
    modelId: string;
    effort?: ReasoningEffort;
    stylePreset?: string;
    profile?: MotionQualityProfile;
  }) => Promise<MotionSavedAsset>;
  cleanup?: (ws: MotionWorkspaceHandle) => void;
}

export function resolveMotionDimensions(
  aspectRatio: MotionAspectRatio,
  profile: MotionQualityProfile = DEFAULT_MOTION_PROFILE,
): { width: number; height: number } {
  return resolveProfileDimensions(aspectRatio, profile);
}
