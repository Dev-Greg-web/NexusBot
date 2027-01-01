import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RotateCcw, Save, Terminal, XCircle } from 'lucide-react';
import type { AgyQuotaSettings, AgyQuotaStatus } from '../../types/ai';
import { clearAgyCooldownApi, fetchAgyQuota, saveAgyQuota } from '../../utils/api';

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
}

function pct(used: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.round((used / max) * 100));
}

export function AgyQuotaCard() {
  const [status, setStatus] = useState<AgyQuotaStatus | null>(null);
  const [draft, setDraft] = useState<AgyQuotaSettings | null>(null);
  const [busy, setBusy] = useState<'load' | 'save' | 'clear' | null>('load');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setBusy('load');
    try {
      const data = await fetchAgyQuota();
      setStatus(data);
      setDraft(data.settings);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Nie udało się wczytać limitów agy.' });
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!draft) return;
    setBusy('save');
    setFeedback(null);
    try {
      const next = await saveAgyQuota(draft);
      setStatus(next);
      setDraft(next.settings);
      setFeedback({ ok: true, text: 'Zapisano limity i priorytet AntiGravity CLI.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Nie udało się zapisać.' });
    } finally {
      setBusy(null);
    }
  };

  const handleClearCooldown = async () => {
    setBusy('clear');
    setFeedback(null);
    try {
      const next = await clearAgyCooldownApi();
      setStatus(next);
      setDraft(next.settings);
      setFeedback({ ok: true, text: 'Wyczyszczono cooldown AntiGravity CLI.' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Nie udało się wyczyścić cooldownu.' });
    } finally {
      setBusy(null);
    }
  };

  if (!status || !draft) {
    if (busy === 'load') {
      return (
        <div className="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-4 text-[12px] text-[var(--nx-text-muted)]">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Ładowanie ustawień AntiGravity CLI (agy)...
          </span>
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-[12px] text-rose-200 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2">
          <XCircle className="h-4 w-4 shrink-0" />
          {feedback?.text || 'Nie udało się wczytać ustawień AntiGravity CLI (agy).'}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-[11.5px] font-medium text-rose-100 hover:bg-rose-500/25"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Ponów
        </button>
      </div>
    );
  }

  const onCooldown = Boolean(status.cooldownUntil && status.cooldownUntil > Date.now());
  const dayPct = pct(status.usage.dayCount, draft.maxRequestsPerDay);
  const hourPct = pct(status.usage.hourCount, draft.maxRequestsPerHour);

  return (
    <div className="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] text-[var(--nx-text)]">
            <Terminal className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--nx-text)]">
              AntiGravity CLI (agy) — Osobna pula konta
            </h3>
            <p className="text-[11.5px] text-[var(--nx-text-muted)]">
              Limity godzinowe/dzienne oraz priorytet w Smart Routerze (tylko tryb local).
            </p>
          </div>
        </div>

        {status.cloudMode ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-500/30 bg-zinc-500/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">
            Tryb Cloud: niedostępne
          </span>
        ) : onCooldown ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            Cooldown do {formatClock(status.cooldownUntil!)}
          </span>
        ) : status.blockedReason ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-400">
            Limit / wyłączony
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Aktywny
          </span>
        )}
      </div>

      <div className="space-y-1.5 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] p-3">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="text-[var(--nx-text-secondary)]">Zużycie dzisiaj</span>
          <span className="font-mono text-[var(--nx-text)]">
            {status.usage.dayCount} / {draft.maxRequestsPerDay > 0 ? draft.maxRequestsPerDay : '∞'} dzisiaj
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full transition-all ${dayPct >= 90 ? 'bg-rose-500' : dayPct >= 70 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${dayPct}%` }} />
        </div>
        <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--nx-text-muted)]">
          <span>Bieżąca godzina</span>
          <span className="font-mono">
            {status.usage.hourCount} / {draft.maxRequestsPerHour > 0 ? draft.maxRequestsPerHour : '∞'} / godz.
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full transition-all ${hourPct >= 90 ? 'bg-rose-500' : 'bg-sky-400'}`} style={{ width: `${hourPct}%` }} />
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 py-2 text-[12px] text-[var(--nx-text)] cursor-pointer">
          <span>Preferuj przed kluczami API</span>
          <input
            type="checkbox"
            checked={draft.prioritizeAgyBeforeApi}
            onChange={(e) => setDraft({ ...draft, prioritizeAgyBeforeApi: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>
        <label className="flex items-center justify-between gap-2 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 py-2 text-[12px] text-[var(--nx-text)] cursor-pointer">
          <span>Pula agy włączona</span>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-4">
        <label className="space-y-1 text-[11.5px] text-[var(--nx-text-muted)]">
          <span>Model</span>
          <select
            value={draft.preferredModel}
            onChange={(e) => setDraft({ ...draft, preferredModel: e.target.value })}
            className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[12px] text-[var(--nx-text)] outline-none"
          >
            <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
            <option value="gemini-helium">gemini-helium</option>
            <option value="auto">auto</option>
          </select>
        </label>
        <label className="space-y-1 text-[11.5px] text-[var(--nx-text-muted)]">
          <span>Max / godz. (0=∞)</span>
          <input
            type="number"
            min={0}
            value={draft.maxRequestsPerHour}
            onChange={(e) => setDraft({ ...draft, maxRequestsPerHour: Math.max(0, Number(e.target.value) || 0) })}
            className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[12px] text-[var(--nx-text)] outline-none"
          />
        </label>
        <label className="space-y-1 text-[11.5px] text-[var(--nx-text-muted)]">
          <span>Max / dzień (0=∞)</span>
          <input
            type="number"
            min={0}
            value={draft.maxRequestsPerDay}
            onChange={(e) => setDraft({ ...draft, maxRequestsPerDay: Math.max(0, Number(e.target.value) || 0) })}
            className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[12px] text-[var(--nx-text)] outline-none"
          />
        </label>
        <label className="space-y-1 text-[11.5px] text-[var(--nx-text-muted)]">
          <span>Cooldown (min)</span>
          <input
            type="number"
            min={1}
            value={draft.cooldownMinutesOnLimit}
            onChange={(e) => setDraft({ ...draft, cooldownMinutesOnLimit: Math.max(1, Number(e.target.value) || 30) })}
            className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2 text-[12px] text-[var(--nx-text)] outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={handleSave}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--nx-primary-bg)] px-3 text-[12px] font-semibold text-[var(--nx-primary-fg)] hover:bg-[var(--nx-primary-hover)] disabled:opacity-50 cursor-pointer"
        >
          {busy === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Zapisz limity
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={handleClearCooldown}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-3 text-[12px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] disabled:opacity-50 cursor-pointer"
        >
          {busy === 'clear' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
          Wyczyść cooldown
        </button>
      </div>

      {feedback && (
        <div className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${feedback.ok ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-400' : 'border-rose-500/25 bg-rose-500/8 text-rose-400'}`}>
          {feedback.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
