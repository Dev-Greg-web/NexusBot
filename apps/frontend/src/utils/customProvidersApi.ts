import { apiFetch } from './apiClient';

export interface CustomOpenAiEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  enabled: boolean;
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

export async function fetchCustomEndpoints(): Promise<CustomOpenAiEndpoint[]> {
  const res = await apiFetch('/api/providers/custom');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { endpoints: CustomOpenAiEndpoint[] }).endpoints ?? [];
}

export async function saveCustomEndpoint(payload: {
  id?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  defaultModel?: string;
  models?: string[];
  enabled?: boolean;
}): Promise<CustomOpenAiEndpoint[]> {
  const res = await apiFetch('/api/providers/custom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { endpoints?: CustomOpenAiEndpoint[]; error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data.endpoints ?? [];
}

export async function deleteCustomEndpoint(id: string): Promise<CustomOpenAiEndpoint[]> {
  const res = await apiFetch(`/api/providers/custom/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = (await res.json().catch(() => ({}))) as { endpoints?: CustomOpenAiEndpoint[] };
  return data.endpoints ?? [];
}

export async function discoverCustomModelsApi(baseUrl: string, apiKey?: string): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const res = await apiFetch('/api/providers/custom/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, apiKey }),
  });
  return (await res.json().catch(() => ({ ok: false, models: [], error: `HTTP ${res.status}` }))) as {
    ok: boolean;
    models: string[];
    error?: string;
  };
}

export async function scanLocalAiServersApi(): Promise<{ ok: boolean; servers?: LocalAiServerStatus[]; code?: string; error?: string }> {
  const res = await apiFetch('/api/providers/local/scan');
  return (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean;
    servers?: LocalAiServerStatus[];
    code?: string;
    error?: string;
  };
}
