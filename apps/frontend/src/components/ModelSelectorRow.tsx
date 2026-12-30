import { Check } from 'lucide-react';
import { shouldShowSubId, type GroupedModel } from '../utils/modelGrouping';
import type { ModelHealthTone } from './ModelSelectorTrigger';

interface ModelSelectorRowProps {
  group: GroupedModel;
  isActive: boolean;
  statusTone?: ModelHealthTone;
  onSelect: (group: GroupedModel) => void;
}

function badgeClass(badge: string): string {
  if (badge === 'Free') return 'bg-emerald-500/15 text-emerald-400';
  if (badge === 'Pro') return 'bg-blue-500/15 text-blue-400';
  if (badge === 'Exp') return 'bg-amber-500/15 text-amber-400';
  return 'bg-[var(--nx-surface-active)] text-[var(--nx-text-muted)]';
}

const DOT_CLASS: Record<ModelHealthTone, string> = {
  ok: 'bg-emerald-400',
  cooldown: 'bg-amber-400',
  missing: 'bg-rose-400',
};

export function ModelSelectorRow({ group, isActive, statusTone, onSelect }: ModelSelectorRowProps) {
  const showSub = shouldShowSubId(group.displayName, group.baseModelId);
  return (
    <button
      type="button"
      onClick={() => onSelect(group)}
      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
        isActive
          ? 'border-cyan-500/50 bg-cyan-500/10 text-[var(--nx-text)]'
          : 'border-transparent text-[var(--nx-text-secondary)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {statusTone && (
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[statusTone]}`}
              title={
                statusTone === 'ok'
                  ? 'Available'
                  : statusTone === 'cooldown'
                    ? 'On cooldown'
                    : 'API key missing'
              }
            />
          )}
          <span className="truncate text-[12.5px] font-medium">{group.displayName}</span>
          {group.badge && (
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold leading-none ${badgeClass(group.badge)}`}>
              {group.badge}
            </span>
          )}
        </div>
        {showSub && (
          <p className="truncate pl-3 text-[10.5px] text-[var(--nx-text-muted)]">{group.baseModelId}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {group.availableEfforts.length > 0 && (
          <span className="rounded bg-[var(--nx-bg)] px-1.5 py-0.5 text-[9.5px] text-[var(--nx-text-muted)]">
            {group.availableEfforts.length} lvls
          </span>
        )}
        {group.context && <span className="text-[10px] text-[var(--nx-text-muted)]">{group.context}</span>}
        {isActive && <Check className="h-3.5 w-3.5 text-cyan-400" />}
      </div>
    </button>
  );
}
