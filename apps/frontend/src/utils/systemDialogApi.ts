import { apiFetch } from './apiClient.ts';

export interface PickFolderResult {
  ok: boolean;
  path?: string;
  cancelled?: boolean;
  error?: string;
}

export async function pickWindowsFolderApi(initialDir?: string): Promise<PickFolderResult> {
  const res = await apiFetch('/api/system/pick-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initialDir }),
  });
  if (!res.ok) {
    return { ok: false, error: `HTTP ${res.status}` };
  }
  return (await res.json()) as PickFolderResult;
}
