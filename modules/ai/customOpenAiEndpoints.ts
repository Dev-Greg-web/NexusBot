import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { fetchPublicHttp } from '../browser/ssrfFetch.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import { deleteConnectorSecrets, getConnectorSecret, setConnectorSecret } from '../../shared/security/secrets.ts';
import { writeFileAtomicSyncWithRetry } from '../../shared/utils/atomicWrite.ts';

export interface CustomOpenAiEndpointRecord {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  enabled: boolean;
  createdAt: string;
}

export interface CustomOpenAiEndpointPublic extends CustomOpenAiEndpointRecord {
  hasApiKey: boolean;
  maskedKey: string | null;
}

export interface LocalAiServerStatus {
  id: 'ollama' | 'lmstudio';
  name: string;
  url: string;
  reachable: boolean;
  models: string[];
}

function getStorePath(): string {
  return process.env.NEXUS_CUSTOM_ENDPOINTS_PATH?.trim() || path.resolve(process.cwd(), 'data', 'custom-openai-endpoints.json');
}

function secretNs(id: string): string {
  return `custom-openai-${id}`;
}

function maskKey(key: string): string {
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export function normalizeOpenAiBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL musi zaczynać się od http:// lub https://');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function readRecords(): CustomOpenAiEndpointRecord[] {
  const filePath = getStorePath();
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as CustomOpenAiEndpointRecord[]) : [];
  } catch {
    return [];
  }
}

function writeRecords(records: CustomOpenAiEndpointRecord[]): void {
  const filePath = getStorePath();
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileAtomicSyncWithRetry(filePath, JSON.stringify(records, null, 2));
}

export function listCustomOpenAiEndpoints(): CustomOpenAiEndpointPublic[] {
  return readRecords().map((r) => {
    const apiKey = getConnectorSecret(secretNs(r.id), 'api_key');
    return {
      ...r,
      hasApiKey: Boolean(apiKey),
      maskedKey: apiKey ? maskKey(apiKey) : null,
    };
  });
}

export function upsertCustomOpenAiEndpoint(input: {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  defaultModel?: string;
  models?: string[];
  enabled?: boolean;
}): CustomOpenAiEndpointPublic {
  const baseUrl = normalizeOpenAiBaseUrl(input.baseUrl);
  const name = input.name.trim() || new URL(baseUrl).hostname;
  const records = readRecords();
  const id = input.id?.trim() || `ep-${crypto.createHash('sha256').update(`${name}:${baseUrl}`).digest('hex').slice(0, 8)}`;
  const existing = records.find((r) => r.id === id);
  const models = Array.isArray(input.models)
    ? [...new Set(input.models.map((m) => String(m).trim()).filter(Boolean))]
    : existing?.models ?? [];
  const defaultModel = input.defaultModel?.trim() || models[0] || existing?.defaultModel || '';
  const record: CustomOpenAiEndpointRecord = {
    id,
    name,
    baseUrl,
    defaultModel,
    models,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : existing?.enabled ?? true,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  };
  writeRecords([...records.filter((r) => r.id !== id), record]);
  if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
    setConnectorSecret(secretNs(id), 'api_key', input.apiKey.trim());
  }
  const savedKey = getConnectorSecret(secretNs(id), 'api_key');
  return { ...record, hasApiKey: Boolean(savedKey), maskedKey: savedKey ? maskKey(savedKey) : null };
}

export function deleteCustomOpenAiEndpoint(id: string): boolean {
  const records = readRecords();
  const next = records.filter((r) => r.id !== id);
  if (next.length === records.length) return false;
  writeRecords(next);
  deleteConnectorSecrets(secretNs(id));
  return true;
}

export async function discoverCustomModels(
  rawBaseUrl: string,
  apiKey?: string,
  timeoutMs = 5000,
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  let baseUrl = '';
  try {
    baseUrl = normalizeOpenAiBaseUrl(rawBaseUrl);
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : 'Nieprawidłowy Base URL.' };
  }
  const target = baseUrl.endsWith('/models') ? baseUrl : `${baseUrl}/models`;
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
    if (getRuntimeConfig().isCloud) {
      await assertPublicHttpUrl(target);
    }
    const res = await fetchPublicHttp(target, {
      method: 'GET',
      headers,
      timeoutMs,
      allowLoopbackInLocal: !getRuntimeConfig().isCloud,
    });
    if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status} z ${target}` };
    const data = res.json<{ data?: Array<{ id?: string }>; models?: Array<{ name?: string; id?: string }> }>();
    const fromData = Array.isArray(data.data) ? data.data.map((m) => String(m.id ?? '').trim()).filter(Boolean) : [];
    const fromModels = Array.isArray(data.models) ? data.models.map((m) => String(m.id ?? m.name ?? '').trim()).filter(Boolean) : [];
    const models = [...new Set([...fromData, ...fromModels])];
    return { ok: true, models };
  } catch (err) {
    return { ok: false, models: [], error: err instanceof Error ? err.message : 'Nie udało się połączyć z endpointem.' };
  }
}

export async function scanLocalAiServers(): Promise<
  | { ok: true; servers: LocalAiServerStatus[] }
  | ReturnType<typeof unavailableInCloudPayload>
> {
  if (getRuntimeConfig().isCloud) {
    return unavailableInCloudPayload(
      'local_ai_scan',
      'Skanowanie lokalnych serwerów (Ollama / LM Studio na 127.0.0.1) jest dostępne wyłącznie w trybie lokalnym.',
    );
  }
  const probe = async (id: 'ollama' | 'lmstudio', name: string, url: string, apiUrl: string): Promise<LocalAiServerStatus> => {
    try {
      const res = await fetch(apiUrl, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return { id, name, url, reachable: false, models: [] };
      const data = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; model?: string }> };
      const models = id === 'ollama'
        ? (data.models ?? []).map((m) => String(m.name ?? m.model ?? '').trim()).filter(Boolean)
        : (data.data ?? []).map((m) => String(m.id ?? '').trim()).filter(Boolean);
      return { id, name, url, reachable: true, models };
    } catch {
      return { id, name, url, reachable: false, models: [] };
    }
  };
  const servers = await Promise.all([
    probe('ollama', 'Ollama', 'http://127.0.0.1:11434', 'http://127.0.0.1:11434/api/tags'),
    probe('lmstudio', 'LM Studio', 'http://127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1/models'),
  ]);
  return { ok: true, servers };
}
