import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Terminal,
} from 'lucide-react';
import type { ThinkingStep } from '../types/thinking';
import { normalizeThinkingSteps, type NormalizedThinkingStep } from '../utils/thinkingParser';

interface ThinkingTimelineProps {
  steps: ThinkingStep[];
  isStreaming?: boolean;
  hasError?: boolean;
}

function StepIcon({ step }: { step: NormalizedThinkingStep }) {
  if (step.status === 'pending') {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-400" aria-hidden="true" />;
  }
  if (step.status === 'error' || step.kind === 'tool_error') {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />;
  }
  if (step.kind === 'tool_call') {
    return <Terminal className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />;
  }
  return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400/90" aria-hidden="true" />;
}

export function ThinkingTimeline({ steps, isStreaming = false, hasError = false }: ThinkingTimelineProps) {
  const normalized = useMemo(() => normalizeThinkingSteps(steps, isStreaming), [steps, isStreaming]);
  const [isOpen, setIsOpen] = useState(isStreaming);
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});

  // Auto-open while streaming; collapse when finished for clean reading
  useEffect(() => {
    setIsOpen(isStreaming);
  }, [isStreaming]);

  if (normalized.length === 0) return null;

  const errorCount = normalized.filter((s) => s.status === 'error' || s.kind === 'tool_error').length;
  const lastPresCreate = [...normalized].reverse().find((s) => s.toolId === 'presentation_create');
  const presCreateFailed = Boolean(
    lastPresCreate && (lastPresCreate.status === 'error' || lastPresCreate.kind === 'tool_error' || /Presentation spec validation failed/i.test(lastPresCreate.summary)),
  );
  const isFailed = hasError || presCreateFailed;
  const stepWord =
    normalized.length === 1 ? 'kroku' : 'krokach';
  const summaryLabel = isStreaming
    ? `Analizowanie… (${normalized.length} ${normalized.length === 1 ? 'krok' : 'kroki'})`
    : isFailed
      ? `Przerwano z błędem (${normalized.length} ${normalized.length === 1 ? 'krok' : 'kroków'})`
      : `Przeanalizowano w ${normalized.length} ${stepWord}`;

  const toggleDetails = (id: string) => {
    setExpandedDetails((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="mb-2 w-full max-w-[88%] overflow-hidden rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)]/70">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-[var(--nx-text-secondary)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
      >
        {isStreaming ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" aria-hidden="true" />
        ) : (
          <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--nx-text-muted)]" aria-hidden="true" />
        )}
        <span className="font-medium text-[var(--nx-text-secondary)]">{summaryLabel}</span>
        {isFailed && !isStreaming && (
          <span className="rounded-md border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-400">
            FAILED
          </span>
        )}
        {errorCount > 0 && !isFailed && (
          <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-400">
            {errorCount} {errorCount === 1 ? 'korekta' : 'korekty'}
          </span>
        )}
        <span className="ml-auto text-[var(--nx-text-muted)]">
          {isOpen ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </span>
      </button>

      {isOpen && (
        <div className="border-t border-[var(--nx-border)] px-3 py-2.5 space-y-2">
          {normalized.map((step) => {
            const hasDetails = Boolean(step.details);
            const detailsOpen = Boolean(expandedDetails[step.id]);
            const isErr = step.status === 'error' || step.kind === 'tool_error';

            return (
              <div
                key={step.id}
                className={`rounded-lg border px-2.5 py-2 ${
                  isErr
                    ? 'border-amber-500/20 bg-amber-500/[0.04]'
                    : 'border-[var(--nx-border)] bg-[var(--nx-bg)]/50'
                }`}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-[2px] flex h-4 w-4 shrink-0 items-center justify-center rounded-md bg-[var(--nx-surface-active)] font-mono text-[10px] font-semibold text-[var(--nx-text-secondary)]">
                    {step.number}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StepIcon step={step} />
                      <span className="text-[11.5px] font-semibold text-[var(--nx-text)]">
                        {step.title}
                      </span>
                      {step.toolId && (
                        <span className="rounded bg-[var(--nx-surface-active)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--nx-text-secondary)]">
                          {step.toolId}
                        </span>
                      )}
                      {step.verified === true && !isErr && !isFailed && !isStreaming && (
                        <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                          Zweryfikowano
                        </span>
                      )}
                      {step.startedAt && (
                        <span className="ml-auto font-mono text-[10px] text-[var(--nx-text-muted)]">
                          {new Date(step.startedAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </span>
                      )}
                    </div>
                    {step.reason && (
                      <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">
                        Powód: {step.reason}
                      </p>
                    )}
                    <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--nx-text-secondary)] break-words">
                      {step.summary}
                    </p>
                    {step.resultSummary && step.resultSummary !== step.summary && (
                      <p className="mt-1 text-[11.5px] text-[var(--nx-text-muted)] break-words">
                        Wynik: {step.resultSummary}
                      </p>
                    )}

                    {hasDetails && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => toggleDetails(step.id)}
                          aria-expanded={detailsOpen}
                          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-medium text-[var(--nx-text-muted)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
                        >
                          {detailsOpen ? (
                            <ChevronDown className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{detailsOpen ? 'Ukryj szczegóły / log' : 'Pokaż szczegóły / log'}</span>
                        </button>
                        {detailsOpen && (
                          <pre className="nx-scroll mt-1.5 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--nx-code-border)] bg-[var(--nx-code-bg)] p-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-300">
                            {step.details}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
