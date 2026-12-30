import { apiFetch } from './apiClient';

export type LiveCostPolicyMode = 'FREE_ONLY' | 'HYBRID' | 'PAID_ALLOWED';
export type LiveSessionState = 'IDLE' | 'CONNECTING' | 'ACTIVE' | 'PAUSED' | 'ERROR' | 'ENDED';
export type LiveVisionMode = 'off' | 'on_demand' | 'event_driven' | 'continuous';

export interface LiveSessionConfig {
  costPolicyMode: LiveCostPolicyMode;
  paidApiEnabled: boolean;
  sessionSpendLimitUsd: number;
  localStt: boolean;
  localTts: boolean;
  geminiLiveOptIn: boolean;
  geminiLiveWarningAccepted: boolean;
  geminiMaxDurationSec: number;
  visionMode: LiveVisionMode;
  visionPrivacyPaused: boolean;
  excludedWindowPatterns?: string[];
  ttsVoice?: string;
  agentId?: string;
  continuousIntervalMs?: number;
}

export interface LiveSessionSnapshot {
  sessionId: string | null;
  activeMode: 'LIVE';
  state: LiveSessionState;
  config: LiveSessionConfig;
  activeProvider: string | null;
  activeModel: string | null;
  estimatedSpendUsd: number;
  desktopConsentGranted: boolean;
  voiceStatus: string;
  visionStatus: string;
  activeHandoffTaskId: string | null;
  lastError: string | null;
  lastWarning: string | null;
  updatedAt: string;
}

export interface LiveAnnotationPayload {
  id: string;
  kind: 'box' | 'arrow' | 'label' | 'pulse';
  x: number;
  y: number;
  width?: number;
  height?: number;
  toX?: number;
  toY?: number;
  label?: string;
  color?: string;
  ttlMs?: number;
}

async function liveJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || `Live API HTTP ${res.status}`);
  return (await res.json()) as T;
}

const post = <T>(path: string, body?: unknown) =>
  liveJson<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const getLiveStatus = () => liveJson<LiveSessionSnapshot>('/api/live/status');
export const startLiveSession = (config?: Partial<LiveSessionConfig>) => post<LiveSessionSnapshot>('/api/live/session/start', { config });
export const stopLiveSession = (reason?: string) => post<LiveSessionSnapshot>('/api/live/session/stop', { reason });
export const updateLiveConfig = (patch: Partial<LiveSessionConfig>) =>
  liveJson<LiveSessionSnapshot>('/api/live/config', { method: 'PUT', body: JSON.stringify(patch) });
export const setLiveConsent = (granted: boolean) => post<LiveSessionSnapshot>('/api/live/consent', { granted });
export const sendLiveText = (text: string) => post<{ ok: boolean }>('/api/live/text', { text });
export const liveBargeIn = (reason?: string) => post<{ ok: boolean }>('/api/live/barge-in', { reason });
export const reclaimLiveControl = (reason?: string) => post<{ ok: boolean }>('/api/computer-use/desktop-control/reclaim', { reason });
export const emergencyStopLive = (reason?: string) => post<{ ok: boolean }>('/api/computer-use/emergency-stop', { reason });
export const annotateLiveOverlay = (annotation: LiveAnnotationPayload) => post<{ ok: boolean }>('/api/live/annotate', { annotation });
export const clearLiveOverlay = () => post<{ ok: boolean }>('/api/live/annotations/clear');
