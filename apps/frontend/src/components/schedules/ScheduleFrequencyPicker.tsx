import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  buildCronFromChoice,
  FREQUENCY_OPTIONS,
  parseCronToChoice,
  WEEKDAY_OPTIONS,
  type ScheduleFrequency,
} from '../../utils/cronHuman.ts';

interface Props {
  value: string;
  onChange: (nextCron: string) => void;
  compact?: boolean;
}

export function ScheduleFrequencyPicker({ value, onChange, compact = false }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const parsed = parseCronToChoice(value);

  const update = (patch: Partial<Pick<typeof parsed, 'frequency' | 'time' | 'weekday' | 'onceDate'>>) => {
    const next = {
      frequency: patch.frequency ?? parsed.frequency,
      time: patch.time ?? parsed.time,
      weekday: patch.weekday ?? parsed.weekday,
      onceDate: patch.onceDate ?? parsed.onceDate,
    };
    onChange(buildCronFromChoice(next));
  };

  const ctrlCls = compact
    ? 'rounded-lg border border-white/10 bg-[#0A0A0C] px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60'
    : 'rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-2 text-xs text-zinc-100 outline-none focus:border-[#3B82F6]/60';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Częstotliwość"
        value={parsed.frequency}
        onChange={(e) => update({ frequency: e.target.value as ScheduleFrequency })}
        className={ctrlCls}
      >
        {FREQUENCY_OPTIONS.map((opt) => (
          <option key={opt.id} value={opt.id}>{opt.label}</option>
        ))}
      </select>

      {parsed.frequency === 'weekly' && (
        <select
          aria-label="Dzień tygodnia"
          value={parsed.weekday}
          onChange={(e) => update({ weekday: Number(e.target.value) })}
          className={ctrlCls}
        >
          {WEEKDAY_OPTIONS.map((w) => (
            <option key={w.value} value={w.value}>{w.label}</option>
          ))}
        </select>
      )}

      {parsed.frequency === 'once' && (
        <input
          type="date"
          aria-label="Data uruchomienia"
          value={parsed.onceDate}
          onChange={(e) => update({ onceDate: e.target.value })}
          className={ctrlCls}
        />
      )}

      {parsed.frequency !== 'hourly' && (
        <input
          type="time"
          aria-label="Godzina uruchomienia"
          value={parsed.time}
          onChange={(e) => update({ time: e.target.value })}
          className={ctrlCls}
        />
      )}

      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="inline-flex items-center gap-0.5 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
      >
        {showAdvanced ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        Zaawansowane
      </button>

      {showAdvanced && (
        <input
          aria-label="Wyrażenie cron"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0 8 * * *"
          className={`${ctrlCls} w-28 font-mono`}
        />
      )}
    </div>
  );
}
