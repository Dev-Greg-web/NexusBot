import React, { useEffect, useState } from 'react';
import { ExternalLink, Plus, RefreshCw, Tag, Trash2 } from 'lucide-react';
import {
  checkPriceWatchersNow,
  createPriceWatcher,
  deletePriceWatcher,
  listPriceWatchers,
  type PriceWatcherItem,
} from '../../utils/proactivePulseApi.ts';

export const PriceWatchersSection: React.FC = () => {
  const [watchers, setWatchers] = useState<PriceWatcherItem[]>([]);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [checking, setChecking] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = () => {
    listPriceWatchers().then(setWatchers).catch(() => {});
  };

  useEffect(() => { load(); }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!url.trim()) {
      setErrorMsg('Podaj adres URL strony.');
      return;
    }
    try {
      const parsedTarget = targetPrice.trim() ? Number(targetPrice.replace(',', '.')) : null;
      await createPriceWatcher({
        title: title.trim(),
        url: url.trim(),
        targetPrice: parsedTarget !== null && Number.isFinite(parsedTarget) ? parsedTarget : null,
      });
      setTitle('');
      setUrl('');
      setTargetPrice('');
      setStatusMsg('Dodano stronę do obserwacji (0 tokenów).');
      load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Nie udało się dodać obserwatora.');
    }
  };

  const handleCheck = async () => {
    setChecking(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await checkPriceWatchersNow();
      setStatusMsg(`Sprawdzono: ${res.checked} · Zmiany: ${res.changed}${res.errors.length ? ` · Błędy: ${res.errors.length}` : ''}`);
      load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Błąd sprawdzania cen.');
    } finally {
      setChecking(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deletePriceWatcher(id);
      setWatchers((prev) => prev.filter((w) => w.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Nie udało się usunąć obserwatora.');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-emerald-400" />
          <h4 className="text-xs font-semibold text-zinc-100">Obserwowane ceny i strony</h4>
          <span className="rounded-md bg-[#1B1B20] px-1.5 py-0.5 text-[10px] text-zinc-400">0 tokenów</span>
        </div>
        <button
          type="button"
          disabled={checking || watchers.length === 0}
          onClick={handleCheck}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1B1B20] px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
          {checking ? 'Sprawdzam…' : 'Sprawdź teraz'}
        </button>
      </div>

      <form onSubmit={handleAdd} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Nazwa (np. Słuchawki Sony)"
          className="rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 sm:col-span-3"
        />
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://sklep.pl/produkt"
          className="rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 sm:col-span-5"
        />
        <input
          type="text"
          value={targetPrice}
          onChange={(e) => setTargetPrice(e.target.value)}
          placeholder="Cel (np. 999)"
          className="rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 sm:col-span-2"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#3B82F6] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500 sm:col-span-2 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Dodaj
        </button>
      </form>

      {statusMsg && <p className="text-[11px] text-emerald-400">{statusMsg}</p>}
      {errorMsg && <p className="text-[11px] text-rose-400">{errorMsg}</p>}

      {watchers.length === 0 ? (
        <p className="text-[11px] text-zinc-500">Brak obserwowanych stron. Dodaj link produktu, aby otrzymywać alerty o spadku ceny.</p>
      ) : (
        <div className="space-y-1.5">
          {watchers.map((w) => (
            <div key={w.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#1B1B20]/70 px-3 py-2 text-[11px]">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-zinc-100">
                  <span className="truncate">{w.title}</span>
                  <a href={w.url} target="_blank" rel="noreferrer" className="text-zinc-500 hover:text-zinc-300" aria-label="Otwórz link">
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 truncate text-[10.5px] text-zinc-400">
                  Ostatnia: {w.lastPrice !== null ? `${w.lastPrice} ${w.currency}` : 'nie sprawdzano'}
                  {w.targetPrice !== null ? ` · Cel: ≤ ${w.targetPrice} ${w.currency}` : ''}
                  {w.lastCheckedAt ? ` · ${w.lastCheckedAt.slice(0, 16).replace('T', ' ')}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(w.id)}
                className="shrink-0 rounded-md p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-rose-400 cursor-pointer"
                aria-label="Usuń obserwatora"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
