import { useCallback, useEffect, useState } from 'react';
import { Check, CheckCircle2, Loader2, Pencil, Plus, RotateCcw, Trash2, XCircle } from 'lucide-react';
import type { ApiKeyMeta, ProviderId } from '../../types/ai';
import {
  addProviderKey,
  clearProviderKeyCooldown,
  fetchProviderKeys,
  patchProviderKey,
  removeProviderKey,
  testProviderKey,
} from '../../utils/api';

interface ProviderKeyListProps {
  providerId: ProviderId;
  providerName: string;
}

export function ProviderKeyList({ providerId, providerName }: ProviderKeyListProps) {
  const [keys, setKeys] = useState<ApiKeyMeta[]>([]);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      setKeys(await fetchProviderKeys(providerId));
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? `Failed to load keys: ${err.message}` : 'Failed to load keys.' });
    }
  }, [providerId]);

  useEffect(() => { void load(); }, [load]);

  // Tick every second only when a key is on cooldown so countdown stays live
  useEffect(() => {
    if (!keys.some((k) => k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil > Date.now())) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [keys]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) { setFeedback({ ok: false, text: 'Enter an API key or account token.' }); return; }
    setBusyId('add');
    setFeedback(null);
    try {
      setKeys(await addProviderKey(providerId, label.trim() || `Key #${keys.length + 1}`, apiKey.trim()));
      setLabel('');
      setApiKey('');
      setAdding(false);
      setFeedback({ ok: true, text: 'Added to encrypted rotation pool.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to add key.' });
    } finally { setBusyId(null); }
  };

  const handleToggle = async (k: ApiKeyMeta) => {
    setBusyId(k.id);
    setFeedback(null);
    try { setKeys(await patchProviderKey(providerId, k.id, { enabled: !k.enabled })); }
    catch (err) { setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to update key.' }); }
    finally { setBusyId(null); }
  };

  const handleTest = async (k: ApiKeyMeta) => {
    setBusyId(`test:${k.id}`);
    setFeedback(null);
    try {
      const res = await testProviderKey(providerId, k.id);
      if (Array.isArray(res.keys)) setKeys(res.keys);
      setFeedback({ ok: res.ok, text: `${k.label}: ${res.message} (${res.latencyMs} ms)` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Test failed.' });
    } finally { setBusyId(null); }
  };

  const handleDelete = async (k: ApiKeyMeta) => {
    setBusyId(k.id);
    setFeedback(null);
    try { setKeys(await removeProviderKey(providerId, k.id)); }
    catch (err) { setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Failed to delete key.' }); }
    finally { setBusyId(null); }
  };

  const handleRenameSave = async (k: ApiKeyMeta) => {
    const trimmed = editingLabel.trim();
    if (!trimmed) { setEditingId(null); return; }
    setBusyId(`rename:${k.id}`);
    setFeedback(null);
    try {
      setKeys(await patchProviderKey(providerId, k.id, { label: trimmed }));
      setEditingId(null);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Nie udało się zmienić etykiety.' });
    } finally { setBusyId(null); }
  };

  const handleResetCooldown = async (k: ApiKeyMeta) => {
    setBusyId(`cd:${k.id}`);
    setFeedback(null);
    try {
      setKeys(await clearProviderKeyCooldown(providerId, k.id));
      setFeedback({ ok: true, text: `${k.label}: zresetowano cooldown.` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Nie udało się zresetować cooldownu.' });
    } finally { setBusyId(null); }
  };

  const statusBadge = (k: ApiKeyMeta) => {
    const rem = k.cooldownUntil ? Math.max(0, Math.ceil((k.cooldownUntil - Date.now()) / 1000)) : 0;
    if (k.status === 'cooldown' && rem > 0) {
      const untilTime = new Date(k.cooldownUntil!).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-400">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Cooldown do {untilTime}
        </span>
      );
    }
    if (k.status === 'invalid') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-medium text-rose-400" title={k.lastError ?? undefined}>
          <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
          Nieprawidłowy
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        Aktywny
      </span>
    );
  };

  return (
    <div className="mt-3 space-y-2 border-t border-[var(--nx-border)] pt-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
          Rotation Pool ({keys.length})
        </span>
        <button
          type="button"
          onClick={() => { setAdding((v) => !v); setFeedback(null); }}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          Add API Key
        </button>
      </div>

      {adding && (
        <form onSubmit={handleAdd} className="flex flex-col gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] p-2.5 sm:flex-row">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (e.g. Backup 1)"
            className="h-8 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] text-[var(--nx-text)] outline-none sm:w-36"
          />
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={`Paste ${providerName} key...`}
            autoComplete="off"
            spellCheck={false}
            className="h-8 flex-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] text-[var(--nx-text)] outline-none"
          />
          <button
            type="submit"
            disabled={busyId === 'add'}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-emerald-500 px-3 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
          >
            {busyId === 'add' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
          </button>
        </form>
      )}

      {keys.length > 0 && (
        <div className="space-y-1.5">
          {keys.map((k) => {
            const onCd = Boolean(k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil > Date.now());
            return (
            <div key={k.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 py-2 ${k.enabled ? '' : 'opacity-60'}`}>
              <div className="flex min-w-0 items-center gap-2">
                {editingId === k.id ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editingLabel}
                      onChange={(e) => setEditingLabel(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleRenameSave(k); if (e.key === 'Escape') setEditingId(null); }}
                      placeholder="np. Konto Główne"
                      className="h-6 w-36 rounded border border-[var(--nx-border)] bg-[var(--nx-surface)] px-1.5 text-[12px] text-[var(--nx-text)] outline-none"
                    />
                    <button type="button" onClick={() => void handleRenameSave(k)} className="rounded p-0.5 text-emerald-400 hover:bg-emerald-500/15 cursor-pointer" aria-label="Zapisz etykietę">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="truncate text-[12.5px] font-medium text-[var(--nx-text)]">{k.label}</span>
                    <button type="button" onClick={() => { setEditingId(k.id); setEditingLabel(k.label); }} className="rounded p-0.5 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] cursor-pointer" title="Zmień etykietę">
                      <Pencil className="h-3 w-3" />
                    </button>
                  </>
                )}
                <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-[var(--nx-text-muted)]">{k.maskedKey}</span>
                {statusBadge(k)}
              </div>
              <div className="flex items-center gap-1.5">
                {onCd && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => handleResetCooldown(k)}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                  >
                    {busyId === `cd:${k.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
                    Resetuj cooldown
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleToggle(k)}
                  title={k.enabled ? 'Disable key' : 'Enable key'}
                  className={`relative h-4.5 w-8 rounded-full transition-colors cursor-pointer ${k.enabled ? 'bg-emerald-500' : 'bg-zinc-600'}`}
                >
                  <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform ${k.enabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleTest(k)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--nx-border)] px-2 text-[11px] text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] cursor-pointer"
                >
                  {busyId === `test:${k.id}` && <Loader2 className="h-3 w-3 animate-spin" />}
                  Test
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleDelete(k)}
                  aria-label={`Delete ${k.label}`}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-rose-400 hover:bg-rose-500/12 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {feedback && (
        <div className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${feedback.ok ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-400' : 'border-rose-500/25 bg-rose-500/8 text-rose-400'}`}>
          {feedback.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
