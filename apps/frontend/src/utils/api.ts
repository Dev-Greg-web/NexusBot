import type {
  AgyQuotaSettings,
  AgyQuotaStatus,
  ApiKeyMeta,
  BotAiConfig,
  CatalogModel,
  ChatAttachment,
  FallbackHistoryEntry,
  ProviderId,
  ProviderStatus,
  RouterSettings,
  RouterStreamEvent,
  TestConnectionResult,
} from '../types/ai';
import { apiFetch } from './apiClient';

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchProvidersStatus(): Promise<ProviderStatus[]> {
  const res = await apiFetch('/api/providers/status');
  return (await parseJson<{ providers: ProviderStatus[] }>(res)).providers;
}

export async function connectProvider(
  provider: Exclude<ProviderId, 'antigravity'>,
  apiKey: string,
): Promise<{ providers: ProviderStatus[]; testResult: TestConnectionResult }> {
  const res = await apiFetch(`/api/providers/${provider}/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey }),
  });
  return parseJson(res);
}

export async function disconnectProvider(
  provider: Exclude<ProviderId, 'antigravity'>,
): Promise<ProviderStatus[]> {
  const res = await apiFetch(`/api/providers/${provider}`, { method: 'DELETE' });
  return (await parseJson<{ providers: ProviderStatus[] }>(res)).providers;
}

export async function testProvider(
  provider: ProviderId,
  oneTimeApiKey?: string,
): Promise<TestConnectionResult> {
  const res = await apiFetch(`/api/providers/${provider}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(oneTimeApiKey ? { apiKey: oneTimeApiKey } : {}),
  });
  return parseJson(res);
}

export async function fetchProviderKeys(provider: ProviderId): Promise<ApiKeyMeta[]> {
  const res = await apiFetch(`/api/providers/${provider}/keys`);
  return (await parseJson<{ keys: ApiKeyMeta[] }>(res)).keys;
}

