import { apiFetch } from './apiClient.ts';

export type ProactiveMode = 'off' | 'shadow' | 'balanced' | 'high';

export interface ProactiveSettings {
  mode: ProactiveMode;
  dailyLimit: number;
  quietHoursStart: string;
  quietHoursEnd: string;
  minConfidence: number;
  mutedKinds: string[];
}

export interface ProactiveProposal {
  id: string;
  senderAgentId: string;
  kind: string;
  title: string;
  message: string;
  status: string;
}

export interface ProactiveSignal {
  id: string;
  sourceAgentId: string;
  kind: string;
  summary: string;
  confidence: number;
  status: string;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const getPulseSettings = () => fetchJson<{ settings: ProactiveSettings }>('/api/proactive/settings').then((d) => d.settings);
export const updatePulseSettings = (patch: Partial<ProactiveSettings>) =>
  fetchJson<{ settings: ProactiveSettings }>('/api/proactive/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  }).then((d) => d.settings);
export const listPulseSignals = () => fetchJson<{ signals: ProactiveSignal[] }>('/api/proactive/signals').then((d) => d.signals);
export const listPulseProposals = () => fetchJson<{ proposals: ProactiveProposal[] }>('/api/proactive/proposals').then((d) => d.proposals);
export const triggerAnalyzeNow = () => fetchJson('/api/proactive/analyze-now', { method: 'POST', body: '{}' });
export const triggerHeartbeatNow = (ignoreQuietHours = true) =>
  fetchJson('/api/proactive/heartbeat-now', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ignoreQuietHours }),
  });
export const acceptPulseProposal = (id: string) => fetchJson(`/api/proactive/proposals/${encodeURIComponent(id)}/accept`, { method: 'POST', body: '{}' });
export const dismissPulseProposal = (id: string, note?: string) =>
  fetchJson(`/api/proactive/proposals/${encodeURIComponent(id)}/dismiss`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }),
  });

export interface PriceWatcherItem {
  id: string;
  title: string;
  url: string;
  targetPrice: number | null;
  currency: string;
  lastPrice: number | null;
  lastAvailability: string | null;
  lastCheckedAt: string | null;
  enabled: boolean;
}

export interface PriceWatcherCheckSummary {
  checked: number;
  changed: number;
  errors: Array<{ watcherId: string; error: string }>;
}

export const listPriceWatchers = () =>
  fetchJson<{ watchers: PriceWatcherItem[] }>('/api/proactive/watchers').then((d) => d.watchers);
export const createPriceWatcher = (input: { title: string; url: string; targetPrice?: number | null; currency?: string }) =>
  fetchJson<{ watcher: PriceWatcherItem }>('/api/proactive/watchers', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }).then((d) => d.watcher);
export const deletePriceWatcher = (id: string) =>
  fetchJson<{ ok: boolean }>(`/api/proactive/watchers/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const checkPriceWatchersNow = () =>
  fetchJson<PriceWatcherCheckSummary>('/api/proactive/watchers/check', { method: 'POST', body: '{}' });
