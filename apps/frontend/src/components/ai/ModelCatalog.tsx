import { useMemo, useState } from 'react';
import { Check, Radio, Search } from 'lucide-react';
import type { CatalogModel, ModelRef, ProviderId } from '../../types/ai';
import { isDeprecatedModelId } from '../../utils/deprecatedModels';

interface ModelCatalogProps {
  models: CatalogModel[];
  loading?: boolean;
  selectionMode?: 'browse' | 'single' | 'multi-free';
  selectedRef?: ModelRef | null;
  selectedFreeIds?: string[];
  onSelectSingle?: (ref: ModelRef) => void;
  onToggleFreeId?: (id: string) => void;
  onSelectAllFree?: (ids: string[]) => void;
  onDeselectAllFree?: () => void;
  maxHeightClass?: string;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  antigravity: 'Antigravity',
  ollama: 'Ollama',
};

function formatPrice(val: number | null): string {
  if (val === null) return '—';
  if (val === 0) return '$0';
  const perM = val * 1_000_000;
  return `$${perM < 0.01 ? perM.toFixed(4) : perM.toFixed(2)}/M`;
}

export function ModelCatalog({
  models,
  loading = false,
  selectionMode = 'browse',
  selectedRef,
  selectedFreeIds = [],
  onSelectSingle,
  onToggleFreeId,
  onSelectAllFree,
  onDeselectAllFree,
  maxHeightClass = 'max-h-64',
}: ModelCatalogProps) {
  const [query, setQuery] = useState('');
  const [priceFilter, setPriceFilter] = useState<'all' | 'free' | 'paid'>(
    selectionMode === 'multi-free' ? 'free' : 'all',
  );
  const [providerFilter, setProviderFilter] = useState<'all' | ProviderId>(
    selectionMode === 'multi-free' ? 'openrouter' : 'all',
  );
  const [availFilter, setAvailFilter] = useState<'all' | 'available' | 'unavailable'>('all');

  const freeOpenRouterIds = useMemo(
    () => models.filter((m) => m.provider === 'openrouter' && m.isFree).map((m) => m.id),
    [models],
  );
  const providerCounts = useMemo(() => {
    const counts: Record<ProviderId, number> = { gemini: 0, groq: 0, openrouter: 0, antigravity: 0, ollama: 0 };
    for (const m of models) {
      if (!isDeprecatedModelId(m.id, m.displayName)) counts[m.provider] += 1;
    }
    return counts;
  }, [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (isDeprecatedModelId(m.id, m.displayName)) return false;
      if (q && !m.displayName.toLowerCase().includes(q) && !m.id.toLowerCase().includes(q)) {
        return false;
      }
      if (priceFilter === 'free' && !m.isFree) return false;
      if (priceFilter === 'paid' && m.isFree) return false;
      if (providerFilter !== 'all' && m.provider !== providerFilter) return false;
      if (availFilter === 'available' && !m.available) return false;
      if (availFilter === 'unavailable' && m.available) return false;
      return true;
    });
  }, [models, query, priceFilter, providerFilter, availFilter]);

  const freeSet = useMemo(() => new Set(selectedFreeIds), [selectedFreeIds]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--nx-text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models..."
            aria-label="Search models"
            className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] pl-8 pr-2.5 text-[12px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none focus:border-[var(--nx-border-strong)]"
          />
        </div>

        <select
          aria-label="Filter by pricing"
          value={priceFilter}
          onChange={(e) => setPriceFilter(e.target.value as 'all' | 'free' | 'paid')}
          className="h-8 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 text-[11.5px] text-[var(--nx-text)] outline-none"
        >
          <option value="all">All models</option>
          <option value="free">Free only</option>
          <option value="paid">Paid</option>
        </select>

        <select
          aria-label="Filter by provider"
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value as 'all' | ProviderId)}
          className="h-8 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 text-[11.5px] text-[var(--nx-text)] outline-none"
        >
          <option value="all">All providers</option>
          <option value="gemini">Gemini ({providerCounts.gemini})</option>
          <option value="groq">Groq ({providerCounts.groq})</option>
          <option value="openrouter">OpenRouter ({providerCounts.openrouter})</option>
          <option value="antigravity">Antigravity ({providerCounts.antigravity})</option>
          <option value="ollama">Ollama ({providerCounts.ollama})</option>
        </select>

        <select
          aria-label="Filter by availability"
          value={availFilter}
          onChange={(e) => setAvailFilter(e.target.value as 'all' | 'available' | 'unavailable')}
          className="h-8 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 text-[11.5px] text-[var(--nx-text)] outline-none"
        >
          <option value="all">Any status</option>
          <option value="available">Available</option>
          <option value="unavailable">Unavailable</option>
        </select>
      </div>

      {selectionMode === 'multi-free' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-[var(--nx-text-muted)]">
            {freeOpenRouterIds.length} verified free OpenRouter models · {selectedFreeIds.length} selected
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => onSelectAllFree?.(freeOpenRouterIds)}
              className="rounded-md border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 py-1 text-[11px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              Select all free models
            </button>
            <button
              type="button"
              onClick={() => onDeselectAllFree?.()}
              className="rounded-md border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 py-1 text-[11px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              Deselect all
            </button>
          </div>
        </div>
      )}

      <div
        className={`nx-scroll overflow-y-auto rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] ${maxHeightClass}`}
      >
        {loading ? (
          <p className="p-4 text-center text-[12px] text-[var(--nx-text-muted)]">Loading models...</p>
        ) : filtered.length === 0 ? (
          <p className="p-4 text-center text-[12px] text-[var(--nx-text-muted)]">
            {models.length === 0
              ? 'No models loaded. Connect a provider in Settings → AI Providers.'
              : 'No models match your filters.'}
          </p>
        ) : (
          <div className="divide-y divide-[var(--nx-border)]">
            {filtered.map((m) => {
              const isSingleSelected =
                selectionMode === 'single' &&
                selectedRef?.provider === m.provider &&
                selectedRef?.modelId === m.id;
              const isFreeSelectable = selectionMode === 'multi-free' && m.provider === 'openrouter' && m.isFree;
              const isFreeChecked = isFreeSelectable && freeSet.has(m.id);

              return (
                <div
                  key={`${m.provider}:${m.id}`}
                  onClick={() => {
                    if (selectionMode === 'single') onSelectSingle?.({ provider: m.provider, modelId: m.id });
                    if (isFreeSelectable) onToggleFreeId?.(m.id);
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2 text-[12px] transition-colors ${
                    selectionMode !== 'browse' && (selectionMode === 'single' || isFreeSelectable)
                      ? 'cursor-pointer hover:bg-[var(--nx-surface-hover)]'
                      : ''
                  } ${isSingleSelected || isFreeChecked ? 'bg-sky-500/10' : ''}`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {selectionMode === 'multi-free' && (
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          !isFreeSelectable
                            ? 'border-[var(--nx-border)] opacity-30'
                            : isFreeChecked
                              ? 'border-sky-500 bg-sky-500 text-white'
                              : 'border-[var(--nx-border-strong)]'
                        }`}
                      >
                        {isFreeChecked && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--nx-text)]">{m.displayName}</p>
                      <p className="truncate font-mono text-[10.5px] text-[var(--nx-text-muted)]">{m.id}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded-md border border-[var(--nx-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nx-text-secondary)]">
                      {PROVIDER_LABELS[m.provider]}
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        m.isFree
                          ? 'bg-emerald-500/12 text-emerald-500'
                          : 'bg-zinc-500/12 text-[var(--nx-text-muted)]'
                      }`}
                      title={`In: ${formatPrice(m.pricingInput)} · Out: ${formatPrice(m.pricingOutput)}`}
                    >
                      {m.isFree ? 'Free' : 'Paid/Unknown'}
                    </span>
                    {m.supportsStreaming && (
                      <span title="Supports streaming" className="text-[var(--nx-text-muted)]">
                        <Radio className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
