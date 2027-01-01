import { apiFetch } from './apiClient';
import type { MotionAspectRatio, MotionFps, MotionQualityProfile } from './motionStudioApi';

export interface MotionProjectSummary {
  projectId: string;
  filePath: string;
  title: string;
  sceneCount: number;
  durationSec: number;
  aspect: string;
  profile: string;
  updatedAt: string;
  lastRenderAssetId?: string;
  previewUrl?: string;
}

export interface MotionSceneItem {
  id?: string;
  type: 'map_3d_flyover' | 'app_showcase_3d' | 'kinetic_title' | 'progress_reveal' | 'three_d_scene' | 'shader_backdrop';
  durationWeight?: number;
  durationFrames?: number;
  headline?: string;
  subheadline?: string;
  label?: string;
  subtitle?: string;
  doneText?: string;
  cameraPreset?: 'orbit' | 'dolly_in' | 'tracking' | 'tilt_reveal';
  stagePreset?: 'glass_monoliths' | 'orbital_rings' | 'cyber_prism';
  preset?: 'aurora_nebula' | 'neon_grid' | 'liquid_gradient' | 'film_grain_glow';
  [key: string]: unknown;
}

export interface MotionProjectIR {
  schemaVersion?: 1 | 2;
  projectId?: string;
  styleProfileRef?: string;
  project: {
    title: string;
    durationSec: number;
    fps: MotionFps;
    aspect: MotionAspectRatio;
    profile: MotionQualityProfile;
  };
  style: {
    preset: string;
    primaryColor: string;
    accentColor: string;
    bgColor: string;
    fontFamily: string;
  };
  scenes: MotionSceneItem[];
  transitions: string[];
  sfx: Array<{ timeSec: number; type: string; volume: number }>;
  audioTracks?: Array<{ id: string; kind: 'sfx' | 'music' | 'voiceover'; relativePath?: string; volume?: number }>;
}

export interface MotionRevisionReceipt {
  rev: number;
  timestamp: string;
  summary: string;
  changedSceneIds: string[];
}

export interface MotionStyleProfile {
  projectId: string;
  palette: { bg: string; primary: string; secondary: string; accent: string; text: string };
  typography: { headingStyle: string; weight: string; tracking: string };
  cutRhythmSec: number;
  cameraEnergy: 'calm' | 'dynamic' | 'aggressive';
  lightingStyle: string;
  transitionPreference: string[];
  compositionDensity: 'minimal' | 'balanced' | 'dense';
  visualNotes: string;
  audioEnergyLufs?: number;
  analyzedAt: string;
}

export interface MotionProjectDetailResponse {
  ok: boolean;
  status?: 'unavailable_in_cloud';
  projectId?: string;
  project?: MotionProjectIR;
  revisions?: MotionRevisionReceipt[];
  lastRenderAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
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

export async function listMotionProjectsApi(): Promise<{ ok: boolean; projects: MotionProjectSummary[]; status?: string; error?: string }> {
  const res = await apiFetch('/api/motion/projects', { method: 'GET' });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; projects?: MotionProjectSummary[]; status?: string; error?: string };
  return { ok: Boolean(data.ok), projects: data.projects ?? [], status: data.status, error: data.error };
}

export async function getMotionProjectApi(projectId: string): Promise<MotionProjectDetailResponse> {
  const res = await apiFetch(`/api/motion/projects/${encodeURIComponent(projectId)}`, { method: 'GET' });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as MotionProjectDetailResponse;
}

export async function patchMotionSceneApi(
  projectId: string,
  sceneId: string,
  payload: { scene?: Partial<MotionSceneItem>; summary?: string; rerender?: boolean },
): Promise<{ ok: boolean; status?: string; project?: MotionProjectIR; revision?: MotionRevisionReceipt; jobId?: string; error?: string }> {
  const res = await apiFetch(
    `/api/motion/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
  );
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean; status?: string; project?: MotionProjectIR; revision?: MotionRevisionReceipt; jobId?: string; error?: string;
  };
}

export async function undoMotionProjectApi(
  projectId: string,
  rerender = false,
): Promise<{ ok: boolean; status?: string; undoneRev?: number; restoredRev?: number; project?: MotionProjectIR; jobId?: string; error?: string }> {
  const res = await apiFetch(`/api/motion/projects/${encodeURIComponent(projectId)}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rerender }),
  });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean; status?: string; undoneRev?: number; restoredRev?: number; project?: MotionProjectIR; jobId?: string; error?: string;
  };
}

export async function uploadMotionProjectFileApi(
  projectId: string,
  kind: 'reference' | 'music',
  file: File,
): Promise<{ ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string }> {
  const dataBase64 = await fileToBase64(file);
  const res = await apiFetch(`/api/motion/projects/${encodeURIComponent(projectId)}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, fileName: file.name, dataBase64 }),
  });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean; status?: string; filePath?: string; fileName?: string; error?: string;
  };
}

export async function deleteMotionProjectApi(
  projectId: string,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  const res = await apiFetch(`/api/motion/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok: boolean; status?: string; error?: string };
}

export async function analyzeMotionReferenceApi(
  projectId: string,
  referencePaths: string[],
): Promise<{ ok: boolean; status?: string; styleProfile?: MotionStyleProfile; error?: string }> {
  const res = await apiFetch(`/api/motion/projects/${encodeURIComponent(projectId)}/analyze-reference`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ referencePaths }),
  });
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean; status?: string; styleProfile?: MotionStyleProfile; error?: string;
  };
}
