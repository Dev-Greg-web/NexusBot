import type { AuthBarrierKind } from '../../browser/chromeAuthBarrier.ts';
import type { MotionAspectRatio } from '../../motion-studio/motionTypes.ts';
import type { VideoStylePresetId } from '../../motion-studio/videoStylePresets.ts';

export type StudioEngineMode = 'local_remotion' | 'gemini_web_pro';
export type GeminiMusicMode = 'lyria_web' | 'music_library' | 'custom_upload' | 'custom_file' | 'none';
export type GeminiCtaType = 'AUTO' | 'DEMO' | 'FEEDBACK' | 'CONTRIBUTORS';
export type GeminiCaptionStyle = 'kinetic_center' | 'bottom_ass' | 'ass_srt';
export type GeminiLang = 'EN' | 'PL';
export type GeminiDurationSec = number;
export type GeminiBackgroundMode = 'dynamic_contrast' | 'solid_dark' | 'solid_light' | 'gradient_shader';
export type GeminiPacing = 'calm' | 'balanced' | 'viral' | 'hyper_cut';
export type GeminiThreeDLevel = 'off' | 'subtle' | 'full';
export type GeminiQualityPreset = 'preview_540p_30' | 'fullhd_1080p_30' | 'fullhd_1080p_60' | 'uhd_1440p_4k';
export type GeminiSfxIntensity = 'subtle' | 'punchy';

export type GeminiWorkflowStage =
  | 'idle'
  | 'awaiting_human_auth'
  | 'step_1_concept'
  | 'step_2_lyria_music'
  | 'step_3_task_render'
  | 'completed'
  | 'failed';

export interface GeminiSocialCaptions {
  youtube?: string;
  tiktok?: string;
  instagram?: string;
}

export interface GeminiStudioConfig {
  source: 'plan_90' | 'custom';
  day?: number;
  dayType?: string;
  topic: string;
  cta: GeminiCtaType;
  captions: boolean;
  captionStyle: GeminiCaptionStyle;
  voiceover: boolean;
  voiceoverLang: GeminiLang;
  musicMode: GeminiMusicMode;
  customMusicPath?: string;
  sfx: boolean;
  sfxIntensity?: GeminiSfxIntensity;
  aspect: MotionAspectRatio;
  durationSec: GeminiDurationSec;
  language: GeminiLang;
  stylePresetId?: VideoStylePresetId;
  customStyle?: string;
  referenceFilePath?: string;
  quality?: GeminiQualityPreset;
  backgroundMode?: GeminiBackgroundMode;
  pacing?: GeminiPacing;
  threeDLevel?: GeminiThreeDLevel;
  autoDeleteChat?: boolean;
  autoDeleteBothChats?: boolean;
}

export type GeminiAuthKind = AuthBarrierKind | 'vpn_or_task_required';

export interface GeminiWorkflowAuthState {
  kind: GeminiAuthKind;
  reason: string;
  url: string;
  targetId?: string;
}

export interface GeminiWorkflowQualitySummary {
  passed: boolean;
  issues: string[];
  warnings: string[];
}

export interface GeminiWorkflowState {
  projectId: string;
  stage: GeminiWorkflowStage;
  config: GeminiStudioConfig;
  taskTargetId?: string;
  chat1TargetId?: string;
  lyriaTargetId?: string;
  promptbookChatUrl?: string;
  taskChatUrl?: string;
  autoReadFailed?: boolean;
  taskModeAvailable?: boolean;
  skillText?: string;
  awaitingUserAction: boolean;
  fallbackMessage?: string;
  authState?: GeminiWorkflowAuthState;
  generatedSkillPrompt?: string;
  musicPrompt?: string;
  sceneConcept?: string;
  voiceoverScript?: string;
  voiceoverPath?: string;
  voiceoverError?: string;
  musicPath?: string;
  step3Prompt?: string;
  promptbookAssetId?: string;
  promptbookPath?: string;
  promptbookMarkdown?: string;
  promptbookUrl?: string;
  promptbookPreviewUrl?: string;
  promptbookDownloadUrl?: string;
  promptbookSource?: 'gemini_md' | 'gemini_pdf' | 'local_fallback';
  promptbookError?: string;
  rawVideoPath?: string;
  finalVideoPath?: string;
  mediaAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  socialCaptions?: GeminiSocialCaptions;
  qualityReport?: GeminiWorkflowQualitySummary;
  chatDeleted?: boolean;
  chat1Deleted?: boolean;
  lyriaChatDeleted?: boolean;
  chat2Deleted?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export class CloudUnavailableError extends Error {
  readonly code = 'unavailable_in_cloud';
  readonly status = 503;

  constructor(message = 'Gemini Pro Web Video Studio jest niedostępne w trybie chmurowym. Uruchom lokalnie (Windows).') {
    super(message);
    this.name = 'CloudUnavailableError';
  }
}
