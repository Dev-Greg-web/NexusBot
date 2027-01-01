import { apiFetch } from './apiClient';

export interface TelegramStatus {
  enabled: boolean;
  configured: boolean;
  last4: string | null;
  allowedChatId: string | null;
  botUsername: string | null;
  notifyBriefings: boolean;
  notifyApprovals: boolean;
  defaultAgentId: string;
  activePairingExpiresAt: string | null;
}

export interface TelegramConfigPatch {
  enabled?: boolean;
  botToken?: string;
  allowedChatId?: string | null;
  botUsername?: string | null;
  notifyBriefings?: boolean;
  notifyApprovals?: boolean;
  defaultAgentId?: string;
}

export async function fetchTelegramStatusApi(): Promise<TelegramStatus> {
  const res = await apiFetch('/api/integrations/telegram/status');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as TelegramStatus;
}

export async function saveTelegramConfigApi(patch: TelegramConfigPatch): Promise<TelegramStatus> {
  const res = await apiFetch('/api/integrations/telegram/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as TelegramStatus & { error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function createTelegramPairingCodeApi(): Promise<{ code: string; expiresAt: string }> {
  const res = await apiFetch('/api/integrations/telegram/pair', { method: 'POST', body: '{}' });
  const data = (await res.json().catch(() => ({}))) as { code?: string; expiresAt?: string; error?: string };
  if (!res.ok || !data.code) throw new Error(data.error || `HTTP ${res.status}`);
  return { code: data.code, expiresAt: data.expiresAt || '' };
}

export async function sendTelegramTestApi(): Promise<void> {
  const res = await apiFetch('/api/integrations/telegram/test', { method: 'POST', body: '{}' });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
}
