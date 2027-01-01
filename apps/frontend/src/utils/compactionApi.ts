import { apiFetch } from './apiClient';

export interface CompactionSettings {
  autoCompactEnabled: boolean;
  autoCompactThresholdPct: number;
  hardTokenLimit: number | null;
}

export interface CompactionCheckpoint {
  chatKey: string;
  agentId: string;
  lastMessageId: string;
  summary: string;
  tokensBefore: number;
  tokensAfter: number;
  failedAttempts: number;
  paused: boolean;
  updatedAt: string;
}

export interface CompactThreadResponse {
  ok: boolean;
  compacted: boolean;
  checkpoint: CompactionCheckpoint | null;
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
  reductionPct: number;
  paused: boolean;
  warning: string | null;
  reason?: string;
  estimatedTokens: number;
  contextWindow: number;
  settings: CompactionSettings;
}

export async function fetchCompactionSettings(): Promise<CompactionSettings> {
  const res = await apiFetch('/api/chat/compaction/settings', { method: 'GET' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { settings: CompactionSettings };
  return data.settings;
}

export async function saveCompactionSettings(patch: Partial<CompactionSettings>): Promise<CompactionSettings> {
  const res = await apiFetch('/api/chat/compaction/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { settings: CompactionSettings };
  return data.settings;
}

export async function fetchCompactionStatus(chatKey: string, modelId?: string | null): Promise<{
  settings: CompactionSettings;
  checkpoint: CompactionCheckpoint | null;
  contextWindow: number;
}> {
  const params = new URLSearchParams({ chatKey });
  if (modelId) params.set('modelId', modelId);
  const res = await apiFetch(`/api/chat/compaction/status?${params.toString()}`, { method: 'GET' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as {
    settings: CompactionSettings;
    checkpoint: CompactionCheckpoint | null;
    contextWindow: number;
  };
}

export async function compactThreadApi(payload: {
  threadId: string;
  agentId: string;
  chatKey: string;
  modelId?: string | null;
  messages: Array<{ id?: string; role: 'user' | 'assistant' | 'system'; content: string }>;
  force?: boolean;
}): Promise<CompactThreadResponse> {
  const res = await apiFetch(`/api/chat/threads/${encodeURIComponent(payload.threadId)}/compact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as CompactThreadResponse;
}
