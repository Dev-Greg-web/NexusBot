import type { TaskObservabilityDetail, TaskSummary } from '../types/taskObservability';
import { apiFetch } from './apiClient';

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(url, signal ? { signal } : undefined);
  const body = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

export async function fetchTaskSummaries(signal?: AbortSignal): Promise<TaskSummary[]> {
  const data = await getJson<{ tasks: TaskSummary[] }>('/api/tasks?limit=200', signal);
  return data.tasks;
}

export async function fetchTaskObservability(taskId: string, signal?: AbortSignal): Promise<TaskObservabilityDetail> {
  let afterSeq = 0;
  let detail: TaskObservabilityDetail | null = null;
  const allEvents: TaskObservabilityDetail['events'] = [];
  for (let page = 0; page < 50; page += 1) {
    if (signal?.aborted) break;
    const query = new URLSearchParams({ afterSeq: String(afterSeq), limit: '500' });
    const next = await getJson<TaskObservabilityDetail & { hasMore?: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}/observability?${query}`, signal);
    detail = next;
    allEvents.push(...next.events);
    if (!next.hasMore || next.events.length === 0) break;
    afterSeq = next.events[next.events.length - 1].seq;
  }
  if (!detail) throw new Error('Task details are unavailable.');
  const uniqueEvents = [...new Map(allEvents.map((event) => [event.id || String(event.seq), event])).values()]
    .sort((a, b) => a.seq - b.seq);
  return { ...detail, events: uniqueEvents };
}
