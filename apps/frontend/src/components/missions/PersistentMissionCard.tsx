import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  FileText,
  GitBranch,
  Pause,
  Play,
  ShieldAlert,
  StepForward,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { PersistentExecutionMode, PersistentMission } from '../../utils/missionsApi';
import { MarkdownRenderer } from '../chat/MarkdownRenderer';

const STATUS_META: Record<PersistentMission['status'], { label: string; cls: string; barCls: string }> = {
  running: {
    label: 'Pracuje',
    cls: 'border-blue-400/35 bg-blue-500/15 text-blue-200',
    barCls: 'bg-blue-400',
  },
  paused: {
    label: 'Pauza',
    cls: 'border-amber-400/35 bg-amber-500/15 text-amber-200',
    barCls: 'bg-amber-400',
  },
  awaiting_approval: {
    label: 'Oczekuje na zgodę',
    cls: 'border-orange-400/45 bg-orange-500/20 text-orange-200',
    barCls: 'bg-orange-400',
  },
  completed: {
    label: 'Zakończona',
    cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
    barCls: 'bg-emerald-400',
  },
  failed: {
    label: 'Błąd',
    cls: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
    barCls: 'bg-rose-400',
  },
  cancelled: {
    label: 'Anulowana',
    cls: 'border-zinc-500/35 bg-zinc-500/15 text-zinc-300',
    barCls: 'bg-zinc-500',
  },
};

