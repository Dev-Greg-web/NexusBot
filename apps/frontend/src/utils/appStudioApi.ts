import { apiFetch } from './apiClient';

export interface AppStudioTemplateMeta {
  id: 'calculator' | 'quiz' | 'game2d' | 'scene3d' | 'dashboard';
  name: string;
  description: string;
  category: string;
}

export interface AppStudioVersion {
  version: number;
  prompt: string;
  html: string;
  createdAt: string;
}

export interface AppStudioProject {
  id: string;
  title: string;
  templateId: string;
  currentVersion: number;
  versions: AppStudioVersion[];
  createdAt: string;
  updatedAt: string;
}

export async function fetchAppStudioTemplates(): Promise<AppStudioTemplateMeta[]> {
  const res = await apiFetch('/api/app-studio/templates');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { templates: AppStudioTemplateMeta[] }).templates ?? [];
}

export async function fetchAppStudioProjects(): Promise<AppStudioProject[]> {
  const res = await apiFetch('/api/app-studio/projects');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { projects: AppStudioProject[] }).projects ?? [];
}

export async function createAppStudioProjectApi(payload: { title?: string; templateId: string }): Promise<AppStudioProject> {
  const res = await apiFetch('/api/app-studio/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { project?: AppStudioProject; error?: string };
  if (!res.ok || !data.project) throw new Error(data.error || `HTTP ${res.status}`);
  return data.project;
}

export async function iterateAppStudioProjectApi(id: string, prompt: string): Promise<AppStudioProject> {
  const res = await apiFetch(`/api/app-studio/projects/${encodeURIComponent(id)}/iterate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  const data = (await res.json().catch(() => ({}))) as { project?: AppStudioProject; error?: string };
  if (!res.ok || !data.project) throw new Error(data.error || `HTTP ${res.status}`);
  return data.project;
}

export async function restoreAppStudioVersionApi(id: string, version: number): Promise<AppStudioProject> {
  const res = await apiFetch(`/api/app-studio/projects/${encodeURIComponent(id)}/restore/${version}`, { method: 'POST' });
  const data = (await res.json().catch(() => ({}))) as { project?: AppStudioProject; error?: string };
  if (!res.ok || !data.project) throw new Error(data.error || `HTTP ${res.status}`);
  return data.project;
}

export async function saveAppStudioToVaultApi(id: string): Promise<void> {
  const res = await apiFetch(`/api/app-studio/projects/${encodeURIComponent(id)}/save-vault`, { method: 'POST' });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
}

export async function deleteAppStudioProjectApi(id: string): Promise<void> {
  await apiFetch(`/api/app-studio/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
