import { apiFetch } from './apiClient';

export interface MemoryRevision {
  id: string;
  memoryId: string;
  version: number;
  previousContent: string;
  newContent: string;
  changedBy: string;
  createdAt: string;
}

export interface MemoryEntry {
  id: string;
  content: string;
  enabled: boolean;
  category?: string;
  scope?: string;
  sourceAgentId?: string;
  relatedTaskId?: string;
  importance?: number;
  version?: number;
  isStale?: boolean;
  potentialContradictions?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MemoryState {
  enabled: boolean;
  entries: MemoryEntry[];
  totalChars: number;
  maxChars: number;
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchMemoryApi(): Promise<MemoryState> {
  const res = await apiFetch('/api/memory');
  return parseJson<MemoryState>(res);
}

export async function setMemoryEnabledApi(enabled: boolean): Promise<MemoryState> {
  const res = await apiFetch('/api/memory/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  return parseJson<MemoryState>(res);
}

export async function addMemoryEntryApi(
  content: string,
  meta?: { category?: string; scope?: string; importance?: number; sourceAgentId?: string; relatedTaskId?: string },
): Promise<MemoryState> {
  const res = await apiFetch('/api/memory/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, enabled: true, ...(meta ?? {}) }),
  });
  return parseJson<MemoryState>(res);
}

export async function fetchMemoryRevisionsApi(id: string): Promise<MemoryRevision[]> {
  const res = await apiFetch(`/api/memory/entries/${encodeURIComponent(id)}/revisions`);
  return (await parseJson<{ revisions: MemoryRevision[] }>(res)).revisions;
}

export async function updateMemoryEntryApi(
  id: string,
  patch: { content?: string; enabled?: boolean; category?: string; importance?: number; changedBy?: string },
): Promise<MemoryState> {
  const res = await apiFetch(`/api/memory/entries/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJson<MemoryState>(res);
}

export async function deleteMemoryEntryApi(id: string): Promise<MemoryState> {
  const res = await apiFetch(`/api/memory/entries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return parseJson<MemoryState>(res);
}

export async function clearMemoryApi(): Promise<MemoryState> {
  const res = await apiFetch('/api/memory/entries', { method: 'DELETE' });
  return parseJson<MemoryState>(res);
}
