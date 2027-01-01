import { apiFetch } from './apiClient';

export type MotionAspectRatio = '9:16' | '16:9' | '1:1';
export type MotionDurationSec = 6 | 10 | 12 | 15 | 30;
export type MotionFps = 30 | 60;
export type MotionQualityProfile = 'preview_540p' | 'standard_1080p' | 'high_1440p' | 'ultra_4k';
export type MotionEffort = 'low' | 'medium' | 'high';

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

export interface MotionGeneratePayload {
  prompt: string;
  aspectRatio: MotionAspectRatio;
  durationSec: MotionDurationSec;
  fps: MotionFps;
  profile?: MotionQualityProfile;
  enableSfx: boolean;
  provider?: string;
  modelId?: string;
  effort?: MotionEffort;
  maxVisionIterations?: number;
  projectId?: string;
  segmented?: boolean;
  musicPath?: string;
}

export interface MotionGenerateResult {
  ok: boolean;
  status?: 'unavailable_in_cloud';
  jobId?: string;
  title?: string;
  mediaAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  modelId?: string;
  effort?: string;
  stylePreset?: string;
  profile?: MotionQualityProfile;
  visionIterations?: number;
  compileAttempts?: number;
  sfxCount?: number;
  cacheHits?: number;
  cacheMisses?: number;
  renderedSceneIds?: string[];
  projectId?: string;
  qualityReport?: { passed: boolean; issues: string[]; warnings: string[] };
  error?: string;
}

export interface MotionJobSnapshot {
  id: string;
  prompt: string;
  stage: MotionJobStage;
  detail: string;
  visionIteration: number;
  maxVisionIterations: number;
  compileAttempt: number;
  modelId: string;
  effort: string;
  createdAt: string;
  updatedAt: string;
  result?: MotionGenerateResult;
  error?: string;
}

export const MOTION_STAGE_LABELS: Record<MotionJobStage, string> = {
  planning_storyboard: 'AI Director: tworzę Scene IR (JSON)…',
  writing_scene: 'Przygotowuję ujęcia MapLibre 3D + Motion Blur…',
  compiling: 'Pakuję kompozycję Remotion…',
  rendering_frames: 'Renderuję klatki podglądu PNG…',
  vision_audit: 'Weryfikuję jakość klatek…',
  fixing_scene: 'Poprawiam Scene IR…',
  rendering_mp4: 'Finalny render MP4 z SFX…',
  done: 'Gotowe w Media Vault',
  failed: 'Błąd generowania',
};

export const MOTION_PIPELINE_ORDER: MotionJobStage[] = [
  'planning_storyboard',
  'writing_scene',
  'compiling',
  'rendering_frames',
  'rendering_mp4',
  'done',
];

export async function startMotionStudioStreamApi(
  payload: MotionGeneratePayload,
  onUpdate: (snapshot: MotionJobSnapshot) => void,
  signal?: AbortSignal,
): Promise<MotionGenerateResult> {
  const res = await apiFetch('/api/motion/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ ...payload, stream: true }),
    signal,
  });

  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('text/event-stream') || !res.body) {
    const data = (await res.json().catch(() => ({}))) as MotionGenerateResult;
    return data.ok !== undefined ? data : { ok: false, error: `HTTP ${res.status}: Błąd uruchamiania Motion Studio.` };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalResult: MotionGenerateResult | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split('\n\n');
    buf = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const evLine = chunk.match(/^event:\s*(.+)$/m);
      const dataLine = chunk.match(/^data:\s*(.+)$/m);
      if (!evLine || !dataLine) continue;
      const evName = evLine[1].trim();
      try {
        const parsed = JSON.parse(dataLine[1]) as Record<string, unknown>;
        if (evName === 'job' || evName === 'stage') {
          onUpdate(parsed as unknown as MotionJobSnapshot);
        } else if (evName === 'result') {
          finalResult = parsed as unknown as MotionGenerateResult;
        }
      } catch {
        // Ignore malformed SSE event
      }
    }
  }
  return finalResult ?? { ok: false, error: 'Połączenie z Motion Studio zostało przerwane.' };
}

export async function getMotionJobStatusApi(jobId: string): Promise<MotionJobSnapshot | null> {
  const res = await apiFetch(`/api/motion/status/${encodeURIComponent(jobId)}`, { method: 'GET' });
  if (!res.ok) return null;
  const data = (await res.json()) as { job?: MotionJobSnapshot };
  return data.job ?? null;
}

export async function cancelMotionJobApi(jobId: string): Promise<boolean> {
  const res = await apiFetch(`/api/motion/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' });
  return res.ok;
}
