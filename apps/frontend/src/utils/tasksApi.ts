import { apiFetch } from './apiClient';

export interface BackgroundTaskResponse {
  task: { id: string; status: string; phase?: string; prompt: string };
  created: boolean;
}

function stripCodeAndQuotes(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/"[^"\n]*"/g, ' ')
    .replace(/'[^'\n]*'/g, ' ');
}

export function isBackgroundComputerUseRequest(text: string): boolean {
  const cleaned = stripCodeAndQuotes(text);
  return /(^|\s)@(computerius|computer-use)(?=$|\s|:|,)/i.test(cleaned);
}

export async function enqueueChatComputerUseTask(input: {
  agentId: string;
  prompt: string;
  idempotencyKey: string;
  chatKey: string;
  userMessageId: string;
  assistantMessageId: string;
}): Promise<BackgroundTaskResponse> {
  const res = await apiFetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agentId: input.agentId,
      prompt: input.prompt,
      idempotencyKey: input.idempotencyKey,
      payload: { chatContext: { chatKey: input.chatKey, userMessageId: input.userMessageId, assistantMessageId: input.assistantMessageId } },
    }),
  });
  const body = await res.json().catch(() => ({})) as BackgroundTaskResponse & { error?: string };
  if (!res.ok) throw new Error(body.error || `Task queue request failed (${res.status}).`);
  return body;
}

export async function cancelBackgroundTask(taskId: string): Promise<void> {
  const res = await apiFetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || `Task cancellation failed (${res.status}).`);
  }
}