const MODE_BADGE: Record<PersistentExecutionMode, { label: string; cls: string }> = {
  autonomous: { label: 'Autonomiczny', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' },
  monitor: { label: 'Obserwacja', cls: 'border-sky-500/30 bg-sky-500/10 text-sky-300' },
  supervised: { label: 'Wymagaj zgody', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-300' },
};

interface PersistentMissionCardProps {
  mission: PersistentMission;
  busy: boolean;
  showReport: boolean;
  onAction: (id: string, op: 'pause' | 'resume' | 'approve' | 'run-now' | 'complete' | 'cancel') => void;
  onToggleReport: (id: string) => void;
  onDelete: (id: string) => void;
}

export function PersistentMissionCard({
  mission: m,
  busy,
  showReport,
  onAction,
  onToggleReport,
  onDelete,
}: PersistentMissionCardProps) {
  const meta = STATUS_META[m.status];
  const mode = MODE_BADGE[m.executionMode ?? 'autonomous'];
  const plan = m.checkpoint.plan ?? [];
  const passedCount = plan.filter((s) => s.status === 'passed').length;
  const selfCorrectedCount = plan.filter((s) => s.status === 'passed' && s.selfCorrected).length;
  const blockedCount = plan.filter((s) => s.status === 'blocked').length;
  const handledCount = passedCount + blockedCount;

  const pct =
    m.status === 'completed'
      ? 100
      : plan.length > 0 && m.executionMode !== 'monitor'
        ? Math.round((handledCount / plan.length) * 100)
        : Math.min(100, Math.round((m.iterationCount / Math.max(1, m.maxIterations)) * 100));

  const lastEntry = m.checkpoint.history?.[m.checkpoint.history.length - 1];
  const lastLesson = m.checkpoint.lessonsLearned?.[m.checkpoint.lessonsLearned.length - 1];

  return (
    <div
      data-testid={`mission-card-${m.id}`}
      className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 text-xs text-zinc-200"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}>
              {meta.label}
            </span>
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${mode.cls}`}>
              {mode.label}
            </span>
            {m.workspaceBranch && (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#0D0D10] px-2 py-0.5 text-[10px] text-zinc-300">
                <GitBranch className="h-2.5 w-2.5" /> {m.workspaceBranch}
              </span>
            )}
            <span className="truncate font-semibold text-zinc-100">{m.title}</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            Iteracje: {m.iterationCount}/{m.maxIterations}
            {plan.length > 0 && m.executionMode !== 'monitor' && (
              <>
                {' · '}
                <span className="text-emerald-300">{passedCount}/{plan.length} passed</span>
                {selfCorrectedCount > 0 && <span className="text-amber-300"> · {selfCorrectedCount} self-corrected</span>}
                {blockedCount > 0 && <span className="text-rose-300"> · {blockedCount} blocked</span>}
              </>
            )}
            {m.checkpoint.lastProvider && m.checkpoint.lastModelId && (
              <>
                {' · '}
                <span className="text-zinc-300">{m.checkpoint.lastProvider}/{m.checkpoint.lastModelId}</span>
              </>
            )}
            {' · '}
            {m.tokensUsed}/{m.tokenBudget} tok
            {' · '}
            {m.intervalMinutes === 0 ? 'Tryb ciągły' : `Co ${m.intervalMinutes} min`}
            {' · Do: '}
            {new Date(m.endsAt).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {m.status === 'awaiting_approval' && (
            <>
              <button type="button" disabled={busy} onClick={() => onAction(m.id, 'approve')} className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-orange-500 cursor-pointer">
                <ShieldAlert className="h-3 w-3" /> Zatwierdź
              </button>
              <button type="button" disabled={busy} onClick={() => onAction(m.id, 'cancel')} className="inline-flex items-center gap-1 rounded-lg border border-zinc-500/40 bg-zinc-700/30 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-600/40 cursor-pointer">
                Anuluj
              </button>
            </>
          )}
          {m.status === 'running' && (
            <button type="button" disabled={busy} onClick={() => onAction(m.id, 'pause')} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] hover:bg-white/10 cursor-pointer">
              <Pause className="h-3 w-3" /> Pauza
            </button>
          )}
          {m.status === 'paused' && (
            <button type="button" disabled={busy} onClick={() => onAction(m.id, 'resume')} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/25 cursor-pointer">
              <Play className="h-3 w-3" /> Wznów
            </button>
          )}
          {(m.status === 'running' || m.status === 'paused') && (
            <button type="button" disabled={busy} onClick={() => onAction(m.id, 'run-now')} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/20 cursor-pointer">
              <StepForward className="h-3 w-3" /> Uruchom krok teraz
            </button>
          )}
          {m.status !== 'completed' && m.status !== 'cancelled' ? (
            <button type="button" disabled={busy} onClick={() => onAction(m.id, 'complete')} className="inline-flex items-center gap-1 rounded-lg border border-blue-400/30 bg-blue-500/15 px-2 py-1 text-[11px] text-blue-200 hover:bg-blue-500/25 cursor-pointer">
              <CheckCircle2 className="h-3 w-3" /> Zakończ i pokaż raport
            </button>
          ) : m.finalReport && (
            <button type="button" onClick={() => onToggleReport(m.id)} className="inline-flex items-center gap-1 rounded-lg border border-blue-400/30 bg-blue-500/15 px-2 py-1 text-[11px] text-blue-200 hover:bg-blue-500/25 cursor-pointer">
              <FileText className="h-3 w-3" /> {showReport ? 'Ukryj raport' : 'Pokaż raport'}
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => onDelete(m.id)} title="Usuń misję" className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-1.5 py-1 text-[11px] text-zinc-400 hover:border-rose-500/30 hover:text-rose-300 cursor-pointer">
            <Trash2 className="h-3.5 w-3.5" /> Usuń
          </button>
        </div>
      </div>

      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div className={`h-full transition-all ${meta.barCls}`} style={{ width: `${pct}%` }} />
      </div>

      {plan.length > 0 && m.executionMode !== 'monitor' && (
        <ul className="mt-2.5 space-y-1 rounded-lg border border-white/[0.06] bg-[#0D0D10]/70 p-2">
          {plan.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5 text-[11px]">
              {s.status === 'passed' && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />}
              {s.status === 'blocked' && <XCircle className="h-3 w-3 shrink-0 text-rose-400" />}
              {s.status === 'awaiting_approval' && <AlertTriangle className="h-3 w-3 shrink-0 text-orange-400" />}
              {(s.status === 'pending' || s.status === 'running') && <Circle className="h-3 w-3 shrink-0 text-zinc-500" />}
              <span className={s.status === 'passed' ? 'text-zinc-200' : s.status === 'blocked' ? 'text-rose-200' : 'text-zinc-400'}>
                {s.title}
              </span>
              {s.selfCorrected && <span className="rounded bg-amber-500/15 px-1 text-[9.5px] text-amber-300">self-corrected</span>}
              {s.status === 'blocked' && <span className="rounded bg-rose-500/15 px-1 text-[9.5px] text-rose-300">blocked</span>}
            </li>
          ))}
        </ul>
      )}

      {m.checkpoint.pendingReason && (
        <p className="mt-2 rounded-lg border border-orange-500/25 bg-orange-500/10 px-2.5 py-1.5 text-[11px] text-orange-200">
          {m.checkpoint.pendingReason}
        </p>
      )}
      {lastLesson && (
        <p className="mt-1.5 text-[11px] text-amber-200/90">Lekcja: {lastLesson}</p>
      )}
      {lastEntry && (
        <p className="mt-1 truncate text-[11px] text-zinc-400">
          Ostatni wpis (#{lastEntry.iteration}): {lastEntry.summary}
        </p>
      )}
      {showReport && m.finalReport && (
        <div data-testid={`mission-report-${m.id}`} className="mt-2.5 rounded-xl border border-white/[0.08] bg-[#0D0D10] p-3.5">
          <MarkdownRenderer content={m.finalReport} />
        </div>
      )}
    </div>
  );
}
