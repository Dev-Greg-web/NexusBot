import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { cancelRunningTask, getActiveTaskIds } from '../tasks/taskWorker.ts';

export interface CancelOrchestratorTasksInput {
  sessionId?: string;
  taskRepo?: Pick<SqliteTaskRepository, 'list' | 'cancel'>;
  cancelRunning?: (taskId: string) => boolean;
  getActiveIds?: () => string[];
  onAbortTts?: () => void;
}

export interface CancelOrchestratorTasksResult {
  ok: boolean;
  cancelledIds: string[];
  abortedActiveIds: string[];
  summary: string;
}

export function cancelOrchestratorTasks(
  input: CancelOrchestratorTasksInput = {},
): CancelOrchestratorTasksResult {
  // Always interrupt active voice/TTS immediately first.
  try { input.onAbortTts?.(); } catch { /* ignore */ }

  const repo = input.taskRepo ?? new SqliteTaskRepository(getDatabase());
  const cancelActive = input.cancelRunning ?? cancelRunningTask;
  const listActiveIds = input.getActiveIds ?? getActiveTaskIds;

  const running = repo.list({ status: 'running', limit: 50 });
  const queued = repo.list({ status: 'queued', limit: 50 });
  const allCandidates = [...running, ...queued];

  const sessionFiltered = input.sessionId
    ? allCandidates.filter((t) => {
        const p = (t.payload ?? {}) as Record<string, unknown>;
        return p.liveSessionId === input.sessionId || p.source === 'live_mode';
      })
    : allCandidates;

  // If the user explicitly asked to stop/cancel orchestrator tasks, cancel matching session tasks
  // or fall back to all currently active/queued orchestrator tasks.
  const targets = sessionFiltered.length > 0 ? sessionFiltered : allCandidates;
  const seen = new Set<string>();
  const abortedActiveIds: string[] = [];
  const cancelledIds: string[] = [];

  for (const task of targets) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    if (cancelActive(task.id)) abortedActiveIds.push(task.id);
    const updated = repo.cancel(task.id);
    if (updated?.status === 'cancelled') cancelledIds.push(task.id);
  }

  for (const activeId of listActiveIds()) {
    if (seen.has(activeId)) continue;
    seen.add(activeId);
    if (cancelActive(activeId)) abortedActiveIds.push(activeId);
    const updated = repo.cancel(activeId);
    if (updated?.status === 'cancelled') cancelledIds.push(activeId);
  }

  if (cancelledIds.length === 0 && abortedActiveIds.length === 0) {
    return {
      ok: true,
      cancelledIds,
      abortedActiveIds,
      summary: 'Przerwano mówienie. Nie było aktywnych zadań w Orchestratorze.',
    };
  }

  return {
    ok: true,
    cancelledIds,
    abortedActiveIds,
    summary: `Anulowano zadania w Orchestratorze (${Math.max(cancelledIds.length, abortedActiveIds.length)}) i przerwano TTS.`,
  };
}
