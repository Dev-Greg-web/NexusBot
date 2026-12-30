import { apiFetch } from './apiClient.ts';

export type ConnectorKind = 'mcp_stdio' | 'mcp_http' | 'rest_api';

export interface ConnectorView {
  id: string;
  name: string;
  description: string;
  kind: ConnectorKind;
  enabled: boolean;
  secretKeys: string[];
  requiredSecretKeys?: string[];
  requireApproval: boolean;
  allowedAgents: string[];
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
  status: 'connected' | 'disconnected' | 'error' | 'disabled';
  lastError?: string;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const listConnectors = () => fetchJson<{ connectors: ConnectorView[] }>('/api/connectors').then((d) => d.connectors);
export const createConnector = (payload: Record<string, unknown>) =>
  fetchJson<{ connector: ConnectorView }>('/api/connectors', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }).then((d) => d.connector);
export const importConnectorsJson = (json: Record<string, unknown>) =>
  fetchJson<{ connectors: ConnectorView[] }>('/api/connectors/import-json', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json),
  }).then((d) => d.connectors);
export const updateConnector = (id: string, patch: Record<string, unknown>) =>
  fetchJson<{ connector: ConnectorView }>(`/api/connectors/${encodeURIComponent(id)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  }).then((d) => d.connector);
export const deleteConnector = (id: string) =>
  fetchJson<{ ok: boolean }>(`/api/connectors/${encodeURIComponent(id)}`, { method: 'DELETE' });
