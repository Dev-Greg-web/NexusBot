import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Eye, ShieldCheck, Sparkles, X } from 'lucide-react';
import { createMissionApi, type PersistentExecutionMode, type PersistentMission } from '../../utils/missionsApi';
import { CheckScriptSection, type CheckScriptFormValue } from './CheckScriptSection';

interface PersistentMissionModalProps {
  agentId?: string;
  onClose: () => void;
  onCreated: (mission: PersistentMission) => void;
}

type DurationPreset = '5m' | '10m' | '30m' | '1h' | '4h' | '8h' | 'custom' | 'until';

const DURATION_PRESETS: Array<{ id: DurationPreset; label: string; minutes?: number }> = [
  { id: '5m', label: '5 min', minutes: 5 },
  { id: '10m', label: '10 min', minutes: 10 },
  { id: '30m', label: '30 min', minutes: 30 },
  { id: '1h', label: '1h', minutes: 60 },
  { id: '4h', label: '4h', minutes: 240 },
  { id: '8h', label: '8h (nocna)', minutes: 480 },
  { id: 'custom', label: 'Własny czas' },
  { id: 'until', label: 'Do godziny…' },
];

const MODE_OPTIONS: Array<{
  id: PersistentExecutionMode;
  label: string;
  desc: string;
  Icon: typeof Sparkles;
  activeCls: string;
}> = [
  {
    id: 'autonomous',
    label: 'Autonomiczny (bez nadzoru)',
    desc: 'Planuje kroki, naprawia błędy (do 3 prób) i kończy raportem bez pytania co krok.',
    Icon: Sparkles,
    activeCls: 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100',
  },
  {
    id: 'monitor',
    label: 'Tylko obserwacja',
    desc: 'Read-only: sprawdza cel/URL i zapisuje tylko realne zmiany bez modyfikacji plików.',
    Icon: Eye,
    activeCls: 'border-blue-400/60 bg-blue-500/15 text-blue-100',
  },
  {
    id: 'supervised',
    label: 'Wymagaj zgody',
    desc: 'Zatrzymuje się przed każdym krokiem, abyś ręcznie zatwierdził wykonanie.',
    Icon: ShieldCheck,
    activeCls: 'border-amber-400/60 bg-amber-500/15 text-amber-100',
  },
];

function computeEndsAtFromTime(endTime: string): string | undefined {
  if (!/^\d{2}:\d{2}$/.test(endTime)) return undefined;
  const [hh, mm] = endTime.split(':').map(Number);
  const now = new Date();
  const target = new Date(now);
  target.setHours(hh, mm, 0, 0);
  if (target.getTime() <= now.getTime() + 60_000) target.setDate(target.getDate() + 1);
  return target.toISOString();
}

