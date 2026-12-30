import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Globe, Loader2, Rocket, RotateCcw, Search, Sparkles } from 'lucide-react';
import { useModelCatalog } from '../hooks/useModelCatalog';
import { MODEL_CATEGORIES, type ModelProviderKey } from '../services/models';
import { isDeprecatedModelId } from '../utils/deprecatedModels';
import {
  classifyModel,
  computeFilterCounts,
  DEFAULT_MODEL_FILTERS,
  getApiEffortOptions,
  matchesModelFilters,
  supportsApiEffortParam,
  type ModelCapabilityCategory,
  type ModelClassification,
  type ModelFilterState,
} from '../utils/modelFilters';
import { resolveDefaultEffort, splitEffortSuffix, type EffortLevel, type GroupedModel } from '../utils/modelGrouping';
import { getEffortForModel } from '../utils/storage';
import { EffortSelector } from './EffortSelector';
import { ModelFilterBar } from './ModelFilterBar';
import { ModelSelectorRow } from './ModelSelectorRow';
import { ModelSelectorTrigger, type ModelHealthTone } from './ModelSelectorTrigger';

interface ModelSelectorProps {
  selectedModelId: string | null;
  selectedEffort: EffortLevel | null;
  onSelectModel: (model: GroupedModel, effort: EffortLevel | null) => void;
  disabled?: boolean;
  hideInlineEffort?: boolean;
}

const DOT_TONE: Record<ModelHealthTone, string> = {
  ok: 'bg-emerald-400',
  cooldown: 'bg-amber-400',
  missing: 'bg-rose-400',
};

function ProviderIcon({ provider, className }: { provider: ModelProviderKey; className?: string }) {
  if (provider === 'google-gemini') return <Sparkles className={className} />;
  if (provider === 'openrouter') return <Globe className={className} />;
  return <Rocket className={className} />;
}

