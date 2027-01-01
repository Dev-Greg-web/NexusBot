import { apiFetch } from './apiClient.ts';

export type InstantCommandStep =
  | { type: 'create_folders'; baseDir: string; folderNameTemplate?: string; subfolders: string[] }
  | { type: 'open_app'; appQueryOrPath: string }
  | { type: 'close_app'; appQuery: string }
  | { type: 'focus_window'; windowQuery: string }
  | { type: 'open_url'; url: string }
  | { type: 'open_folder'; path: string }
  | { type: 'run_workflow'; workflowId: string };

export interface CustomInstantCommand {
  id: string;
  name: string;
  enabled: boolean;
  triggers: string[];
  spokenReply: string;
  steps: InstantCommandStep[];
  createdAt: string;
  updatedAt: string;
}

export interface IndexedAppItem {
  id?: string;
  name: string;
  target: string;
  source: 'alias' | 'start_menu' | 'desktop' | 'registry' | 'uwp';
  enabled?: boolean;
  customAliases?: string[];
}

export interface AppCatalogStats {
  consentGranted: boolean;
  lastScannedAt: string | null;
  totalApps: number;
  activeApps: number;
  offlineCommandsCount: number;
  countsBySource: Record<'alias' | 'start_menu' | 'desktop' | 'registry' | 'uwp', number>;
}

export interface AppCatalogResponse {
  ok: boolean;
  stats?: AppCatalogStats;
  apps: IndexedAppItem[];
  error?: string;
}

export interface StepRunResult {
  type: InstantCommandStep['type'];
  ok: boolean;
  summary: string;
  durationMs: number;
  error?: string;
}

export interface CommandRunResult {
  ok: boolean;
  commandId: string;
  commandName: string;
  spokenReply: string;
  durationMs: number;
  steps: StepRunResult[];
}

export async function fetchInstantCommandsApi(): Promise<{ ok: boolean; supported: boolean; commands: CustomInstantCommand[] }> {
  const res = await apiFetch('/api/instant-commands');
  if (!res.ok) return { ok: false, supported: false, commands: [] };
  return (await res.json()) as { ok: boolean; supported: boolean; commands: CustomInstantCommand[] };
}

export async function fetchIndexedAppsApi(): Promise<IndexedAppItem[]> {
  const res = await apiFetch('/api/instant-commands/apps');
  if (!res.ok) return [];
  const data = (await res.json()) as { apps?: IndexedAppItem[] };
  return data.apps ?? [];
}

export async function fetchAppCatalogApi(): Promise<AppCatalogResponse> {
  const res = await apiFetch('/api/instant-commands/catalog');
  if (!res.ok) return { ok: false, apps: [], error: `HTTP ${res.status}` };
  return (await res.json()) as AppCatalogResponse;
}

export async function scanAppCatalogApi(grantConsent: boolean): Promise<AppCatalogResponse> {
  const res = await apiFetch('/api/instant-commands/catalog/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grantConsent }),
  });
  return (await res.json()) as AppCatalogResponse;
}

export async function revokeAppCatalogApi(): Promise<AppCatalogResponse> {
  const res = await apiFetch('/api/instant-commands/catalog/revoke', { method: 'POST' });
  return (await res.json()) as AppCatalogResponse;
}

export async function updateCatalogAppApi(payload: {
  id: string;
  enabled?: boolean;
  aliases?: string[];
}): Promise<AppCatalogResponse> {
  const res = await apiFetch('/api/instant-commands/catalog/app', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as AppCatalogResponse;
}

export async function testOpenCatalogAppApi(query: string): Promise<{ ok: boolean; summary: string }> {
  const res = await apiFetch('/api/instant-commands/catalog/test-open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  return (await res.json()) as { ok: boolean; summary: string };
}

export async function saveInstantCommandApi(
  payload: Omit<CustomInstantCommand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
): Promise<{ ok: boolean; command?: CustomInstantCommand; error?: string }> {
  const res = await apiFetch('/api/instant-commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as { ok: boolean; command?: CustomInstantCommand; error?: string };
}

export async function deleteInstantCommandApi(id: string): Promise<boolean> {
  const res = await apiFetch(`/api/instant-commands/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return res.ok;
}

export async function runInstantCommandApi(id: string): Promise<CommandRunResult> {
  const res = await apiFetch(`/api/instant-commands/${encodeURIComponent(id)}/run`, { method: 'POST' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, commandId: id, commandName: '', spokenReply: err.error || `HTTP ${res.status}`, durationMs: 0, steps: [] };
  }
  return (await res.json()) as CommandRunResult;
}
