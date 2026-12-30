import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { BotAiConfig, CatalogModel, ModelRef, RouterMode } from '../../types/ai';
import { fetchModelsCatalog } from '../../utils/api';
import { ModelCatalog } from './ModelCatalog';

interface BotAiConfigSectionProps {
  config: BotAiConfig;
  onChange: (next: BotAiConfig) => void;
}

const MODES: { id: RouterMode; label: string; desc: string }[] = [
  { id: 'manual', label: 'Manual', desc: 'Always use the selected model.' },
  { id: 'auto_fallback', label: 'Auto Fallback', desc: 'Switch down your ordered list on limits.' },
  { id: 'free_pool', label: 'Free Pool', desc: 'Verified $0 OpenRouter models only.' },
];

export function BotAiConfigSection({ config, onChange }: BotAiConfigSectionProps) {
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<'primary' | 'fallback' | null>(null);
  const [maxTokensDraft, setMaxTokensDraft] = useState(String(config.params.maxTokens));
  useEffect(() => { setMaxTokensDraft(String(config.params.maxTokens)); }, [config.params.maxTokens]);
  const commitMaxTokens = (raw: string) => {
    const parsed = Number(raw);
    const clamped = Number.isFinite(parsed) && parsed > 0
      ? Math.min(65536, Math.max(128, Math.round(parsed)))
      : config.params.maxTokens;
    setMaxTokensDraft(String(clamped));
    if (clamped !== config.params.maxTokens) {
      onChange({ ...config, params: { ...config.params, maxTokens: clamped } });
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchModelsCatalog()
      .then((res) => {
        if (active) setModels(res.models);
      })
      .catch(() => {
        if (active) setModels([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectModel = (ref: ModelRef) => {
    if (pickerTarget === 'primary') {
      onChange({ ...config, primary: ref });
    } else if (pickerTarget === 'fallback') {
      const exists = config.fallbacks.some(
        (f) => f.provider === ref.provider && f.modelId === ref.modelId,
      );
      if (!exists) {
        onChange({ ...config, fallbacks: [...config.fallbacks, ref] });
      }
    }
    setPickerTarget(null);
  };

  const moveFallback = (idx: number, dir: -1 | 1) => {
    const next = [...config.fallbacks];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange({ ...config, fallbacks: next });
  };

  const removeFallback = (idx: number) => {
    onChange({ ...config, fallbacks: config.fallbacks.filter((_, i) => i !== idx) });
  };

  const toggleFreeId = (id: string) => {
    const exists = config.freePoolIds.includes(id);
    onChange({
      ...config,
      freePoolIds: exists ? config.freePoolIds.filter((x) => x !== id) : [...config.freePoolIds, id],
    });
  };

  return (
    <div className="space-y-4">
      {/* Mode selector */}
      <div>
        <span className="mb-2 block text-[12.5px] font-medium text-[var(--nx-text)]">Routing Mode</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {MODES.map((m) => {
            const active = config.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setPickerTarget(null);
                  onChange({ ...config, mode: m.id });
                }}
                className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-sky-500 bg-sky-500/10'
                    : 'border-[var(--nx-border)] bg-[var(--nx-surface)] hover:border-[var(--nx-border-strong)]'
                }`}
              >
                <p className="text-[12.5px] font-semibold text-[var(--nx-text)]">{m.label}</p>
                <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">{m.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary model (Manual & Auto Fallback) */}
      {config.mode !== 'free_pool' && (
        <div className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
                Primary Model
              </span>
              <p className="mt-0.5 truncate text-[12.5px] font-medium text-[var(--nx-text)]">
                {config.primary ? `${config.primary.provider} / ${config.primary.modelId}` : 'Not selected'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPickerTarget((t) => (t === 'primary' ? null : 'primary'))}
              className="rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--nx-text)] hover:border-[var(--nx-border-strong)] cursor-pointer"
            >
              {pickerTarget === 'primary' ? 'Close' : 'Choose'}
            </button>
          </div>
        </div>
      )}

      {/* Fallback list (Auto Fallback only) */}
      {config.mode === 'auto_fallback' && (
        <div className="space-y-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
              Fallback Order ({config.fallbacks.length})
            </span>
            <button
              type="button"
              onClick={() => setPickerTarget((t) => (t === 'fallback' ? null : 'fallback'))}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 py-1 text-[11px] font-medium text-[var(--nx-text)] hover:border-[var(--nx-border-strong)] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              Add fallback
            </button>
          </div>

          {config.fallbacks.length === 0 ? (
            <p className="text-[12px] text-[var(--nx-text-muted)]">No fallback models added yet.</p>
          ) : (
            <div className="space-y-1.5">
              {config.fallbacks.map((fb, idx) => (
                <div
                  key={`${fb.provider}:${fb.modelId}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2.5 py-1.5 text-[12px]"
                >
                  <span className="truncate text-[var(--nx-text)]">
                    <span className="mr-1.5 text-[var(--nx-text-muted)]">{idx + 1}.</span>
                    {fb.provider} / {fb.modelId}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveFallback(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move up"
                      className="rounded p-1 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveFallback(idx, 1)}
                      disabled={idx === config.fallbacks.length - 1}
                      aria-label="Move down"
                      className="rounded p-1 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFallback(idx)}
                      aria-label="Remove fallback"
                      className="rounded p-1 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inline catalog picker when choosing primary/fallback */}
      {pickerTarget && config.mode !== 'free_pool' && (
        <ModelCatalog
          models={models}
          loading={loading}
          selectionMode="single"
          selectedRef={pickerTarget === 'primary' ? config.primary : null}
          onSelectSingle={handleSelectModel}
          maxHeightClass="max-h-52"
        />
      )}

      {/* Free Pool mode */}
      {config.mode === 'free_pool' && (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-[11.5px] text-emerald-500">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Hard cost lock: only verified OpenRouter models with input = $0 and output = $0 are
              allowed. Paid fallback is blocked.
            </span>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-2 text-[12px] text-[var(--nx-text)]">
            <input
              type="checkbox"
              checked={config.useOpenRouterFreeAuto}
              onChange={(e) => onChange({ ...config, useOpenRouterFreeAuto: e.target.checked })}
              className="accent-sky-500"
            />
            <span>Allow OpenRouter auto-router (`openrouter/free`) as separate option</span>
          </label>

          <ModelCatalog
            models={models}
            loading={loading}
            selectionMode="multi-free"
            selectedFreeIds={config.freePoolIds}
            onToggleFreeId={toggleFreeId}
            onSelectAllFree={(ids) => onChange({ ...config, freePoolIds: ids })}
            onDeselectAllFree={() => onChange({ ...config, freePoolIds: [] })}
            maxHeightClass="max-h-52"
          />
        </div>
      )}

      {/* Generation Parameters */}
      <div className="grid grid-cols-2 gap-3 border-t border-[var(--nx-border)] pt-3">
        <label className="block text-[12px]">
          <span className="flex justify-between text-[var(--nx-text-secondary)]">
            <span>Temperature</span>
            <span className="font-mono text-[var(--nx-text)]">{config.params.temperature.toFixed(1)}</span>
          </span>
          <input
            type="range"
            min="0"
            max="2"
            step="0.1"
            value={config.params.temperature}
            onChange={(e) =>
              onChange({
                ...config,
                params: { ...config.params, temperature: Number(e.target.value) },
              })
            }
            className="mt-1.5 w-full accent-sky-500"
          />
        </label>

        <label className="block text-[12px]">
          <span className="block text-[var(--nx-text-secondary)]">Max Tokens</span>
          <input
            type="number"
            min={128}
            max={65536}
            step={128}
            value={maxTokensDraft}
            onChange={(e) => setMaxTokensDraft(e.target.value)}
            onBlur={(e) => commitMaxTokens(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commitMaxTokens(e.currentTarget.value); }}
            className="mt-1 h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 font-mono text-[12px] text-[var(--nx-text)] outline-none"
          />
        </label>
      </div>
    </div>
  );
}
