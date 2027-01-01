import { apiFetch } from './apiClient';

export interface ChangelogEntry {
  version: string;
  title: string;
  date: string | null;
  body: string;
}

export interface AppVersionInfo {
  version: string;
  mode: 'local' | 'cloud' | 'demo';
  changelog: string;
  latestReleaseNotes: string | null;
  entries: ChangelogEntry[];
}

export async function fetchAppVersionInfo(): Promise<AppVersionInfo> {
  const res = await apiFetch('/api/app/version', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as AppVersionInfo;
}
