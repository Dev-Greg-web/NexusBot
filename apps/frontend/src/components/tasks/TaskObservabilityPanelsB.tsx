import { CheckCircle2, Clock3, RotateCcw, XCircle } from 'lucide-react';
import type { TaskObservabilityDetail, TaskObsEvent } from '../../types/taskObservability';
import { EmptyState, SideEffectLabel } from './TaskObservabilityPanelsA';

const s = (p: Record<string, unknown>, k: string) => typeof p[k] === 'string' ? p[k] as string : '';
const n = (p: Record<string, unknown>, k: string) => typeof p[k] === 'number' ? p[k] as number : undefined;
const dateLabel = (value?: string) => value ? new Date(value).toLocaleString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

interface ProviderAttempt {
  key: string; provider: string; modelId: string; executionId: string; attempt: number; status: string;
  startTime?: string; endTime?: string; durationMs?: number; finishReason?: string; errorCategory?: string;
  httpStatus?: number; safeErrorMessage?: string; fallbackTo?: string;
}

function collectProviderAttempts(detail: TaskObservabilityDetail): ProviderAttempt[] {
  const grouped = new Map<string, ProviderAttempt>();
  for (const event of detail.events) {
    const p = event.payload;
    if (event.type === 'task.provider_attempt') {
      const key = `${s(p, 'executionId')}:${n(p, 'attempt') ?? 0}`;
      const row = grouped.get(key) ?? { key, provider: s(p, 'provider'), modelId: s(p, 'modelId'), executionId: s(p, 'executionId'), attempt: n(p, 'attempt') ?? 0, status: 'started' };
      Object.assign(row, { status: s(p, 'status'), startTime: s(p, 'startTime') || row.startTime, endTime: s(p, 'endTime') || undefined, durationMs: n(p, 'durationMs'), finishReason: s(p, 'finishReason'), errorCategory: s(p, 'errorCategory'), httpStatus: n(p, 'httpStatus'), safeErrorMessage: s(p, 'safeErrorMessage') || undefined });
      grouped.set(key, row);
    } else if (event.type === 'task.provider_fallback') {
      const row = [...grouped.values()].at(-1);
      if (row) row.fallbackTo = s(p, 'toModel');
    }
  }
  if (grouped.size) return [...grouped.values()];
  for (const event of detail.events) {
    if (!['agent.working', 'agent.failed', 'agent.completed'].includes(event.type)) continue;
    const provider = s(event.payload, 'provider'), modelId = s(event.payload, 'modelId');
    if (!provider && !modelId) continue;
    grouped.set(event.id, { key: event.id, provider: provider || 'Provider', modelId: modelId || 'model not recorded', executionId: event.runId ?? '—', attempt: 0,
      status: event.type === 'agent.failed' ? 'failed' : event.type === 'agent.completed' ? 'completed' : 'active', startTime: event.createdAt });
  }
  return [...grouped.values()];
}

export function TaskProvidersPanel({ detail }: { detail: TaskObservabilityDetail }) {
  const attempts = collectProviderAttempts(detail);
  if (!attempts.length) return <EmptyState>Historia tego zadania nie zawiera szczegółów wywołań providera.</EmptyState>;
  return <div className="space-y-2.5">{attempts.map((attempt) => <article key={attempt.key} className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
    <div className="flex items-start gap-2.5"><span className="mt-0.5">{attempt.status === 'failed' ? <XCircle className="h-4 w-4 text-rose-400" /> : attempt.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <Clock3 className="h-4 w-4 text-cyan-300" />}</span>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-[12.5px] text-[var(--nx-text)]">{attempt.provider} / {attempt.modelId}</strong><span className="text-[10.5px] text-[var(--nx-text-secondary)]">{attempt.status}</span>{attempt.attempt > 0 && <span className="text-[10px] text-[var(--nx-text-muted)]">próba {attempt.attempt}</span>}</div>
        {attempt.errorCategory && <p className="mt-1 text-[11px] text-rose-300">{attempt.errorCategory}{attempt.httpStatus ? ` · HTTP ${attempt.httpStatus}` : ''}</p>}
        {attempt.finishReason && <p className="mt-1 text-[11px] text-[var(--nx-text-secondary)]">finishReason: {attempt.finishReason}</p>}
        {attempt.safeErrorMessage && <p className="mt-1 text-[11px] text-rose-300">{attempt.safeErrorMessage}</p>}
        {attempt.fallbackTo && <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-amber-300"><RotateCcw className="h-3 w-3" />Przełączenie na {attempt.fallbackTo}</p>}
        <p className="mt-2 text-[10px] text-[var(--nx-text-muted)]">Start {dateLabel(attempt.startTime)} · koniec {dateLabel(attempt.endTime)} · {attempt.durationMs === undefined ? 'czas nieznany' : `${attempt.durationMs} ms`}</p>
        <p className="mt-1 truncate font-mono text-[9.5px] text-[var(--nx-text-muted)]">execution {attempt.executionId}</p>
      </div>
    </div>
  </article>)}</div>;
}

function isToolEvent(event: TaskObsEvent): boolean {
  return event.type === 'task.tool_started' || event.type === 'task.tool_completed' || event.type === 'task.tool_failed';
}

export function TaskToolsPanel({ detail }: { detail: TaskObservabilityDetail }) {
  const events = detail.events.filter(isToolEvent);
  if (!events.length && !detail.tools.length) return <EmptyState>To zadanie nie uruchomiło zarejestrowanych narzędzi.</EmptyState>;
  return <div className="space-y-2.5">
    {events.map((event) => <ToolEventCard key={event.id} event={event} />)}
    {detail.tools.map((tool) => <article key={tool.id} className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-[12px] text-[var(--nx-text)]">{tool.toolName}</strong><span className="text-[10.5px] text-[var(--nx-text-secondary)]">{tool.status}{tool.verified ? ' · verified' : ''}</span></div>
      <p className="mt-1 text-[11px] text-[var(--nx-text-secondary)]">{tool.summary}</p><p className="mt-1 font-mono text-[10px] text-[var(--nx-text-muted)]">{tool.agentName} · {tool.source} · {dateLabel(tool.createdAt)}</p>
      {tool.resultSummary && <p className="mt-2 line-clamp-3 text-[11px] text-[var(--nx-text-secondary)]">Wynik: {tool.resultSummary}</p>}
      {tool.error && <p className="mt-1 text-[11px] text-rose-300">Błąd: {tool.error}</p>}
    </article>)}
  </div>;
}

function ToolEventCard({ event }: { event: TaskObsEvent }) {
  const p = event.payload;
  const failed = event.type === 'task.tool_failed';
  return <article className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-[12px] text-[var(--nx-text)]">{s(p, 'toolName')}</strong><span className={`text-[10.5px] ${failed ? 'text-rose-300' : 'text-[var(--nx-text-secondary)]'}`}>{s(p, 'status')}</span></div>
    <p className="mt-1 text-[11px] text-[var(--nx-text-secondary)]">{s(p, 'summary')}</p>
    <p className="mt-1 font-mono text-[10px] text-[var(--nx-text-muted)]">{event.agentId} · {dateLabel(event.createdAt)} · {n(p, 'durationMs') ?? '—'} ms</p>
    {failed && s(p, 'safeErrorMessage') && <p className="mt-1 text-[11px] text-rose-300">{s(p, 'safeErrorMessage')}</p>}
    {event.type === 'task.tool_started' && <p className="mt-2 text-[10.5px]"><SideEffectLabel state={s(p, 'sideEffectState')} /></p>}
  </article>;
}
