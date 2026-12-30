import { useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';

interface ScheduleTaskPopoverProps {
  initialPrompt: string;
  onClose: () => void;
  onScheduled: (msg: string) => void;
}

export function ScheduleTaskPopover({ initialPrompt, onClose, onScheduled }: ScheduleTaskPopoverProps) {
  const [name, setName] = useState(initialPrompt.slice(0, 48) || 'Zaplanowane zadanie');
  const [cron, setCron] = useState('0 9 * * *');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await apiFetch('/api/workflows/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), cron: cron.trim(), prompt: initialPrompt.trim() }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      onScheduled(`Zaplanowano: "${name.trim()}" (${cron.trim()})`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Nie udało się zaplanować zadania.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-2 rounded-2xl border border-white/[0.08] bg-[#141417] p-3 text-xs shadow-xl">
      <div className="mb-2 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
          <CalendarClock className="h-3.5 w-3.5 text-rose-400" />
          Zaplanuj jako zadanie
        </span>
        <button type="button" onClick={onClose} aria-label="Zamknij" className="text-zinc-400 hover:text-zinc-100 cursor-pointer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nazwa zadania"
          className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 text-zinc-100 outline-none focus:border-[#3B82F6]/60"
        />
        <input
          value={cron}
          onChange={(e) => setCron(e.target.value)}
          placeholder="0 9 * * *"
          className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 font-mono text-zinc-100 outline-none focus:border-[#3B82F6]/60"
        />
      </div>
      {err && <p className="mt-1.5 text-[11px] text-rose-300">{err}</p>}
      <div className="mt-2.5 flex justify-end gap-1.5">
        <button type="button" onClick={onClose} className="rounded-lg border border-white/[0.08] px-2.5 py-1 text-zinc-300 hover:bg-white/[0.06] cursor-pointer">
          Anuluj
        </button>
        <button
          type="button"
          disabled={busy || !name.trim() || !cron.trim()}
          onClick={() => void submit()}
          className="rounded-lg bg-[#3B82F6] px-3 py-1 font-medium text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
        >
          {busy ? 'Zapisywanie…' : 'Zaplanuj'}
        </button>
      </div>
    </div>
  );
}
