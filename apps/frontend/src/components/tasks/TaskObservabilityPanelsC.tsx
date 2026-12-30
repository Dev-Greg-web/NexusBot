import { AlertTriangle, CheckCircle2, FileText, ShieldAlert } from 'lucide-react';
import type { TaskObservabilityDetail } from '../../types/taskObservability';
import { EmptyState, SideEffectLabel } from './TaskObservabilityPanelsA';

const s = (p: Record<string, unknown>, k: string) => typeof p[k] === 'string' ? p[k] as string : '';
const dateLabel = (value?: string) => value ? new Date(value).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'medium' }) : '—';
const formatSize = (bytes?: number) => bytes === undefined ? 'rozmiar nieznany' : bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

export function TaskResultsPanel({ detail }: { detail: TaskObservabilityDetail }) {
  if (!detail.artifacts.length && !detail.runs.some((run) => run.outputText.trim())) return <EmptyState>Brak zapisanych wyników i plików.</EmptyState>;
  return <div className="space-y-4">
    {detail.artifacts.length > 0 && <section><h3 className="mb-2 text-[12px] font-semibold text-[var(--nx-text)]">Pliki i artefakty</h3><div className="space-y-2">
      {detail.artifacts.map((artifact) => <article key={artifact.id} className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
        <div className="flex items-start gap-2.5"><FileText className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" /><div className="min-w-0 flex-1"><strong className="text-[12px] text-[var(--nx-text)]">{artifact.name}</strong><p className="mt-1 text-[10.5px] text-[var(--nx-text-secondary)]">{artifact.kind} · {formatSize(artifact.sizeBytes)} · {artifact.verificationStatus ?? 'weryfikacja nieznana'}</p>
          {artifact.uri && <p className="mt-2 break-all rounded-lg bg-[var(--nx-bg)] p-2 font-mono text-[10.5px] text-[var(--nx-text-secondary)]">{artifact.uri}</p>}
          <p className="mt-1 text-[10px] text-[var(--nx-text-muted)]">{artifact.toolName ?? 'narzędzie nieznane'} · {dateLabel(artifact.createdAt)}</p>
          {artifact.content && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[10.5px] text-[var(--nx-text-secondary)]">{artifact.content}</pre>}
        </div></div>
      </article>)}
    </div></section>}
    {detail.runs.filter((run) => run.outputText.trim()).map((run) => <section key={run.id}><h3 className="mb-2 text-[12px] font-semibold text-[var(--nx-text)]">Wynik wykonania</h3><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5 text-[11px] leading-relaxed text-[var(--nx-text-secondary)]">{run.outputText}</pre></section>)}
  </div>;
}

function ErrorCard({ title, body, payload, timestamp, sideEffectFallback }: { title: string; body: string; payload: Record<string, unknown>; timestamp: string; sideEffectFallback?: string }) {
  return <article className="rounded-xl border border-rose-400/20 bg-rose-500/[0.045] p-3.5">
    <div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-[12px] text-[var(--nx-text)]">{title}</strong>{s(payload, 'errorCode') && <code className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-200">{s(payload, 'errorCode')}</code>}</div>
      <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] text-rose-200">{body}</p>
      <p className="mt-2 text-[10.5px] text-[var(--nx-text-secondary)]">Etap: {s(payload, 'failingPhase') || s(payload, 'phase') || 'niezapisany'} · provider/model: {[s(payload, 'provider'), s(payload, 'modelId')].filter(Boolean).join(' / ') || 'niezapisane'}</p>
      <p className="mt-1 truncate font-mono text-[9.5px] text-[var(--nx-text-muted)]">execution {s(payload, 'executionId') || '—'} · retry {s(payload, 'retryAttempt') || '—'} · {dateLabel(timestamp)}</p>
      <p className="mt-2 text-[10.5px]"><SideEffectLabel state={s(payload, 'sideEffectState') || sideEffectFallback} /></p>
    </div></div>
  </article>;
}

export function TaskErrorsPanel({ detail }: { detail: TaskObservabilityDetail }) {
  const failures = detail.events.filter((event) => event.type === 'task.failed' || event.type === 'task.tool_failed' || (event.type === 'task.provider_attempt' && event.payload.status === 'failed'));
  const runErrors = detail.runs.filter((run) => run.errorMessage && !failures.some((event) => event.runId === run.id && event.type === 'task.failed'));
  if (!failures.length && !runErrors.length) return <div className="space-y-3"><div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3 text-[12px] text-emerald-200"><CheckCircle2 className="h-4 w-4" />Nie zapisano błędów dla tego zadania.</div><ResumeState detail={detail} /></div>;
  return <div className="space-y-2.5">
    {failures.map((event) => <ErrorCard key={event.id} title={event.type} body={s(event.payload, 'safeErrorMessage') || s(event.payload, 'error') || s(event.payload, 'summary') || 'UNKNOWN_FAILURE'} payload={event.payload} timestamp={event.createdAt} sideEffectFallback={detail.task.sideEffectState} />)}
    {runErrors.map((run) => <ErrorCard key={run.id} title={`Run ${run.status}`} body={run.errorMessage ?? 'UNKNOWN_FAILURE'} payload={{ executionId: run.id }} timestamp={run.finishedAt ?? run.startedAt} sideEffectFallback={detail.task.sideEffectState} />)}
    <ResumeState detail={detail} />
  </div>;
}

function ResumeState({ detail }: { detail: TaskObservabilityDetail }) {
  if (detail.task.status !== 'failed') return null;
  const safe = detail.task.safeToResume;
  return <div className={`rounded-xl border p-3 text-[11.5px] ${safe ? 'border-amber-400/20 bg-amber-400/[0.05] text-amber-100' : 'border-rose-400/20 bg-rose-500/[0.05] text-rose-200'}`}>
    {safe ? <span>Nowe wykonanie byłoby bezpieczne względem zapisanych skutków ubocznych. Runtime nie udostępnia jeszcze wznowienia tego samego zadania.</span> : <span>Bezpieczne wznowienie jest zablokowane: wykonanie narzędzia mogło już wywołać skutki uboczne.</span>}
  </div>;
}

export function TaskAttemptsPanel({ detail }: { detail: TaskObservabilityDetail }) {
  if (!detail.runs.length) return <EmptyState>Nie zapisano prób wykonania.</EmptyState>;
  return <div className="space-y-2.5">{detail.runs.map((run, index) => <article key={run.id} className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
    <div className="flex items-center justify-between gap-2"><strong className="text-[12px] text-[var(--nx-text)]">Próba {detail.runs.length - index}</strong><span className={`text-[10.5px] ${run.status === 'failed' ? 'text-rose-300' : run.status === 'completed' ? 'text-emerald-300' : 'text-[var(--nx-text-secondary)]'}`}>{run.status}</span></div>
    <p className="mt-1 text-[11px] text-[var(--nx-text-secondary)]">{run.providerId || 'Provider nie został zapisany'}{run.modelId ? ` / ${run.modelId}` : ''}</p>
    {run.errorMessage && <p className="mt-2 whitespace-pre-wrap text-[11px] text-rose-300">{run.errorMessage}</p>}
    <p className="mt-2 font-mono text-[9.5px] text-[var(--nx-text-muted)]">{run.id} · {dateLabel(run.startedAt)} – {dateLabel(run.finishedAt)}</p>
    {run.status === 'failed' && <p className="mt-2 inline-flex items-center gap-1 text-[10.5px] text-amber-200"><ShieldAlert className="h-3.5 w-3.5" />{detail.task.sideEffectState === 'possible' ? 'Stan narzędzia niepewny' : 'Brak oznaczonego dispatchu narzędzia'}</p>}
  </article>)}</div>;
}
