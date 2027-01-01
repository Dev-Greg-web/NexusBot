import type { ChatMessage } from '../types/ai';
import type { Bot } from '../types/bot';
import { apiFetch, UnauthorizedError } from './apiClient';

export interface ImportReport {
  importedAgents: number;
  skippedAgents: number;
  importedMessages: number;
  skippedMessages: number;
  errors: string[];
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401) throw new UnauthorizedError(data.error || 'Authentication required.');
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchAgentsApi(): Promise<Bot[]> {
  const res = await apiFetch('/api/agents');
  return (await parseJson<{ agents: Bot[] }>(res)).agents;
}

export async function createAgentApi(bot: Partial<Bot>): Promise<Bot> {
  const res = await apiFetch('/api/agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bot),
  });
  return (await parseJson<{ agent: Bot }>(res)).agent;
}

export async function updateAgentApi(id: string, patch: Partial<Bot>): Promise<Bot> {
  const res = await apiFetch(`/api/agents/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return (await parseJson<{ agent: Bot }>(res)).agent;
}

export async function deleteAgentApi(id: string): Promise<void> {
  const res = await apiFetch(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await parseJson(res);
}

export async function importLocalStorageApi(payload: {
  bots: Bot[];
  messagesByBot?: Record<string, ChatMessage[]>;
}): Promise<{ report: ImportReport; agents: Bot[] }> {
  const res = await apiFetch('/api/agents/import-localstorage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export interface ChatThreadSummary {
  chatKey: string;
  title: string;
  modelId?: string;
  messageCount: number;
  updatedAt: string;
}

export async function fetchAgentThreadsApi(botId: string): Promise<ChatThreadSummary[]> {
  const res = await apiFetch(`/api/agents/${encodeURIComponent(botId)}/threads`);
  return (await parseJson<{ threads: ChatThreadSummary[] }>(res)).threads;
}

export async function fetchAgentMessagesApi(botId: string, chatKey?: string): Promise<ChatMessage[]> {
  const qs = chatKey ? `?chatKey=${encodeURIComponent(chatKey)}` : '';
  const res = await apiFetch(`/api/agents/${encodeURIComponent(botId)}/messages${qs}`);
  return (await parseJson<{ messages: ChatMessage[] }>(res)).messages;
}

export async function clearAgentMessagesApi(botId: string, chatKey?: string): Promise<void> {
  const qs = chatKey ? `?chatKey=${encodeURIComponent(chatKey)}` : '';
  const res = await apiFetch(`/api/agents/${encodeURIComponent(botId)}/messages${qs}`, {
    method: 'DELETE',
  });
  await parseJson(res);
}

export async function updateAgentMessageApi(botId: string, messageId: string, content: string): Promise<void> {
  const res = await apiFetch(
    `/api/agents/${encodeURIComponent(botId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    },
  );
  await parseJson(res);
}

export async function deleteAgentMessageApi(botId: string, messageId: string): Promise<void> {
  const res = await apiFetch(
    `/api/agents/${encodeURIComponent(botId)}/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  );
  await parseJson(res);
}
