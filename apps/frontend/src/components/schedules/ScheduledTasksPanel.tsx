import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Pencil, Play, Plus, Power, RefreshCw, Trash2, X } from 'lucide-react';
import {
  createScheduleApi,
  deleteScheduleApi,
  listSchedulesApi,
  runScheduleNowApi,
  updateScheduleApi,
  type ScheduleEntry,
} from '../../utils/schedulesApi.ts';
import { describeCronPl } from '../../utils/cronHuman.ts';
import { ScheduleFrequencyPicker } from './ScheduleFrequencyPicker.tsx';
import { PersistentMissionsSection } from '../missions/PersistentMissionsSection.tsx';

function formatDt(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export const ScheduledTasksPanel: React.FC = () => {
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newCron, setNewCron] = useState('0 8 * * *');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCron, setEditCron] = useState('');
  const [editName, setEditName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSchedules(await listSchedulesApi());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać harmonogramów.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2800);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCron.trim()) return;
    setError(null);
    try {
      await createScheduleApi({ name: newName.trim(), cron: newCron.trim(), timezone: 'Europe/Warsaw' });
      setNewName('');
      flash('Dodano zaplanowane zadanie');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się utworzyć harmonogramu.');
    }
  };

  const handleToggle = async (s: ScheduleEntry) => {
    setBusyId(s.id);
    try {
      await updateScheduleApi(s.id, { enabled: !s.enabled });
      setSchedules((prev) => prev.map((x) => (x.id === s.id ? { ...x, enabled: !s.enabled } : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd zmiany statusu.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (id: string) => {
    setBusyId(id);
    try {
      await updateScheduleApi(id, { name: editName.trim() || undefined, cronExpr: editCron.trim() || undefined });
      setEditingId(null);
      flash('Zaktualizowano harmonogram');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd zapisu.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await deleteScheduleApi(id);
      setSchedules((prev) => prev.filter((x) => x.id !== id));
      flash('Usunięto harmonogram');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd usuwania.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (s: ScheduleEntry) => {
    setBusyId(s.id);
    try {
      const res = await runScheduleNowApi(s.id);
      setSchedules((prev) => prev.map((x) => (x.id === s.id ? { ...x, lastRunAt: res.lastRunAt } : x)));
      flash(`Uruchomiono „${s.name}” (zadanie: ${res.taskId.slice(0, 10)})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się uruchomić zadania.');
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = schedules.filter((s) => s.enabled).length;

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-auto bg-[#0A0A0C] p-3 text-zinc-100 sm:gap-5 sm:p-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <PersistentMissionsSection />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#3B82F6]/30 bg-[#3B82F6]/15 text-[#3B82F6]">
              <CalendarClock className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Zaplanowane zadania</h1>
              <p className="text-xs text-zinc-400">
                Aktywne: <span className="text-emerald-300 font-medium">{activeCount}</span> · Łącznie: {schedules.length}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141417] px-3 text-xs text-zinc-300 hover:bg-[#1B1B20] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Odśwież
          </button>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="flex flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-[#141417] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nazwa / prompt zadania (np. Poranny przegląd AI)..."
              className="min-w-0 w-full flex-1 rounded-xl border border-white/[0.08] bg-[#0A0A0C] px-3 py-2 text-base sm:min-w-[220px] sm:text-xs text-zinc-100 outline-none focus:border-[#3B82F6]/60"
            />
            <button
              type="submit"
              disabled={!newName.trim() || !newCron.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-45 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Dodaj
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ScheduleFrequencyPicker value={newCron} onChange={setNewCron} />
            <span className="text-[11px] text-zinc-400">
              Harmonogram: <span className="font-medium text-blue-300">{describeCronPl(newCron)}</span>
            </span>
          </div>
        </form>

        {notice && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">{notice}</div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200">{error}</div>
        )}

        <div className="space-y-2.5">
          {loading ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-8 text-center text-xs text-zinc-400">
              Ładowanie harmonogramów…
            </div>
          ) : schedules.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#141417]/60 p-10 text-center text-xs text-zinc-400">
              Brak zaplanowanych zadań. Dodaj pierwsze zadanie powyżej lub przez menu „+” w czacie.
            </div>
          ) : (
            schedules.map((s) => {
              const isEditing = editingId === s.id;
              const isBusy = busyId === s.id;
              return (
                <div
                  key={s.id}
                  className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#141417] px-3.5 py-3.5 text-xs transition hover:border-white/[0.16] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    {isEditing ? (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <input value={editName} onChange={(e) => setEditName(e.target.value)} className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-[#0A0A0C] px-2.5 py-1 text-xs outline-none focus:border-[#3B82F6]/60" />
                          <button type="button" disabled={isBusy} onClick={() => void handleSaveEdit(s.id)} className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-500 cursor-pointer"><Check className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => setEditingId(null)} className="rounded-lg bg-white/10 p-1.5 text-zinc-300 hover:bg-white/15 cursor-pointer"><X className="h-3.5 w-3.5" /></button>
                        </div>
                        <ScheduleFrequencyPicker value={editCron} onChange={setEditCron} compact />
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${s.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                          <p className="truncate font-semibold text-zinc-100">{s.name}</p>
                          <span className="rounded-md border border-white/[0.08] bg-[#0A0A0C] px-2 py-0.5 text-[10.5px] font-medium text-blue-300">
                            {describeCronPl(s.cronExpr)}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          Strefa: {s.timezone} · Ostatnie: {formatDt(s.lastRunAt)} · Następne: {formatDt(s.nextRunAt)}
                        </p>
                      </>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRunNow(s)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-45 cursor-pointer"
                      >
                        <Play className="h-3 w-3 fill-current" /> Uruchom teraz
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggle(s)}
                        title={s.enabled ? 'Wyłącz' : 'Włącz'}
                        className={`rounded-lg border p-1.5 cursor-pointer ${s.enabled ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-white/10 bg-[#0A0A0C] text-zinc-400'}`}
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditingId(s.id); setEditName(s.name); setEditCron(s.cronExpr); }}
                        title="Edytuj"
                        className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-1.5 text-zinc-300 hover:bg-white/10 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(s.id)}
                        title="Usuń"
                        className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-1.5 text-zinc-400 hover:border-rose-500/35 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
