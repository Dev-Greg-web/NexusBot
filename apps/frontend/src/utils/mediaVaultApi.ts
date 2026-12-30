import { apiFetch } from './apiClient.ts';

export type MediaKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'presentation'
  | 'archive'
  | 'other';

export type MediaSortMode = 'newest' | 'oldest' | 'largest' | 'unused';
export type QuotaThreshold = 'ok' | 'warn_75' | 'critical_90' | 'blocked_98';

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string;
  thumbnailPath?: string;
  storageProvider: 'local' | 'supabase' | 'r2';
  pinned: boolean;
  prompt?: string;
  provider?: string;
  agentId?: string;
  taskId?: string;
  lastAccessedAt?: string;
  createdAt: string;
}

export interface StorageQuotaSnapshot {
  quotaBytes: number;
  usedBytes: number;
  usedPercent: number;
  threshold: QuotaThreshold;
  assetCount: number;
  byKind: Record<MediaKind, number>;
}

export interface ZipEntryInfo {
  name: string;
  sizeBytes: number;
  compressedBytes: number;
  isDirectory: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function getMediaPreviewUrl(id: string): string {
  return `/api/media/${encodeURIComponent(id)}/preview?inline=1`;
}

export function getMediaDownloadUrl(id: string): string {
  return `/api/media/${encodeURIComponent(id)}/download`;
}

export async function getMediaAssetById(id: string): Promise<MediaAsset> {
  const data = await fetchJson<{ asset: MediaAsset }>(`/api/media/${encodeURIComponent(id)}`);
  return data.asset;
}

export async function saveMediaTextAsset(
  filename: string,
  content: string,
  mimeType = 'text/html',
  prompt?: string,
): Promise<MediaAsset> {
  const data = await fetchJson<{ asset: MediaAsset }>('/api/media/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, content, mimeType, kind: 'document', prompt }),
  });
  return data.asset;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function listMediaAssets(params: { kind?: MediaKind; sort?: MediaSortMode; q?: string; limit?: number } = {}): Promise<MediaAsset[]> {
  const qs = new URLSearchParams();
  if (params.kind) qs.set('kind', params.kind);
  if (params.sort) qs.set('sort', params.sort);
  if (params.q) qs.set('q', params.q);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const data = await fetchJson<{ assets: MediaAsset[] }>(`/api/media${query ? `?${query}` : ''}`);
  return data.assets ?? [];
}

export async function getMediaQuota(): Promise<StorageQuotaSnapshot> {
  const data = await fetchJson<{ quota: StorageQuotaSnapshot }>('/api/media/quota');
  return data.quota;
}

export async function setMediaPinned(id: string, pinned: boolean): Promise<MediaAsset> {
  const data = await fetchJson<{ asset: MediaAsset }>(`/api/media/${encodeURIComponent(id)}/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned }),
  });
  return data.asset;
}

export async function getArchiveEntries(id: string): Promise<ZipEntryInfo[]> {
  const data = await fetchJson<{ entries: ZipEntryInfo[] }>(`/api/media/${encodeURIComponent(id)}/archive-entries`);
  return data.entries ?? [];
}

export async function createMediaArchive(assetIds: string[], name?: string): Promise<MediaAsset> {
  const data = await fetchJson<{ asset: MediaAsset }>('/api/media/archive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetIds, name }),
  });
  return data.asset;
}

export async function deleteMediaBatch(ids: string[]): Promise<{
  deletedIds: string[];
  skippedPinnedIds: string[];
  freedBytes: number;
}> {
  return fetchJson('/api/media/delete-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}
