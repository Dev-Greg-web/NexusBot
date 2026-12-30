import { apiFetch } from './apiClient.ts';

export interface WorkspaceItem {
  id: string;
  name: string;
  icon: string;
  color: string;
  defaultDir: string | null;
  defaultNotebookId: string | null;
  favoriteBotIds: string[];
  memoryTag: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = 'nexus.activeWorkspaceId';

export function loadActiveWorkspaceId(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) || 'ws-general';
  } catch {
    return 'ws-general';
  }
}

export function saveActiveWorkspaceId(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export async function listWorkspacesApi(): Promise<WorkspaceItem[]> {
  const res = await apiFetch('/api/workspaces');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { workspaces: WorkspaceItem[] };
  return data.workspaces;
}

export async function createWorkspaceApi(payload: Partial<WorkspaceItem> & { name: string }): Promise<WorkspaceItem> {
  const res = await apiFetch('/api/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { workspace: WorkspaceItem }).workspace;
}

export async function updateWorkspaceApi(id: string, patch: Partial<WorkspaceItem>): Promise<WorkspaceItem> {
  const res = await apiFetch(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { workspace: WorkspaceItem }).workspace;
}

export async function deleteWorkspaceApi(id: string): Promise<void> {
  const res = await apiFetch(`/api/workspaces/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `HTTP ${res.status}`);
  }
}
