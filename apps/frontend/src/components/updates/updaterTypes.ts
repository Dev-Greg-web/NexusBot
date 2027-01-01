export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface RawUpdaterState {
  supported?: boolean;
  enabled?: boolean;
  currentVersion?: string | null;
  status?: UpdaterStatus;
  availableVersion?: string | null;
  version?: string | null;
  releaseName?: string | null;
  releaseNotes?: string | null;
  downloadPercent?: number;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  manual?: boolean;
  message?: string | null;
  error?: string | null;
}

export interface NormalizedUpdaterState {
  supported: boolean;
  currentVersion: string | null;
  status: UpdaterStatus;
  availableVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  downloadPercent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
  manual: boolean;
  error: string | null;
}

export interface NexusUpdaterBridge {
  getState: () => Promise<RawUpdaterState>;
  check: () => Promise<RawUpdaterState>;
  download: () => Promise<RawUpdaterState>;
  install: () => Promise<boolean>;
  onStateChange?: (cb: (state: RawUpdaterState) => void) => () => void;
  onStatus?: (cb: (state: RawUpdaterState) => void) => () => void;
}

export type WhatsNewMode = 'preview' | 'post-update' | 'current';

export const LAST_SEEN_VERSION_KEY = 'nexus_last_seen_version';

export function normalizeVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/^v/i, '');
  return cleaned || null;
}

export function formatVersionBadge(raw: string | null | undefined): string {
  const v = normalizeVersion(raw);
  return v ? `v${v}` : 'v—';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function getNexusUpdaterBridge(): NexusUpdaterBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { nexusUpdater?: NexusUpdaterBridge }).nexusUpdater;
  if (!candidate || typeof candidate.getState !== 'function') return null;
  if (typeof candidate.onStateChange !== 'function' && typeof candidate.onStatus !== 'function') {
    return null;
  }
  return candidate;
}

export function subscribeUpdaterBridge(
  bridge: NexusUpdaterBridge,
  cb: (state: RawUpdaterState) => void,
): () => void {
  if (typeof bridge.onStateChange === 'function') return bridge.onStateChange(cb);
  if (typeof bridge.onStatus === 'function') return bridge.onStatus(cb);
  return () => {};
}

export function normalizeUpdaterState(raw: RawUpdaterState | null | undefined): NormalizedUpdaterState {
  const supported = Boolean(raw?.supported ?? raw?.enabled);
  const status: UpdaterStatus = raw?.status ?? 'idle';
  const availableVersion = normalizeVersion(raw?.availableVersion ?? raw?.version);
  const currentVersion = normalizeVersion(raw?.currentVersion);
  const downloadPercent = Math.max(
    0,
    Math.min(100, Math.round(Number(raw?.downloadPercent ?? raw?.percent ?? 0))),
  );
  const error = raw?.error ?? raw?.message ?? null;

  return {
    supported,
    currentVersion,
    status,
    availableVersion: status === 'not-available' ? null : availableVersion,
    releaseName: typeof raw?.releaseName === 'string' && raw.releaseName.trim() ? raw.releaseName.trim() : null,
    releaseNotes: typeof raw?.releaseNotes === 'string' && raw.releaseNotes.trim() ? raw.releaseNotes.trim() : null,
    downloadPercent,
    bytesPerSecond: Math.max(0, Number(raw?.bytesPerSecond ?? 0)),
    transferred: Math.max(0, Number(raw?.transferred ?? 0)),
    total: Math.max(0, Number(raw?.total ?? 0)),
    manual: Boolean(raw?.manual),
    error: error ? String(error) : null,
  };
}
