import { apiFetch } from './apiClient.ts';

export interface ScheduleEntry {
  id: string;
  triggerId?: string;
  name: string;
  cronExpr: string;
  timezone: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  targetAgentId: string | null;
  promptTemplate: string;
  eventType: string;
}

async function reqJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const listSchedulesApi = () =>
  reqJson<{ schedules: ScheduleEntry[] }>('/api/workflows/schedules/enriched').then((d) => d.schedules);

export const createScheduleApi = (input: { name: string; cron: string; timezone?: string; agentId?: string; workflowId?: string }) =>
  reqJson<{ schedule: ScheduleEntry }>('/api/workflows/schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then((d) => d.schedule);

export const updateScheduleApi = (id: string, patch: { name?: string; cronExpr?: string; timezone?: string; enabled?: boolean }) =>
  reqJson<{ ok: boolean }>(`/api/workflows/schedule/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });

export const deleteScheduleApi = (id: string) =>
  reqJson<{ ok: boolean }>(`/api/workflows/schedule/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const runScheduleNowApi = (id: string) =>
  reqJson<{ ok: boolean; taskId: string; lastRunAt: string }>(`/api/workflows/schedule/${encodeURIComponent(id)}/run-now`, {
    method: 'POST',
  });
