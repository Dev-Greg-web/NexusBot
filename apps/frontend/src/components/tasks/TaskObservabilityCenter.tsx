import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, Clock3, ListFilter, Loader2, RotateCw, X, XCircle } from 'lucide-react';
import { subscribeSse } from '../../utils/sseClient';
import { fetchTaskObservability, fetchTaskSummaries } from '../../utils/taskObservabilityApi';
import type { TaskFilter, TaskObservabilityDetail, TaskSummary } from '../../types/taskObservability';
import { TaskObservabilityDetailView } from './TaskObservabilityDetail';

const FILTERS: Array<{ id: TaskFilter; label: string }> = [
  { id: 'all', label: 'Wszystkie' }, { id: 'active', label: 'Aktywne' }, { id: 'queued', label: 'Oczekujące' },
  { id: 'completed', label: 'Zakończone' }, { id: 'failed', label: 'Nieudane' }, { id: 'cancelled', label: 'Anulowane' },
];

function matchesFilter(task: TaskSummary, filter: TaskFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return task.status === 'running';
  if (filter === 'queued') return task.status === 'queued' || task.status === 'retry_wait' || task.status === 'pending';
  return task.status === filter;
}

function duration(task: TaskSummary): string {
  const start = Date.parse(task.createdAt), end = ['running', 'queued', 'retry_wait', 'pending'].includes(task.status) ? Date.now() : Date.parse(task.updatedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function TaskStatusIcon({ status }: { status: string }) {
  if (status === 'completed') return <CheckCircle2 className="h-4 w-4 text-emerald-300" />;
  if (status === 'failed') return <XCircle className="h-4 w-4 text-rose-300" />;
  if (status === 'running') return <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />;
  if (status === 'cancelled') return <AlertCircle className="h-4 w-4 text-zinc-400" />;
  return <Clock3 className="h-4 w-4 text-amber-300" />;
}

function TaskListItem({ task, selected, onSelect }: { task: TaskSummary; selected: boolean; onSelect: () => void }) {
  return <button type="button" onClick={onSelect} aria-current={selected ? 'true' : undefined} className={`w-full rounded-xl border p-3 text-left transition-colors ${selected ? 'border-cyan-400/35 bg-cyan-400/[0.07]' : 'border-transparent hover:border-[var(--nx-border)] hover:bg-[var(--nx-surface-hover)]'}`}>
    <div className="flex items-start gap-2.5"><TaskStatusIcon status={task.status} /><div className="min-w-0 flex-1">
      <p className="line-clamp-2 text-[12px] font-medium leading-relaxed text-[var(--nx-text)]">{task.prompt}</p>
      <p className="mt-1 truncate text-[10.5px] text-[var(--nx-text-secondary)]">{task.agentName ?? task.agentId}{task.activeAgentCount ? ` · ${task.activeAgentCount} aktywnych agentów` : ''}</p>
      <p className="mt-1 truncate font-mono text-[9px] text-[var(--nx-text-muted)]">{task.id}</p>
      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[var(--nx-text-muted)]"><span>{task.phase ?? task.status}</span><span>{duration(task)} · {new Date(task.lastActivityAt ?? task.updatedAt).toLocaleTimeString('pl-PL')}</span></div>
      {(task.safeLastError || task.lastError) && <p className="mt-1.5 line-clamp-2 text-[10px] text-rose-300">{task.safeLastError ?? task.lastError}</p>}
    </div></div>
  </button>;
}

export function TaskObservabilityCenter({ initialTaskId, onClose, embedded = false }: { initialTaskId?: string | null; onClose?: () => void; embedded?: boolean }) {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialTaskId ?? null);
  const [detail, setDetail] = useState<TaskObservabilityDetail | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visibleTasks = useMemo(() => tasks.filter((task) => matchesFilter(task, filter)), [tasks, filter]);

  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const listTimerRef = useRef<number | null>(null);
  const detailTimerRef = useRef<number | null>(null);

  const refreshList = useCallback(async () => {
    listAbortRef.current?.abort();
    const ctrl = new AbortController();
    listAbortRef.current = ctrl;
    try {
      const next = await fetchTaskSummaries(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setTasks(next); setError(null);
    } catch (err) {
      if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : 'Nie udało się pobrać zadań.');
    } finally {
      if (!ctrl.signal.aborted) setLoadingList(false);
    }
  }, []);
  const refreshDetail = useCallback(async (taskId: string) => {
    detailAbortRef.current?.abort();
    const ctrl = new AbortController();
    detailAbortRef.current = ctrl;
    setLoadingDetail(true);
    try {
      const next = await fetchTaskObservability(taskId, ctrl.signal);
      if (ctrl.signal.aborted || selectedIdRef.current !== taskId) return;
      setDetail(next); setError(null);
    } catch (err) {
      if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : 'Nie udało się pobrać szczegółów zadania.');
    } finally {
      if (!ctrl.signal.aborted) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
    const scheduleList = () => {
      if (listTimerRef.current) window.clearTimeout(listTimerRef.current);
      listTimerRef.current = window.setTimeout(() => { listTimerRef.current = null; void refreshList(); }, 250);
    };
    const scheduleDetail = (taskId: string) => {
      if (detailTimerRef.current) window.clearTimeout(detailTimerRef.current);
      detailTimerRef.current = window.setTimeout(() => { detailTimerRef.current = null; if (selectedIdRef.current === taskId) void refreshDetail(taskId); }, 250);
    };
    const unsubscribe = subscribeSse((event) => {
      const matchesTask = typeof event.taskId === 'string' && event.taskId === selectedIdRef.current;
      if (!event.type?.startsWith('task.') && !matchesTask) return;
      scheduleList();
      if (matchesTask && selectedIdRef.current) scheduleDetail(selectedIdRef.current);
    }, { onOpen: () => { scheduleList(); if (selectedIdRef.current) scheduleDetail(selectedIdRef.current); } });
    const fallback = window.setInterval(() => { void refreshList(); if (selectedIdRef.current) void refreshDetail(selectedIdRef.current); }, 8000);
    return () => {
      unsubscribe();
      window.clearInterval(fallback);
      if (listTimerRef.current) window.clearTimeout(listTimerRef.current);
      if (detailTimerRef.current) window.clearTimeout(detailTimerRef.current);
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [refreshDetail, refreshList]);

  useEffect(() => { if (selectedId) void refreshDetail(selectedId); else setDetail(null); }, [refreshDetail, selectedId]);
  useEffect(() => {
    if (embedded || !onClose) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [embedded, onClose]);

  const innerContent = (
    <section role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : 'true'} aria-label="Task Observability Center" className={embedded ? 'flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#0A0A0C]' : 'flex min-h-0 w-full max-w-[1440px] flex-col overflow-hidden rounded-none border border-white/[0.1] bg-[#0A0A0C] shadow-2xl shadow-black/60 sm:rounded-2xl'}>
      <header className="flex shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#0D0D11] px-4 py-3.5 sm:px-5"><div className="flex items-center gap-2.5"><div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#3B82F6]"><Activity className="h-4 w-4" /></div><div><h2 className="text-[14px] font-semibold text-zinc-100">Task Observability Center</h2><p className="text-[10.5px] text-zinc-400">Rzeczywisty przebieg, providery, narzędzia i wyniki</p></div></div><div className="flex items-center gap-2"><button type="button" onClick={() => { void refreshList(); if (selectedId) void refreshDetail(selectedId); }} aria-label="Odśwież" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20] cursor-pointer"><RotateCw className="h-3.5 w-3.5" /></button>{!embedded && onClose && <button type="button" onClick={onClose} aria-label="Zamknij centrum zadań" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1B1B20] px-2.5 text-[12px] font-medium text-zinc-200 transition-colors hover:border-white/[0.2] hover:bg-white/[0.1] hover:text-white cursor-pointer"><X className="h-3.5 w-3.5" /><span>Zamknij</span></button>}</div></header>
      <div className="flex min-h-0 flex-1">
        <aside className={`${selectedId ? 'hidden lg:flex' : 'flex'} w-full shrink-0 flex-col border-r border-white/[0.08] bg-[#0F0F13] lg:w-[330px]`}>
          <div className="border-b border-white/[0.08] p-3"><div className="mb-2 flex items-center gap-1.5 text-[10px] text-zinc-400"><ListFilter className="h-3.5 w-3.5" />Filtruj zadania</div><div className="flex flex-wrap gap-1">{FILTERS.map((item) => <button key={item.id} type="button" onClick={() => setFilter(item.id)} aria-pressed={filter === item.id} className={`rounded-md px-2 py-1 text-[10px] cursor-pointer ${filter === item.id ? 'bg-[#3B82F6]/20 text-blue-200' : 'text-zinc-400 hover:bg-white/[0.06]'}`}>{item.label}</button>)}</div></div>
          <div className="nx-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2">{loadingList && tasks.length === 0 ? <p className="p-4 text-center text-[11px] text-zinc-400">Ładowanie zadań…</p> : visibleTasks.length ? visibleTasks.map((task) => <TaskListItem key={task.id} task={task} selected={task.id === selectedId} onSelect={() => setSelectedId(task.id)} />) : <p className="p-5 text-center text-[11px] text-zinc-500">Brak zadań w tym filtrze.</p>}</div>
          <div className="border-t border-white/[0.08] px-3 py-2 text-[10px] text-zinc-500">{tasks.length} zapisanych zadań · aktualizacje live</div>
        </aside>
        <main className={`${selectedId ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col bg-[#0A0A0C]`}>
          {selectedId && <button type="button" onClick={() => setSelectedId(null)} className="border-b border-white/[0.08] px-3 py-2 text-left text-[11px] text-blue-300 lg:hidden cursor-pointer">← Lista zadań</button>}
          {error && !detail && <div role="alert" className="m-4 rounded-lg border border-rose-400/20 bg-rose-500/[0.06] p-3 text-[11px] text-rose-200">{error}</div>}
          {loadingDetail && detail?.task.id !== selectedId ? <div className="m-auto inline-flex items-center gap-2 text-[12px] text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" />Ładowanie szczegółów…</div>
            : detail && detail.task.id === selectedId ? <TaskObservabilityDetailView detail={detail} onClose={() => setSelectedId(null)} onRefresh={() => { void refreshDetail(detail.task.id); void refreshList(); }} />
              : error ? null : <div className="m-auto max-w-sm px-6 text-center"><Activity className="mx-auto h-6 w-6 text-[#3B82F6]/70" /><p className="mt-3 text-[13px] font-medium text-zinc-100">Wybierz zadanie</p><p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">Historia pozostaje dostępna po zamknięciu karty i ponownym otwarciu aplikacji.</p></div>}
        </main>
      </div>
    </section>
  );

  if (embedded) return innerContent;
  return <div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-black/60 p-0 backdrop-blur-[2px] sm:inset-4 sm:p-1" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && onClose) onClose(); }}>{innerContent}</div>;
}