export async function addProviderKey(provider: ProviderId, label: string, apiKey: string): Promise<ApiKeyMeta[]> {
  const res = await apiFetch(`/api/providers/${provider}/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label, apiKey }),
  });
  return (await parseJson<{ keys: ApiKeyMeta[] }>(res)).keys;
}

export async function patchProviderKey(provider: ProviderId, keyId: string, patch: { label?: string; enabled?: boolean }): Promise<ApiKeyMeta[]> {
  const res = await apiFetch(`/api/providers/${provider}/keys/${encodeURIComponent(keyId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return (await parseJson<{ keys: ApiKeyMeta[] }>(res)).keys;
}

export async function removeProviderKey(provider: ProviderId, keyId: string): Promise<ApiKeyMeta[]> {
  const res = await apiFetch(`/api/providers/${provider}/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
  return (await parseJson<{ keys: ApiKeyMeta[] }>(res)).keys;
}

export async function testProviderKey(provider: ProviderId, keyId: string): Promise<TestConnectionResult & { keys: ApiKeyMeta[] }> {
  const res = await apiFetch(`/api/providers/${provider}/keys/${encodeURIComponent(keyId)}/test`, { method: 'POST' });
  return parseJson(res);
}

export async function clearProviderKeyCooldown(provider: ProviderId, keyId: string): Promise<ApiKeyMeta[]> {
  const res = await apiFetch(`/api/providers/${provider}/keys/${encodeURIComponent(keyId)}/cooldown/clear`, { method: 'POST' });
  return (await parseJson<{ keys: ApiKeyMeta[] }>(res)).keys;
}

export async function fetchAgyQuota(): Promise<AgyQuotaStatus> {
  const res = await apiFetch('/api/providers/agy/quota');
  return parseJson(res);
}

export async function saveAgyQuota(patch: Partial<AgyQuotaSettings>): Promise<AgyQuotaStatus> {
  const res = await apiFetch('/api/providers/agy/quota', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJson(res);
}

export async function clearAgyCooldownApi(): Promise<AgyQuotaStatus> {
  const res = await apiFetch('/api/providers/agy/cooldown/clear', { method: 'POST' });
  return parseJson(res);
}

export interface EnvImportKeyPreview {
  provider: 'gemini' | 'openrouter' | 'groq';
  sourceVar: string;
  label: string;
  last4: string;
  maskedKey: string;
  isDuplicate: boolean;
  added: boolean;
}

export interface EnvImportResult {
  ok: boolean;
  dryRun: boolean;
  cloudMode: boolean;
  warning?: string;
  summary: Record<'gemini' | 'openrouter' | 'groq', { total: number; newCount: number; duplicateCount: number }>;
  keys: EnvImportKeyPreview[];
  detectedInfoVars: string[];
  addedCount: number;
  skippedCount: number;
  providers?: ProviderStatus[];
}

export async function importEnvKeysApi(content: string, dryRun: boolean): Promise<EnvImportResult> {
  const res = await apiFetch('/api/providers/import-env', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, dryRun }),
  });
  return parseJson(res);
}

export async function fetchModelsCatalog(): Promise<{
  models: CatalogModel[];
  errors: Record<string, string>;
}> {
  const res = await apiFetch('/api/models');
  return parseJson(res);
}

export async function fetchRouterSettings(): Promise<{
  settings: RouterSettings;
  cooldowns: { key: string; until: number; reason: string }[];
}> {
  const res = await apiFetch('/api/router/settings');
  return parseJson(res);
}

export async function saveRouterSettings(patch: Partial<RouterSettings>): Promise<RouterSettings> {
  const res = await apiFetch('/api/router/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return (await parseJson<{ settings: RouterSettings }>(res)).settings;
}

export async function fetchFallbackHistory(): Promise<FallbackHistoryEntry[]> {
  const res = await apiFetch('/api/router/history');
  return (await parseJson<{ history: FallbackHistoryEntry[] }>(res)).history;
}

export async function clearFallbackHistoryApi(): Promise<void> {
  const res = await apiFetch('/api/router/history', { method: 'DELETE' });
  await parseJson(res);
}

export async function streamBotChat(
  payload: {
    botId: string;
    botName: string;
    chatKey?: string;
    canvasMode?: boolean;
    temporary?: boolean;
    disableAutoTools?: boolean;
    effort?: string | null;
    config: BotAiConfig;
    userMessageId?: string;
    assistantMessageId?: string;
    attachments?: ChatAttachment[];
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  },
  onEvent: (event: RouterStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const apiEffort =
    payload.effort === 'minimal' ||
    payload.effort === 'low' ||
    payload.effort === 'medium' ||
    payload.effort === 'high' ||
    payload.effort === 'xhigh'
      ? payload.effort
      : undefined;
  let res: Response;
  try {
    res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        botId: payload.botId,
        botName: payload.botName,
        chatKey: payload.chatKey,
        canvasMode: payload.canvasMode,
        temporary: payload.temporary,
        disableAutoTools: payload.disableAutoTools,
        userMessageId: payload.userMessageId,
        assistantMessageId: payload.assistantMessageId,
        attachments: payload.attachments,
        ...payload.config,
        ...(apiEffort ? { effort: apiEffort } : {}),
        params: {
          ...payload.config.params,
          ...(apiEffort ? { effort: apiEffort } : {}),
        },
        messages: payload.messages,
      }),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error('Utracono połączenie z backendem NEXUS (127.0.0.1:8787) — sprawdź, czy serwer działa.');
    }
    throw err;
  }
  if (!res.ok || !res.body) {
    throw new Error(`Chat backend unavailable (${res.status}). Start \`npm run dev:server\`.`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const handleLine = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    try {
      onEvent(JSON.parse(line.slice(5).trim()) as RouterStreamEvent);
    } catch {
      // Incomplete or malformed SSE line; keep streaming
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      throw new Error('Połączenie ze strumieniem odpowiedzi zostało przerwane (backend mógł się zrestartować). Spróbuj ponownie.');
    }
    throw err;
  }
  if (buffer.trim()) {
    for (const line of buffer.split('\n')) handleLine(line);
  }
}
