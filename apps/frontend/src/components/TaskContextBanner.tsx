import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Loader2, X, XCircle } from 'lucide-react';
import { apiFetch } from '../utils/apiClient';
import { cancelBackgroundTask } from '../utils/tasksApi';

interface TaskInfo {
  id: string;
  status: string;
  phase?: string;
  prompt: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

interface TaskRunInfo {
  id: string;
  status: string;
  outputText: string;
  errorMessage?: string;
  providerId?: string;
  modelId?: string;
  startedAt: string;
  finishedAt?: string;
}

interface TaskContextBannerProps {
  taskId: string;
  onClose: () => void;
  onOpenDetails?: () => void;
}

export function TaskContextBanner({ taskId, onClose, onOpenDetails }: TaskContextBannerProps) {
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [run, setRun] = useState<TaskRunInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const [tRes, rRes] = await Promise.all([
          apiFetch(`/api/tasks/${encodeURIComponent(taskId)}`),
          apiFetch(`/api/tasks/${encodeURIComponent(taskId)}/runs`),
        ]);
        if (!tRes.ok) throw new Error('Task not found.');
        const tJson = (await tRes.json()) as { task: TaskInfo };
        const rJson = rRes.ok ? ((await rRes.json()) as { runs: TaskRunInfo[] }) : { runs: [] };
        if (!active) return;
        setTask(tJson.task);
        setRun(rJson.runs[0] ?? null);
        if (!['completed', 'failed', 'cancelled'].includes(tJson.task.status)) timer = setTimeout(() => { void refresh(); }, 1200);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load task.');
      }
    };
    void refresh();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [taskId]);

  const cancel = async () => {
    setCanceling(true);
    try { await cancelBackgroundTask(taskId); setTask((current) => current ? { ...current, status: 'cancelled', phase: 'CANCELLED' } : current); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not cancel task.'); }
    finally { setCanceling(false); }
  };

  const statusTone =
    task?.status === 'completed'
      ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      : task?.status === 'failed'
        ? 'text-rose-400 border-rose-500/30 bg-rose-500/10'
        : 'text-blue-400 border-blue-500/30 bg-blue-500/10';

  const icon =
    task?.status === 'completed' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
    : task?.status === 'failed' ? <XCircle className="h-3.5 w-3.5 text-rose-400" />
    : task?.status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
    : <Clock className="h-3.5 w-3.5 text-[var(--nx-text-muted)]" />;

  return (
    <div className="border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/80 px-4 py-2.5 sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {icon}
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusTone}`}>
              {task?.phase ?? task?.status ?? (error ? 'error' : 'loading')}
            </span>
            <span className="truncate text-[11px] font-mono text-[var(--nx-text-muted)]">{taskId}</span>
            {run?.modelId && (
              <span className="rounded bg-[var(--nx-bg)] px-1.5 py-0.5 text-[10px] text-[var(--nx-text-muted)]">
                {run.providerId} / {run.modelId}
              </span>
            )}
          </div>
          {error ? (
            <p className="text-[12px] text-rose-400">{error}</p>
          ) : (
            <>
              <p className="truncate text-[13px] font-medium text-[var(--nx-text)]">{task?.prompt ?? 'Loading task...'}</p>
              {(run?.outputText || run?.errorMessage || task?.lastError) && (
                <p className="line-clamp-3 whitespace-pre-wrap text-[12px] text-[var(--nx-text-secondary)]">
                  {run?.outputText || run?.errorMessage || task?.lastError}
                </p>
              )}
            </>
          )}
        </div>
        {onOpenDetails && <button type="button" onClick={onOpenDetails} className="shrink-0 rounded-lg border border-cyan-400/20 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/10">Szczegóły</button>}
        {task && ['queued', 'running', 'retry_wait'].includes(task.status) && (
          <button type="button" onClick={() => void cancel()} disabled={canceling} className="rounded-lg px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/10 disabled:opacity-50">
            {canceling ? 'Anulowanie…' : 'Anuluj'}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close task context"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
