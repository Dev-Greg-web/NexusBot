import { Gauge } from 'lucide-react';
import { EFFORT_LABELS, type EffortLevel } from '../utils/modelGrouping';

interface EffortSelectorProps {
  availableEfforts: EffortLevel[];
  value: EffortLevel | null;
  onChange: (effort: EffortLevel) => void;
  compact?: boolean;
  supported?: boolean;
  unsupportedReason?: string;
}

const DEFAULT_API_EFFORTS: EffortLevel[] = ['low', 'medium', 'high'];

export function EffortSelector({
  availableEfforts,
  value,
  onChange,
  compact = false,
  supported = true,
  unsupportedReason = 'Ten model nie obsługuje osobnego parametru reasoning effort — używa trybu Auto.',
}: EffortSelectorProps) {
  const levels = availableEfforts.length > 0 ? availableEfforts : DEFAULT_API_EFFORTS;

  if (!supported && availableEfforts.length === 0) {
    return (
      <span
        role="status"
        aria-label="Effort: Auto (nieobsługiwany przez ten model)"
        title={unsupportedReason}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-[var(--nx-bg)]/50 px-2 text-[10.5px] font-medium text-[var(--nx-text-muted)]"
      >
        <Gauge className="h-3 w-3 opacity-70" />
        <span className="hidden sm:inline">Effort:</span> Auto
      </span>
    );
  }

  return (
    <div
      role="group"
      aria-label="Reasoning effort"
      className="flex shrink-0 items-center gap-1.5"
    >
      {!compact && (
        <span className="flex items-center gap-1 text-[10.5px] font-medium text-[var(--nx-text-muted)]">
          <Gauge className="h-3 w-3" />
          Effort
        </span>
      )}
      <div className="inline-flex rounded-lg border border-[var(--nx-border)] bg-[var(--nx-bg)] p-0.5">
        {levels.map((level) => {
          const active = level === (value ?? 'medium');
          return (
            <button
              key={level}
              type="button"
              onClick={() => onChange(level)}
              aria-pressed={active}
              title={`Ustaw poziom effort: ${EFFORT_LABELS[level]}`}
              className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer sm:px-2 ${
                active
                  ? 'bg-blue-500/20 text-blue-300 shadow-xs'
                  : 'text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
              }`}
            >
              {EFFORT_LABELS[level]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
