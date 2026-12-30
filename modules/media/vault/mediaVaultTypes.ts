import type { Readable } from 'node:stream';

export type MediaKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'presentation'
  | 'archive'
  | 'other';

export type StorageProvider = 'local' | 'supabase' | 'r2';

export type QuotaThreshold = 'ok' | 'warn_75' | 'critical_90' | 'blocked_98';

export type MediaSortMode = 'newest' | 'oldest' | 'largest' | 'unused';

export interface MediaAssetRecord {
  id: string;
  kind: MediaKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string;
  thumbnailPath?: string;
  storageProvider: StorageProvider;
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

export interface ByteRange {
  start: number;
  end: number;
}

export interface StorageAdapter {
  readonly provider: StorageProvider;
  put(relativePath: string, content: Buffer, contentType?: string): Promise<{ sizeBytes: number }>;
  getStream(relativePath: string, range?: ByteRange): Readable | Promise<Readable>;
  delete(relativePath: string): Promise<boolean>;
  exists(relativePath: string): boolean | Promise<boolean>;
  resolveSafePath?(relativePath: string): string;
}

export interface ZipEntryInfo {
  name: string;
  sizeBytes: number;
  compressedBytes: number;
  isDirectory: boolean;
}

export class StorageQuotaExceededError extends Error {
  readonly code = 'STORAGE_QUOTA_EXCEEDED';
  readonly snapshot: StorageQuotaSnapshot;

  constructor(message: string, snapshot: StorageQuotaSnapshot) {
    super(message);
    this.name = 'StorageQuotaExceededError';
    this.snapshot = snapshot;
  }
}
