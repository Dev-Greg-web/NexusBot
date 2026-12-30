import { AlertCircle, CheckCircle2, Circle, Loader2, ShieldAlert } from 'lucide-react';
import type { TaskObservabilityDetail, TaskObsEvent, TaskParticipant } from '../../types/taskObservability';

const text = (payload: Record<string, unknown>, key: string, fallback = '') => typeof payload[key] === 'string' ? payload[key] as string : fallback;
const value = (payload: Record<string, unknown>, key: string, fallback = '—') => typeof payload[key] === 'number' || typeof payload[key] === 'string' ? String(payload[key]) : fallback;
const dateLabel = (value?: string) => value ? new Date(value).toLocaleString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

function phaseLabel(phase: string): string {
  const labels: Record<string, string> = {
    QUEUED: 'W kolejce', RUNNING: 'Wykonywanie', WAITING_FOR_PROVIDER: 'Oczekiwanie na providera',
    PROVIDER_TIMEOUT: 'Timeout providera', WAITING_FOR_TOOL: 'Uruchamianie narzędzia',
    FALLBACK_ACTIVE: 'Aktywny fallback', RECOVERING: 'Odzyskiwanie', PAUSED: 'Wstrzymane',
    COMPLETED: 'Zakończone', FAILED: 'Nieudane', CANCELLED: 'Anulowane',
  };
  return labels[phase] ?? phase.replaceAll('_', ' ').toLowerCase();
}

function eventLabel(event: TaskObsEvent): string {
  const p = event.payload;
  if (event.type === 'task.created') return 'Zadanie przyjęte do kolejki';
  if (event.type === 'task.started') return 'Agent rozpoczął wykonanie';
  if (event.type === 'task.phase') return `Etap: ${phaseLabel(text(p, 'phase', 'UNKNOWN'))}`;
  if (event.type === 'task.progress') return text(p, 'summary', 'Postęp zadania');
  if (event.type === 'task.retry_scheduled') return `Zaplanowano ponowienie (próba ${value(p, 'retryAttempt')})`;
  if (event.type === 'task.agent_delegated') return `Delegowano zadanie ${text(p, 'childTaskId')} do agenta ${text(p, 'agentId', 'unknown')}`;
  if (event.type === 'task.provider_attempt') return `Wywołanie ${text(p, 'provider')} / ${text(p, 'modelId')} — ${text(p, 'status')}`;
  if (event.type === 'task.provider_fallback') return `Fallback: ${text(p, 'fromModel')} → ${text(p, 'toModel')}`;
  if (event.type === 'task.tool_started') return `Start narzędzia: ${text(p, 'summary', text(p, 'toolName'))}`;
  if (event.type === 'task.tool_completed') return `Narzędzie zakończone: ${text(p, 'summary', text(p, 'toolName'))}`;
  if (event.type === 'task.tool_failed') return `Błąd narzędzia: ${text(p, 'summary', text(p, 'toolName'))}`;
  if (event.type === 'task.artifact_created') return `Utworzono plik: ${text(p, 'name')}`;
  if (event.type === 'task.verification_started') return 'Rozpoczęto weryfikację wyniku';
  if (event.type === 'task.verification_completed') return `Weryfikacja: ${text(p, 'status')}`;
  if (event.type === 'task.emergency_stop') return `Emergency Stop: ${text(p, 'reason', 'wykonanie przerwane')}`;
  if (event.type === 'task.failed') return `Zadanie nieudane: ${text(p, 'errorCode', 'UNKNOWN_FAILURE')}`;
  if (event.type === 'task.cancelled') return 'Zadanie anulowane';
  if (event.type === 'task.completed') return 'Zadanie zakończone';
  if (event.type === 'agent.working') return `Agent pracuje: ${text(p, 'step', 'wykonywanie')}`;
  if (event.type === 'agent.failed') return 'Agent zakończył błędem';
  if (event.type === 'agent.completed') return 'Agent zakończył pracę';
  return event.type;
}

