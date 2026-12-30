import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import type { FallbackHistoryEntry, RouterMode, RouterSettings } from '../../types/ai';
import {
  clearFallbackHistoryApi,
  fetchFallbackHistory,
  fetchRouterSettings,
  saveRouterSettings,
} from '../../utils/api';

export function SmartRouterTab() {
  const [settings, setSettings] = useState<RouterSettings | null>(null);
  const [cooldowns, setCooldowns] = useState<{ key: string; until: number; reason: string }[]>([]);
  const [history, setHistory] = useState<FallbackHistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [cfgRes, hist] = await Promise.all([fetchRouterSettings(), fetchFallbackHistory()]);
      setSettings(cfgRes.settings);
      setCooldowns(cfgRes.cooldowns);
      setHistory(hist);
    } catch {
      setError('Local backend proxy is offline. Start `npm run dev:server` to manage Smart Router.');
    }
  }, []);

  const [maxAttemptsDraft, setMaxAttemptsDraft] = useState('4');
  const [cooldownDraft, setCooldownDraft] = useState('60');

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!settings) return;
    setMaxAttemptsDraft(String(settings.maxAttempts));
    setCooldownDraft(String(settings.cooldownSeconds));
  }, [settings]);

  const update = async (patch: Partial<RouterSettings>) => {
    setSaving(true);
    setError(null);
    try {
      setSettings(await saveRouterSettings(patch));
    } catch {
      setError('Failed to save router settings.');
    } finally {
      setSaving(false);
    }
  };

  const commitIntDraft = (field: 'maxAttempts' | 'cooldownSeconds', raw: string, min: number, max: number) => {
    if (!settings) return;
    const parsed = Number(raw);
    const next = Number.isFinite(parsed) && raw.trim() !== '' ? Math.min(max, Math.max(min, Math.round(parsed))) : settings[field];
    if (field === 'maxAttempts') setMaxAttemptsDraft(String(next));
    else setCooldownDraft(String(next));
    if (next !== settings[field]) void update({ [field]: next });
  };

  const handleClearHistory = async () => {
    setError(null);
    try {
      await clearFallbackHistoryApi();
      setHistory([]);
    } catch {
      setError('Failed to clear history.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">Smart Router</h3>
        <button
          type="button"
          onClick={load}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-500">
          {error}
        </div>
      )}

      {settings && (
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-4 sm:grid-cols-3">
          <label className="text-[12px]">
            <span className="block text-[var(--nx-text-secondary)]">Default Mode</span>
            <select
              disabled={saving}
              value={settings.defaultMode}
              onChange={(e) => update({ defaultMode: e.target.value as RouterMode })}
              className="mt-1 h-8.5 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[12px] text-[var(--nx-text)] outline-none"
            >
              <option value="manual">Manual</option>
              <option value="auto_fallback">Auto Fallback</option>
              <option value="free_pool">Free Pool</option>
            </select>
          </label>

          <label className="text-[12px]">
            <span className="block text-[var(--nx-text-secondary)]">Max Attempts</span>
            <input
              type="number"
              min={1}
              max={10}
              value={maxAttemptsDraft}
              onChange={(e) => setMaxAttemptsDraft(e.target.value)}
              onBlur={(e) => commitIntDraft('maxAttempts', e.target.value, 1, 10)}
              onKeyDown={(e) => { if (e.key === 'Enter') commitIntDraft('maxAttempts', e.currentTarget.value, 1, 10); }}
              className="mt-1 h-8.5 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2.5 font-mono text-[12px] text-[var(--nx-text)] outline-none"
            />
          </label>

          <label className="text-[12px]">
            <span className="block text-[var(--nx-text-secondary)]">Cooldown (seconds)</span>
            <input
              type="number"
              min={5}
              max={600}
              value={cooldownDraft}
              onChange={(e) => setCooldownDraft(e.target.value)}
              onBlur={(e) => commitIntDraft('cooldownSeconds', e.target.value, 5, 600)}
              onKeyDown={(e) => { if (e.key === 'Enter') commitIntDraft('cooldownSeconds', e.currentTarget.value, 5, 600); }}
              className="mt-1 h-8.5 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2.5 font-mono text-[12px] text-[var(--nx-text)] outline-none"
            />
          </label>
        </div>
      )}

      {cooldowns.length > 0 && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <p className="text-[11.5px] font-semibold text-amber-500">
            Active Cooldowns ({cooldowns.length})
          </p>
          <div className="mt-1.5 space-y-1">
            {cooldowns.map((c) => (
              <p key={c.key} className="truncate font-mono text-[11px] text-[var(--nx-text-secondary)]">
                {c.key} — {c.reason}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Fallback History */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
            Fallback History ({history.length})
          </h4>
          {history.length > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-rose-500 hover:bg-rose-500/10 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear history
            </button>
          )}
        </div>

        <div className="nx-scroll max-h-60 overflow-y-auto rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)]">
          {history.length === 0 ? (
            <p className="p-4 text-center text-[12px] text-[var(--nx-text-muted)]">
              No fallback switches recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--nx-border)]">
              {history.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 text-[12px]">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--nx-text)]">
                      {entry.botName}: {entry.fromModel} → {entry.toModel}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--nx-text-muted)]">
                      Reason: {entry.reason} · {new Date(entry.timestamp).toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      entry.status === 'success'
                        ? 'bg-emerald-500/12 text-emerald-500'
                        : 'bg-rose-500/12 text-rose-500'
                    }`}
                  >
                    {entry.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