export function PersistentMissionModal({ agentId, onClose, onCreated }: PersistentMissionModalProps) {
  const [executionMode, setExecutionMode] = useState<PersistentExecutionMode>('autonomous');
  const [goalPrompt, setGoalPrompt] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(0);
  const [durationPreset, setDurationPreset] = useState<DurationPreset>('8h');
  const [customValue, setCustomValue] = useState(15);
  const [customUnit, setCustomUnit] = useState<'min' | 'h'>('min');
  const [endTime, setEndTime] = useState('08:00');
  const [maxIterations, setMaxIterations] = useState(24);
  const [tokenBudget, setTokenBudget] = useState(100000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkScript, setCheckScript] = useState<CheckScriptFormValue>({ mode: 'disabled' });

  const handleModeChange = (next: PersistentExecutionMode) => {
    setExecutionMode(next);
    if (next === 'autonomous') setIntervalMinutes(0);
    else if (intervalMinutes === 0) setIntervalMinutes(15);
  };

  const resolveDurationMinutes = (): number => {
    const preset = DURATION_PRESETS.find((p) => p.id === durationPreset);
    if (preset?.minutes) return preset.minutes;
    const raw = customUnit === 'h' ? customValue * 60 : customValue;
    return Math.max(1, Math.min(1440, Math.round(Number.isFinite(raw) ? raw : 10)));
  };

  const handleSubmit = async () => {
    if (goalPrompt.trim().length < 4) {
      setError('Opisz cel misji (min. 4 znaki).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const endsAt = durationPreset === 'until' ? computeEndsAtFromTime(endTime) : undefined;
      const durationMinutes = durationPreset === 'until' ? undefined : resolveDurationMinutes();
      const mission = await createMissionApi({
        goalPrompt: goalPrompt.trim(),
        targetUrl: targetUrl.trim() || undefined,
        agentId,
        executionMode,
        intervalMinutes: executionMode === 'autonomous' ? intervalMinutes : Math.max(1, intervalMinutes),
        durationMinutes,
        endsAt,
        maxIterations: Math.max(1, Math.min(288, Math.round(maxIterations))),
        tokenBudget: Math.max(1000, Math.min(1_000_000, Math.round(tokenBudget))),
        safeMode: true,
        checkScript: checkScript.mode !== 'disabled' ? checkScript : undefined,
      });
      onCreated(mission);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się uruchomić misji.');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full rounded-lg border border-white/[0.1] bg-[#0D0D10] px-2.5 py-2 text-base sm:text-[12px] text-zinc-100 outline-none focus:border-emerald-500/60';
  const lblCls = 'mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400';

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Misja w tle PERSISTENT" onClick={(e) => e.stopPropagation()} className="flex max-h-[95dvh] w-full max-w-[100vw] flex-col overflow-hidden rounded-t-2xl border border-emerald-500/25 bg-[#141417] text-zinc-100 shadow-2xl sm:max-w-xl sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-400" />
            <h3 className="text-[14px] font-semibold">PERSISTENT — Misja autonomiczna</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white sm:min-h-0 sm:min-w-0 sm:p-1 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="nx-scroll flex-1 space-y-3.5 overflow-y-auto px-4 py-4 sm:max-h-[75dvh] sm:px-5">
          <div>
            <label className={lblCls}>Tryb wykonania</label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {MODE_OPTIONS.map(({ id, label, desc, Icon, activeCls }) => {
                const active = executionMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`mission-mode-${id}`}
                    onClick={() => handleModeChange(id)}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition cursor-pointer ${
                      active ? activeCls : 'border-white/[0.08] bg-[#0D0D10] text-zinc-300 hover:border-white/[0.18]'
                    }`}
                  >
                    <Icon className="mb-1 h-4 w-4" />
                    <span className="text-[11.5px] font-semibold leading-tight">{label}</span>
                    <span className="mt-1 text-[10px] leading-snug text-zinc-400">{desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className={lblCls}>Cel misji *</label>
            <textarea
              rows={3}
              value={goalPrompt}
              onChange={(e) => setGoalPrompt(e.target.value)}
              placeholder="Np. Przeanalizuj 3 wymagania produktu, przygotuj mini-raport i zweryfikuj wynik."
              className={inputCls}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={lblCls}>Co ile minut sprawdzać</label>
              <select value={intervalMinutes} onChange={(e) => setIntervalMinutes(Number(e.target.value))} className={inputCls}>
                {executionMode === 'autonomous' && <option value={0}>Ciągle (krok po kroku)</option>}
                <option value={5}>Co 5 minut</option>
                <option value={15}>Co 15 minut</option>
                <option value={30}>Co 30 minut</option>
                <option value={60}>Co 60 minut</option>
              </select>
            </div>
            <div>
              <label className={lblCls}>Czas trwania / godzina końca</label>
              <div className="flex flex-wrap gap-1.5">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`duration-preset-${p.id}`}
                    onClick={() => setDurationPreset(p.id)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                      durationPreset === p.id
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                        : 'border-white/[0.1] bg-[#0D0D10] text-zinc-300 hover:border-white/[0.2]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {durationPreset === 'custom' && (
                <div className="mt-2 flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={customUnit === 'h' ? 24 : 1440}
                    value={customValue}
                    onChange={(e) => setCustomValue(Number(e.target.value))}
                    aria-label="Własny czas trwania"
                    className={inputCls}
                  />
                  <select
                    value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value === 'h' ? 'h' : 'min')}
                    className="w-24 shrink-0 rounded-lg border border-white/[0.1] bg-[#0D0D10] px-2 py-2 text-[12px] text-zinc-100 outline-none focus:border-emerald-500/60"
                  >
                    <option value="min">min</option>
                    <option value="h">godz.</option>
                  </select>
                </div>
              )}
              {durationPreset === 'until' && (
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  aria-label="Godzina zakończenia"
                  className={`${inputCls} mt-2`}
                />
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lblCls}>Limit bezpieczeństwa: max iteracji</label>
              <input type="number" min={1} max={288} value={maxIterations} onChange={(e) => setMaxIterations(Number(e.target.value))} className={inputCls} />
            </div>
            <div>
              <label className={lblCls}>Budżet tokenów</label>
              <input type="number" min={1000} max={1000000} step={5000} value={tokenBudget} onChange={(e) => setTokenBudget(Number(e.target.value))} className={inputCls} />
            </div>
          </div>

          <div>
            <label className={lblCls}>Adres URL (opcjonalnie)</label>
            <input type="url" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="http://127.0.0.1:8787/api/health lub https://example.com" className={inputCls} />
          </div>

          <CheckScriptSection value={checkScript} onChange={setCheckScript} />

          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5 text-[11px] text-emerald-100">
            <span className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Bramka bezpieczeństwa zawsze aktywna
            </span>
            <p className="mt-0.5 text-[10.5px] text-zinc-400">
              {executionMode === 'autonomous'
                ? 'Nieodwracalne akcje zewnętrzne (płatności, handel, maile na zewnątrz, usuwanie bazy) zawsze zatrzymają się na „Oczekuje na zgodę”.'
                : executionMode === 'monitor'
                  ? 'Tryb read-only: brak modyfikacji plików i brak spamu powtórzeniami, gdy nic się nie zmieniło.'
                  : 'Każdy krok wymaga ręcznego kliknięcia „Zatwierdź”.'}
            </p>
          </div>
          {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">{error}</p>}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] bg-[#141417] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
          <button type="button" onClick={onClose} className="min-h-[42px] sm:min-h-0 rounded-lg border border-white/[0.1] px-4 py-2 sm:px-3.5 sm:py-1.5 text-[12px] text-zinc-300 hover:bg-white/[0.06] cursor-pointer">Anuluj</button>
          <button type="button" disabled={saving || goalPrompt.trim().length < 4} onClick={() => void handleSubmit()} className="min-h-[42px] sm:min-h-0 rounded-lg bg-emerald-600 px-5 py-2 sm:px-4 sm:py-1.5 text-[12px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-45 cursor-pointer">
            {saving ? 'Uruchamianie…' : 'Uruchom misję'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
