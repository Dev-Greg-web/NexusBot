import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { DelegationRecord } from '../../types/ai';

export interface ProactiveSuggestion {
  label: string;
  targetBotId?: string;
}

export function parseProactiveSuggestions(content: string): {
  cleanContent: string;
  suggestions: ProactiveSuggestion[];
} {
  const suggestions: ProactiveSuggestion[] = [];
  const regex = /\[Proactive suggestion:\s*([^\]]+)\]/gi;
  const cleanContent = content
    .replace(regex, (_match, raw: string) => {
      const parts = raw.split('|').map((p) => p.trim());
      const label = parts[0] ?? '';
      const targetPart = parts.find((p) => /^target:/i.test(p));
      const targetBotId = targetPart ? targetPart.replace(/^target:/i, '').trim() : undefined;
      if (label) suggestions.push({ label, targetBotId: targetBotId || undefined });
      return '';
    })
    .replace(/<delegate\s+to=["'][^"']+["']\s+task=["'][^"']+["']\s*\/?>/gi, '')
    .trim();
  return { cleanContent, suggestions };
}

interface BotDelegationCardProps {
  delegation: DelegationRecord;
  onOpenBotChat?: (botId: string) => void;
}

export function BotDelegationCard({ delegation, onOpenBotChat }: BotDelegationCardProps) {
  const [expanded, setExpanded] = useState(false);
  const isWorking = delegation.status === 'working';
  const isDone = delegation.status === 'done';

  return (
    <div className="mb-2 w-full max-w-[92%] overflow-hidden rounded-xl border border-white/10 bg-[var(--nx-surface)]/85">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-[var(--nx-text)]">
          <span className="truncate">{delegation.fromBotName}</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
          <span className="truncate text-cyan-300">{delegation.targetBotName}</span>
          <span
            className={`ml-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              isWorking
                ? 'border-cyan-400/30 bg-cyan-500/10 text-cyan-300'
                : isDone
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-400/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {isWorking ? (
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
              </span>
            ) : isDone ? (
              <CheckCircle2 className="h-2.5 w-2.5" />
            ) : (
              <AlertTriangle className="h-2.5 w-2.5" />
            )}
            {isWorking ? `Pracuje: ${delegation.targetBotName}...` : isDone ? 'Gotowe' : 'Błąd'}
          </span>
        </div>

        {onOpenBotChat && (
          <button
            type="button"
            onClick={() => onOpenBotChat(delegation.targetBotId)}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[10.5px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:border-cyan-400/40 hover:text-cyan-200 cursor-pointer"
          >
            <ExternalLink className="h-2.5 w-2.5" />
            Otwórz czat {delegation.targetBotName}
          </button>
        )}
      </div>

      <p className="border-t border-white/[0.06] px-3 py-1.5 text-[11.5px] text-[var(--nx-text-secondary)]">
        {delegation.task}
      </p>

      {(delegation.result || delegation.error) && (
        <div className="border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] cursor-pointer"
          >
            {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {delegation.error ? 'Szczegóły błędu' : 'Podgląd zwróconego wyniku'}
          </button>
          {expanded && (
            <div className="nx-scroll max-h-48 overflow-y-auto border-t border-white/[0.05] bg-[var(--nx-bg)]/50 px-3 py-2 font-mono text-[11px] whitespace-pre-wrap text-[var(--nx-text-secondary)]">
              {delegation.error || delegation.result}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ProactiveSuggestionPills({
  suggestions,
  onRun,
}: {
  suggestions: ProactiveSuggestion[];
  onRun: (label: string, targetBotId?: string) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5 px-1">
      {suggestions.map((s, idx) => (
        <button
          key={`${s.label}-${idx}`}
          type="button"
          onClick={() => onRun(s.label, s.targetBotId)}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/10 px-2.5 text-[11px] font-medium text-violet-200 transition-colors hover:bg-violet-500/20 cursor-pointer"
        >
          <Sparkles className="h-3 w-3 text-violet-300" />
          {s.label}
        </button>
      ))}
    </div>
  );
}
