import { apiFetch } from './apiClient';
import type { VideoStylePresetId } from '../../../../modules/motion-studio/videoStylePresets';
import type { MotionAspectRatio } from './motionStudioApi';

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

export interface ReelsPlanDay {
  day: number;
  type: string;
  cta: 'DEMO' | 'FEEDBACK' | 'CONTRIBUTORS';
  topic: string;
  done: boolean;
}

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
  authState?: { kind: string; reason: string; url: string; targetId?: string };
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
  qualityReport?: { passed: boolean; issues: string[]; warnings: string[] };
  chatDeleted?: boolean;
  chat1Deleted?: boolean;
  lyriaChatDeleted?: boolean;
  chat2Deleted?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeminiWorkflowResponse {
  ok: boolean;
  status?: 'unavailable_in_cloud';
  workflow?: GeminiWorkflowState;
  error?: string;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Nie udało się odczytać pliku.'));
    reader.readAsDataURL(file);
  });
}

export async function fetchReelsPlanApi(): Promise<{ ok: boolean; source?: string; days: ReelsPlanDay[]; status?: string; error?: string }> {
  const res = await apiFetch('/api/motion/reels-plan', { method: 'GET' });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; source?: string; days?: ReelsPlanDay[]; status?: string; error?: string };
  return { ok: Boolean(data.ok), source: data.source, days: data.days ?? [], status: data.status, error: data.error };
}

export async function toggleReelsPlanDayApi(day: number, done: boolean): Promise<{ ok: boolean; day?: ReelsPlanDay; status?: string; error?: string }> {
  const res = await apiFetch(`/api/motion/reels-plan/${day}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ done }) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok: boolean; day?: ReelsPlanDay; status?: string; error?: string };
}

export async function startGeminiWebWorkflowApi(config: GeminiStudioConfig): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch('/api/motion/gemini-web/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function resumeGeminiAuthApi(projectId: string, reload = false): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch(`/api/motion/gemini-web/${encodeURIComponent(projectId)}/resume-auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reload }),
  });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function advanceGeminiStage2Api(
  projectId: string,
  payload: { responseText?: string; musicPrompt?: string; voiceoverScript?: string; customMusicPath?: string },
): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch(`/api/motion/gemini-web/${encodeURIComponent(projectId)}/stage-2`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function advanceGeminiStage3Api(
  projectId: string,
  payload: { musicFilePath?: string; autoDetectDownload?: boolean },
): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch(`/api/motion/gemini-web/${encodeURIComponent(projectId)}/stage-3`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function finalizeGeminiWorkflowApi(
  projectId: string,
  payload: { videoFilePath?: string; autoDetectDownload?: boolean; captionsText?: string; socialCaptions?: GeminiSocialCaptions },
): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch(`/api/motion/gemini-web/${encodeURIComponent(projectId)}/finalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function uploadGeminiWorkflowFileApi(
  projectId: string,
  kind: 'music' | 'video' | 'reference',
  file: File,
): Promise<{ ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string }> {
  const dataBase64 = await fileToBase64(file);
  const res = await apiFetch(`/api/motion/gemini-web/${encodeURIComponent(projectId)}/upload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, fileName: file.name, dataBase64 }) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string };
}

export interface GeminiWorkflowSummary {
  projectId: string;
  title: string;
  day?: number;
  step: number;
  stage: GeminiWorkflowStage;
  status: 'active' | 'awaiting_user' | 'error' | 'completed';
  updatedAt: string;
  hasPromptbook: boolean;
  hasMusic: boolean;
  hasVideo: boolean;
  lastError?: string;
}

export async function listGeminiWorkflowsApi(): Promise<{ ok: boolean; workflows: GeminiWorkflowSummary[]; error?: string }> {
  const res = await apiFetch('/api/motion/gemini-web/workflows', { method: 'GET' });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; workflows?: GeminiWorkflowSummary[]; error?: string };
  return { ok: Boolean(data.ok), workflows: data.workflows ?? [], error: data.error };
}

export async function fetchGeminiWorkflowApi(projectId: string): Promise<GeminiWorkflowResponse> {
  const res = await apiFetch(`/api/motion/gemini-web/workflows/${encodeURIComponent(projectId)}`, { method: 'GET' });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as GeminiWorkflowResponse;
}

export async function deleteGeminiWorkflowApi(projectId: string): Promise<{ ok: boolean; deleted?: boolean; error?: string }> {
  const res = await apiFetch(`/api/motion/gemini-web/workflows/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok: boolean; deleted?: boolean; error?: string };
}

export async function uploadStagedGeminiFileApi(
  kind: 'music' | 'reference',
  file: File,
): Promise<{ ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string }> {
  const dataBase64 = await fileToBase64(file);
  const res = await apiFetch('/api/motion/gemini-web/upload-staged', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, fileName: file.name, dataBase64 }) });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string };
}
