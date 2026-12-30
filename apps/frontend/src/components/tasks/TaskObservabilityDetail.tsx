import { Activity, Bot, Clock3, X } from 'lucide-react';
import { useState } from 'react';
import type { TaskDetailTab, TaskObservabilityDetail } from '../../types/taskObservability';
import { cancelBackgroundTask } from '../../utils/tasksApi';
import { TaskAgentsPanel, TaskTimelinePanel } from './TaskObservabilityPanelsA';
import { TaskProvidersPanel, TaskToolsPanel } from './TaskObservabilityPanelsB';
import { TaskAttemptsPanel, TaskErrorsPanel, TaskResultsPanel } from './TaskObservabilityPanelsC';

const TABS: Array<{ id: TaskDetailTab; label: string }> = [
  { id: 'timeline', label: 'Przebieg' }, { id: 'agents', label: 'Agenci' }, { id: 'providers', label: 'Providery' },
  { id: 'tools', label: 'Narzędzia' }, { id: 'results', label: 'Wyniki i pliki' }, { id: 'errors', label: 'Błędy' }, { id: 'attempts', label: 'Historia prób' },
];

function durationLabel(detail: TaskObservabilityDetail): string {
  const start = Date.parse(detail.task.createdAt);
  const end = ['running', 'queued', 'retry_wait', 'pending'].includes(detail.task.status) ? Date.now() : Date.parse(detail.task.updatedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function statusTone(status: string): string {
  if (status === 'completed') return 'text-emerald-300 border-emerald-400/25 bg-emerald-400/10';
  if (status === 'failed') return 'text-rose-300 border-rose-400/25 bg-rose-400/10';
  if (status === 'cancelled') return 'text-zinc-300 border-zinc-400/20 bg-zinc-400/10';
  return 'text-cyan-200 border-cyan-400/25 bg-cyan-400/10';
}

export function TaskObservabilityDetailView({ detail, onClose, onRefresh }: {
  detail: TaskObservabilityDetail; onClose: () => void; onRefresh: () => void;
}) {
  const [tab, setTab] = useState<TaskDetailTab>('timeline');
  const [canceling, setCanceling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const active = ['queued', 'running', 'retry_wait', 'pending'].includes(detail.task.status);

  const cancel = async () => {
    setCanceling(true); setActionError(null);
    try { await cancelBackgroundTask(detail.task.id); onRefresh(); }
    catch (err) { setActionError(err instanceof Error ? err.message : 'Nie udało się anulować zadania.'); }
    finally { setCanceling(false); }
  };

  const panel = tab === 'timeline' ? <TaskTimelinePanel detail={detail} />
    : tab === 'agents' ? <TaskAgentsPanel detail={detail} />
      : tab === 'providers' ? <TaskProvidersPanel detail={detail} />
        : tab === 'tools' ? <TaskToolsPanel detail={detail} />
          : tab === 'results' ? <TaskResultsPanel detail={detail} />
            : tab === 'errors' ? <TaskErrorsPanel detail={detail} /> : <TaskAttemptsPanel detail={detail} />;

  return <section className="flex min-h-0 flex-1 flex-col bg-[var(--nx-bg)]">
    <header className="shrink-0 border-b border-[var(--nx-border)] px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusTone(detail.task.status)}`}>{detail.task.status}</span><span className="text-[11px] text-[var(--nx-text-secondary)]">{detail.task.phase ?? '—'}</span><span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--nx-text-muted)]"><Bot className="h-3 w-3" />{detail.task.agentName ?? detail.task.agentId}</span><span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--nx-text-muted)]"><Activity className="h-3 w-3" />{detail.task.activeAgentCount ?? 0} aktywnych agentów</span><span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--nx-text-muted)]"><Clock3 className="h-3 w-3" />{durationLabel(detail)}</span></div>
        <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-relaxed text-[var(--nx-text)]">{detail.task.prompt}</p>
        <p className="mt-1 truncate font-mono text-[9.5px] text-[var(--nx-text-muted)]">{detail.task.id}</p>
      </div><div className="flex shrink-0 items-center gap-2">{active && <button type="button" onClick={() => void cancel()} disabled={canceling} className="rounded-lg border border-rose-400/20 px-2.5 py-1.5 text-[11px] text-rose-300 hover:bg-rose-500/10 disabled:opacity-50">{canceling ? 'Anulowanie…' : 'Anuluj zadanie'}</button>}<button type="button" onClick={onClose} aria-label="Zamknij szczegóły zadania" className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]"><X className="h-4 w-4" /></button></div></div>
      {actionError && <p role="alert" className="mt-2 text-[11px] text-rose-300">{actionError}</p>}
      <nav aria-label="Zakładki szczegółów zadania" className="nx-scroll mt-4 flex gap-1 overflow-x-auto pb-0.5">{TABS.map((item) => <button key={item.id} type="button" onClick={() => setTab(item.id)} aria-pressed={tab === item.id} className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${tab === item.id ? 'bg-[var(--nx-surface-active)] text-[var(--nx-text)]' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text-secondary)]'}`}>{item.label}</button>)}</nav>
    </header>
    <div className="nx-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{panel}</div>
  </section>;
}