export function TaskTimelinePanel({ detail }: { detail: TaskObservabilityDetail }) {
  if (detail.events.length === 0) return <EmptyState>Brak zapisanych zdarzeń dla tego zadania.</EmptyState>;
  return <div className="space-y-0.5">
    {detail.events.map((event) => <div key={event.id} className="grid grid-cols-[78px_12px_minmax(0,1fr)] gap-3 py-2.5">
      <time className="pt-0.5 text-[11px] tabular-nums text-[var(--nx-text-muted)]">{dateLabel(event.createdAt)}</time>
      <span className="relative flex justify-center"><span className={`mt-1.5 h-2 w-2 rounded-full ${event.type.endsWith('failed') ? 'bg-rose-400' : event.type.endsWith('completed') ? 'bg-emerald-400' : 'bg-cyan-300'}`} /><span className="absolute top-4 h-full w-px bg-[var(--nx-border)]" /></span>
      <div className="min-w-0 border-b border-[var(--nx-border)] pb-2.5">
        <p className="text-[12.5px] text-[var(--nx-text)]">{eventLabel(event)}</p>
        {text(event.payload, 'safeErrorMessage') && <p className="mt-1 text-[11.5px] text-rose-300">{text(event.payload, 'safeErrorMessage')}</p>}
        {event.runId && <p className="mt-1 truncate font-mono text-[10px] text-[var(--nx-text-muted)]">run {event.runId}</p>}
      </div>
    </div>)}
  </div>;
}

function ParticipantNode({ person, allPeople }: { person: TaskParticipant; allPeople: TaskParticipant[] }) {
  const children = allPeople.filter((candidate) => candidate.parentTaskId === person.taskId);
  const icon = person.status === 'failed' ? <AlertCircle className="h-4 w-4 text-rose-400" />
    : person.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-emerald-400" />
      : person.active ? <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> : <Circle className="h-4 w-4 text-[var(--nx-text-muted)]" />;
  return <div className="space-y-2">
    <article className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
      <div className="flex items-start gap-2.5">{icon}<div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><strong className="text-[13px] text-[var(--nx-text)]">{person.name}</strong><span className="rounded-md border border-[var(--nx-border)] px-1.5 py-0.5 text-[10px] text-[var(--nx-text-muted)]">{person.role === 'system_orchestrator' ? 'ORCHESTRATOR' : person.role}</span><span className="text-[10.5px] text-[var(--nx-text-secondary)]">{person.status}</span></div>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--nx-text-secondary)]">{person.assignedTask}</p>
        <p className="mt-2 font-mono text-[10px] text-[var(--nx-text-muted)]">{person.agentId} · {person.taskId}</p>
        <p className="mt-1 text-[10.5px] text-[var(--nx-text-muted)]">Start {dateLabel(person.startedAt)} · koniec {dateLabel(person.finishedAt)} · aktywność {dateLabel(person.lastActivityAt)}</p>
        {person.result && <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[11px] text-[var(--nx-text-secondary)]">Wynik: {person.result}</p>}
        {person.error && <p className="mt-2 text-[11px] text-rose-300">Błąd: {person.error}</p>}
      </div></div>
    </article>
    {children.length > 0 && <div className="ml-4 space-y-2 border-l border-cyan-400/25 pl-3">{children.map((child) => <ParticipantNode key={child.taskId} person={child} allPeople={allPeople} />)}</div>}
  </div>;
}

export function TaskAgentsPanel({ detail }: { detail: TaskObservabilityDetail }) {
  if (!detail.participants.length) return <EmptyState>Nie zapisano uruchomionych agentów dla tego zadania.</EmptyState>;
  const roots = detail.participants.filter((person) => !person.parentTaskId || !detail.participants.some((p) => p.taskId === person.parentTaskId));
  return <div className="space-y-3">{roots.map((root) => <ParticipantNode key={root.taskId} person={root} allPeople={detail.participants} />)}</div>;
}

export function EmptyState({ children }: { children: string }) {
  return <div className="rounded-xl border border-dashed border-[var(--nx-border-strong)] px-4 py-8 text-center text-[12px] text-[var(--nx-text-muted)]">{children}</div>;
}

export function SideEffectLabel({ state }: { state?: string }) {
  if (state === 'possible') return <span className="inline-flex items-center gap-1 text-amber-300"><ShieldAlert className="h-3.5 w-3.5" />Operacja mogła mieć skutki uboczne</span>;
  if (state === 'none') return <span className="text-emerald-300">Brak potwierdzonych skutków ubocznych</span>;
  return <span className="text-amber-200">Stan skutków ubocznych jest nieznany</span>;
}
