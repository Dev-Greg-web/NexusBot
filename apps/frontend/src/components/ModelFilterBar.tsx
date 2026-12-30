import {
  CAPABILITY_FILTER_OPTIONS,
  type ModelCapabilityCategory,
  type ModelPricingFilter,
} from '../utils/modelFilters';

interface ModelFilterBarProps {
  selectedCapabilities: ModelCapabilityCategory[];
  pricing: ModelPricingFilter;
  totalCount: number;
  freeCount: number;
  paidCount: number;
  capabilityCounts: Record<ModelCapabilityCategory, number>;
  onToggleCapability: (cap: ModelCapabilityCategory) => void;
  onClearCapabilities: () => void;
  onChangePricing: (pricing: ModelPricingFilter) => void;
}

export function ModelFilterBar({
  selectedCapabilities,
  pricing,
  totalCount,
  freeCount,
  paidCount,
  capabilityCounts,
  onToggleCapability,
  onClearCapabilities,
  onChangePricing,
}: ModelFilterBarProps) {
  const isAll = selectedCapabilities.length === 0 && pricing === 'all';
  const pillBase =
    'shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer';
  const idleClass =
    'border-white/10 bg-white/[0.02] text-[var(--nx-text-muted)] hover:border-white/20 hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]';

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5" role="group" aria-label="Model capability and pricing filters">
      <button
        type="button"
        onClick={() => {
          onClearCapabilities();
          onChangePricing('all');
        }}
        aria-pressed={isAll}
        className={`${pillBase} ${
          isAll ? 'border-cyan-400/45 bg-cyan-500/20 text-cyan-200' : idleClass
        }`}
      >
        All ({totalCount})
      </button>

      {CAPABILITY_FILTER_OPTIONS.map((opt) => {
        const active = selectedCapabilities.includes(opt.id);
        const count = capabilityCounts[opt.id] ?? 0;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onToggleCapability(opt.id)}
            aria-pressed={active}
            className={`${pillBase} ${
              active ? 'border-cyan-400/45 bg-cyan-500/20 text-cyan-200' : idleClass
            }`}
          >
            {opt.label} ({count})
          </button>
        );
      })}

      <span className="mx-0.5 h-3.5 w-px bg-white/10" aria-hidden="true" />

      <button
        type="button"
        onClick={() => onChangePricing(pricing === 'free' ? 'all' : 'free')}
        aria-pressed={pricing === 'free'}
        className={`${pillBase} ${
          pricing === 'free' ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200' : idleClass
        }`}
      >
        Free ({freeCount})
      </button>
      <button
        type="button"
        onClick={() => onChangePricing(pricing === 'paid' ? 'all' : 'paid')}
        aria-pressed={pricing === 'paid'}
        className={`${pillBase} ${
          pricing === 'paid' ? 'border-amber-400/45 bg-amber-500/20 text-amber-200' : idleClass
        }`}
      >
        Paid ({paidCount})
      </button>
    </div>
  );
}
