import type { ProviderId } from '../../shared/contracts/types.ts';
import type { TaskExecutionPhase, TaskRecord, TaskRunRecord, TaskRunStatus, TaskStatus } from './taskInterfaces.ts';

export interface TaskRow {
  id: string; idempotency_key: string | null; agent_id: string; parent_task_id: string | null;
  plan_id?: string | null; depends_on_json?: string | null; selection_reason?: string | null;
  verified?: number | null; status: TaskStatus; priority: number; prompt: string;
  payload_json: string; attempt: number; max_attempts: number; available_at: number;
  locked_by: string | null; locked_until: number | null; last_error: string | null;
  created_at: string; updated_at: string;
}
export interface TaskRunRow {
  id: string; task_id: string; agent_id: string; provider_id: string | null; model_id: string | null;
  status: TaskRunStatus; output_text: string; error_message: string | null; started_at: string; finished_at: string | null;
}
export const parseObj = (raw: string): Record<string, unknown> => {
  try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; }
  catch { return {}; }
};
export const parseArr = (raw?: string | null): string[] => {
  if (!raw) return [];
  try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []; }
  catch { return []; }
};
const TASK_PHASES = new Set<TaskExecutionPhase>(['QUEUED', 'RUNNING', 'WAITING_FOR_PROVIDER', 'PROVIDER_TIMEOUT', 'WAITING_FOR_TOOL', 'FALLBACK_ACTIVE', 'RECOVERING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const rowToTask = (row: TaskRow): TaskRecord => ({
  id: row.id, idempotencyKey: row.idempotency_key ?? undefined, agentId: row.agent_id,
  parentTaskId: row.parent_task_id ?? undefined, planId: row.plan_id ?? undefined,
  dependsOn: parseArr(row.depends_on_json), selectionReason: row.selection_reason ?? undefined,
  verified: Boolean(row.verified), status: row.status, phase: TASK_PHASES.has(parseObj(row.payload_json).phase as TaskExecutionPhase) ? parseObj(row.payload_json).phase as TaskExecutionPhase : undefined, priority: Number(row.priority),
  prompt: row.prompt, payload: parseObj(row.payload_json), attempt: Number(row.attempt), maxAttempts: Number(row.max_attempts),
  availableAt: Number(row.available_at), lockedBy: row.locked_by ?? undefined,
  lockedUntil: row.locked_until !== null ? Number(row.locked_until) : undefined, lastError: row.last_error ?? undefined,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
export const rowToRun = (row: TaskRunRow): TaskRunRecord => ({
  id: row.id, taskId: row.task_id, agentId: row.agent_id,
  providerId: row.provider_id ? row.provider_id as ProviderId : undefined, modelId: row.model_id ?? undefined,
  status: row.status, outputText: row.output_text, errorMessage: row.error_message ?? undefined,
  startedAt: row.started_at, finishedAt: row.finished_at ?? undefined,
});


