export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error';

import { apiFetch } from './apiClient';

export interface NotificationItem {
  id: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  agentId?: string;
  taskId?: string;
  eventId?: string;
  readAt?: string;
  createdAt: string;
}

export interface TriggerItem {
  id: string;
  name: string;
  kind: 'event' | 'schedule' | 'webhook' | 'manual';
  eventType: string;
  targetAgentId: string;
  promptTemplate: string;
  enabled: boolean;
  rateLimitPerMin: number;
  priority: number;
}

export interface ScheduleItem {
  id: string;
  triggerId: string;
  cronExpr: string;
  timezone: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  trigger?: TriggerItem | null;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchNotificationsApi(unreadOnly = false): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
  return reqJson(`/api/notifications${unreadOnly ? '?unreadOnly=1' : ''}`);
}

export async function markNotificationReadApi(id: string): Promise<{ notification: NotificationItem; unreadCount: number }> {
  return reqJson(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export async function markAllNotificationsReadApi(): Promise<{ ok: boolean; updated: number; unreadCount: number }> {
  return reqJson('/api/notifications/read-all', { method: 'POST' });
}

export async function deleteNotificationApi(id: string): Promise<{ ok: boolean; unreadCount: number }> {
  return reqJson(`/api/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchSchedulesApi(): Promise<{ schedules: ScheduleItem[] }> {
  return reqJson('/api/schedules');
}

export async function createScheduleApi(input: {
  name: string;
  targetAgentId: string;
  promptTemplate: string;
  cronExpr: string;
}): Promise<{ schedule: ScheduleItem; trigger: TriggerItem }> {
  return reqJson('/api/schedules', { method: 'POST', body: JSON.stringify(input) });
}

export async function toggleScheduleApi(id: string, enabled: boolean): Promise<{ schedule: ScheduleItem }> {
  return reqJson(`/api/schedules/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
}

export async function deleteScheduleApi(id: string): Promise<{ ok: boolean }> {
  return reqJson(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function tickSchedulesNowApi(): Promise<{ checked: number; fired: number; errors: { scheduleId: string; error: string }[] }> {
  return reqJson('/api/schedules/tick', { method: 'POST' });
}