export function ModelSelector({
  selectedModelId,
  selectedEffort,
  onSelectModel,
  disabled,
}: ModelSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [filters, setFilters] = useState<ModelFilterState>(DEFAULT_MODEL_FILTERS);
  const rootRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { groups: rawGroups, loading, loadedOnce, liveCount, providers, providerHealthMap, getModelHealth, refreshHealth, refreshModels } =
    useModelCatalog();
  const groups = useMemo(
    () => rawGroups.filter((g) => !isDeprecatedModelId(g.baseModelId, g.displayName)),
    [rawGroups],
  );

  useEffect(() => {
    if (!isOpen) return;
    void refreshHealth();
    void refreshModels();
    const raf = window.requestAnimationFrame(() => searchRef.current?.focus());
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setIsOpen(false); setFilters((p) => ({ ...p, query: '' })); } };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (sheetRef.current?.contains(target)) return;
      setIsOpen(false);
      setFilters((p) => ({ ...p, query: '' }));
    };
    window.addEventListener('keydown', onKey); window.addEventListener('mousedown', onPointerDown);
    return () => { window.cancelAnimationFrame(raf); window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onPointerDown); };
  }, [isOpen, refreshHealth, refreshModels]);

  const classifications = useMemo(() => {
    const map = new Map<string, ModelClassification>();
    for (const g of groups) map.set(`${g.provider}:${g.baseModelId}`, classifyModel(g));
    return map;
  }, [groups]);

  const filterCounts = useMemo(
    () => computeFilterCounts(groups, classifications, filters),
    [groups, classifications, filters],
  );

  const parsedSelected = splitEffortSuffix(selectedModelId ?? '');
  const activeGroup = useMemo(
    () =>
      groups.find((g) => g.baseModelId === selectedModelId || g.baseModelId === parsedSelected.baseId) ??
      groups[0] ??
      null,
    [groups, selectedModelId, parsedSelected.baseId],
  );

  const effortSupported = activeGroup
    ? supportsApiEffortParam(activeGroup.providerId, activeGroup.baseModelId, activeGroup.availableEfforts)
    : false;

  useEffect(() => {
    if (!selectedModelId?.trim() && activeGroup) {
      const saved = getEffortForModel(activeGroup.baseModelId);
      const nextEffort =
        saved && (activeGroup.availableEfforts.length === 0 || activeGroup.availableEfforts.includes(saved))
          ? saved
          : activeGroup.availableEfforts.length > 0
            ? resolveDefaultEffort(activeGroup.availableEfforts)
            : null;
      onSelectModel(activeGroup, nextEffort);
    }
  }, [selectedModelId, activeGroup, onSelectModel]);

  const activeEffort = useMemo<EffortLevel | null>(() => {
    if (!activeGroup) return null;
    if (activeGroup.availableEfforts.length > 0) {
      if (selectedEffort && activeGroup.availableEfforts.includes(selectedEffort)) return selectedEffort;
      if (parsedSelected.effort && activeGroup.availableEfforts.includes(parsedSelected.effort)) {
        return parsedSelected.effort;
      }
      return resolveDefaultEffort(activeGroup.availableEfforts);
    }
    return effortSupported ? selectedEffort ?? 'medium' : null;
  }, [activeGroup, selectedEffort, parsedSelected.effort, effortSupported]);

  const groupedSections = useMemo(() => {
    return MODEL_CATEGORIES.filter((cat) => filters.provider === 'all' || cat.key === filters.provider)
      .map((category) => ({
        ...category,
        items: groups.filter((g) => {
          if (g.provider !== category.key) return false;
          const cls = classifications.get(`${g.provider}:${g.baseModelId}`)!;
          return matchesModelFilters(g, cls, filters);
        }),
      }))
      .filter((s) => s.items.length > 0);
  }, [groups, classifications, filters]);

  const toggleCapability = (cap: ModelCapabilityCategory) => {
    setFilters((prev) => ({
      ...prev,
      capabilities: prev.capabilities.includes(cap)
        ? prev.capabilities.filter((c) => c !== cap)
        : [...prev.capabilities, cap],
    }));
  };

  const resetFilters = () => setFilters(DEFAULT_MODEL_FILTERS);

  const handleChoose = (group: GroupedModel) => {
    const saved = getEffortForModel(group.baseModelId);
    const supports = supportsApiEffortParam(group.providerId, group.baseModelId, group.availableEfforts);
    const nextEffort =
      group.availableEfforts.length > 0
        ? saved && group.availableEfforts.includes(saved)
          ? saved
          : resolveDefaultEffort(group.availableEfforts)
        : supports
          ? saved ?? 'medium'
          : null;
    onSelectModel(group, nextEffort);
    if (group.availableEfforts.length === 0) {
      setIsOpen(false);
      setFilters((prev) => ({ ...prev, query: '' }));
    }
  };

  const statusTone =
    liveCount === MODEL_CATEGORIES.length ? 'bg-emerald-400' : liveCount > 0 ? 'bg-cyan-400' : 'bg-amber-400';
  const statusText =
    liveCount === MODEL_CATEGORIES.length
      ? 'Live API connected'
      : liveCount > 0
        ? `${liveCount}/${MODEL_CATEGORIES.length} live · fallback active`
        : 'Fallback catalog';

  const dialogEl = isOpen ? (
    <>
      <div className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-[2px] sm:hidden" onClick={() => setIsOpen(false)} aria-hidden="true" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-label="Select AI model"
        className="fixed inset-x-0 bottom-0 z-[95] flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-[var(--nx-surface)] pb-[env(safe-area-inset-bottom)] shadow-2xl shadow-black/55 sm:absolute sm:inset-auto sm:bottom-full sm:right-0 sm:mb-2.5 sm:max-h-none sm:w-[min(460px,calc(100vw-2rem))] sm:rounded-2xl sm:pb-0"
      >
          <div className="space-y-2 border-b border-white/[0.08] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--nx-text-muted)]" />
              <input
                ref={searchRef}
                type="text"
                value={filters.query}
                onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
                placeholder="Search models..."
                aria-label="Search models"
                className="h-10 sm:h-8 w-full rounded-lg border border-white/10 bg-[var(--nx-bg)] pl-8 pr-3 text-base sm:text-[12.5px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none focus:border-cyan-500/60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 pb-0.5">
              <button type="button" onClick={() => setFilters((p) => ({ ...p, provider: 'all' }))} className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${filters.provider === 'all' ? 'bg-cyan-500/20 text-cyan-300' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'}`}>
                All ({filterCounts.provider.all ?? 0})
              </button>
              {MODEL_CATEGORIES.map((cat) => (
                <button key={cat.key} type="button" onClick={() => setFilters((p) => ({ ...p, provider: cat.key }))} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${filters.provider === cat.key ? 'bg-cyan-500/20 text-cyan-300' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'}`}>
                  {providers.length > 0 && <span className={`h-1.5 w-1.5 rounded-full ${DOT_TONE[providerHealthMap[cat.providerId]]}`} />}
                  {cat.shortLabel} ({filterCounts.provider[cat.key] ?? 0})
                </button>
              ))}
            </div>

            <ModelFilterBar
              selectedCapabilities={filters.capabilities}
              pricing={filters.pricing}
              totalCount={filterCounts.provider.all ?? 0}
              freeCount={filterCounts.free}
              paidCount={filterCounts.paid}
              capabilityCounts={filterCounts.capabilities}
              onToggleCapability={toggleCapability}
              onClearCapabilities={() => setFilters((prev) => ({ ...prev, capabilities: [] }))}
              onChangePricing={(pricing) => setFilters((prev) => ({ ...prev, pricing }))}
            />
          </div>

          <div className="nx-scroll max-h-[300px] overflow-y-auto p-1.5">
            {loading && !loadedOnce ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-[var(--nx-text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading models...
              </div>
            ) : groupedSections.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                <p className="text-[12.5px] text-[var(--nx-text-muted)]">No models match selected filters</p>
                <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:bg-white/[0.08] hover:text-[var(--nx-text)] cursor-pointer">
                  <RotateCcw className="h-3 w-3" />Reset filters
                </button>
              </div>
            ) : (
              groupedSections.map((section, idx) => (
                <div key={section.key} className={idx > 0 ? 'mt-2.5' : ''}>
                  <div className="flex items-center gap-1.5 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
                    <ProviderIcon provider={section.key} className="h-3 w-3 opacity-80" />
                    <span>{section.label}</span>
                    {providers.length > 0 && (
                      <span className={`ml-auto h-1.5 w-1.5 rounded-full ${DOT_TONE[providerHealthMap[section.providerId]]}`} />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {section.items.map((group) => (
                      <ModelSelectorRow
                        key={`${group.provider}:${group.baseModelId}`}
                        group={group}
                        statusTone={providers.length > 0 ? getModelHealth(group) : undefined}
                        isActive={group.baseModelId === activeGroup?.baseModelId && group.provider === activeGroup?.provider}
                        onSelect={handleChoose}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[var(--nx-bg)]/40 px-3 py-2">
            {activeGroup && (
              <EffortSelector
                availableEfforts={
                  activeGroup.availableEfforts.length > 0
                    ? activeGroup.availableEfforts
                    : effortSupported
                      ? getApiEffortOptions(activeGroup.providerId, activeGroup.baseModelId)
                      : []
                }
                value={activeEffort}
                supported={effortSupported}
                onChange={(effort) => onSelectModel(activeGroup, effort)}
              />
            )}
            <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-[var(--nx-text-muted)]">
              <span className={`h-1.5 w-1.5 rounded-full ${statusTone}`} />
              {loadedOnce ? statusText : 'Syncing…'}
            </span>
          </div>
      </div>
    </>
  ) : null;

  const isSmall = typeof window !== 'undefined' && window.innerWidth < 640;

  return (
    <div ref={rootRef} className="relative shrink-0">
      {isSmall && dialogEl ? createPortal(dialogEl, document.body) : dialogEl}

      <ModelSelectorTrigger
        activeGroup={activeGroup}
        activeEffort={activeEffort}
        healthTone={activeGroup ? getModelHealth(activeGroup) : 'missing'}
        isOpen={isOpen}
        disabled={disabled}
        onToggle={() => setIsOpen((v) => !v)}
      />
    </div>
  );
}
