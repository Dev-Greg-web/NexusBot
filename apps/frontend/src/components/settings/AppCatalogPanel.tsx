import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppWindow, Play, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import {
  fetchAppCatalogApi,
  revokeAppCatalogApi,
  scanAppCatalogApi,
  testOpenCatalogAppApi,
  updateCatalogAppApi,
  type AppCatalogStats,
  type IndexedAppItem,
} from '../../utils/instantCommandsApi';

const SOURCE_LABELS: Record<IndexedAppItem['source'], string> = {
  alias: 'Wbudowane',
  start_menu: 'Menu Start',
  desktop: 'Pulpit',
  registry: 'Rejestr',
  uwp: 'Store / UWP',
};

export function AppCatalogPanel({ supported }: { supported: boolean }) {
  const [stats, setStats] = useState<AppCatalogStats | null>(null);
  const [apps, setApps] = useState<IndexedAppItem[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!supported) return;
    const res = await fetchAppCatalogApi();
    if (res.ok && res.stats) {
      setStats(res.stats);
      setApps(res.apps);
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async (grantConsent: boolean) => {
    setBusy(true);
    setFeedback(null);
    const res = await scanAppCatalogApi(grantConsent);
    setBusy(false);
    if (res.ok && res.stats) {
      setStats(res.stats);
      setApps(res.apps);
      setFeedback(`Zeskanowano ${res.stats.totalApps} aplikacji (${res.stats.offlineCommandsCount} komend offline).`);
    } else {
      setFeedback(res.error || 'Nie udało się zeskanować aplikacji.');
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    const res = await revokeAppCatalogApi();
    setBusy(false);
    if (res.ok && res.stats) {
      setStats(res.stats);
      setApps(res.apps);
      setFeedback('Cofnięto zgodę i wyczyszczono lokalny indeks.');
    }
  };

  const handleToggle = async (app: IndexedAppItem) => {
    if (!app.id) return;
    const res = await updateCatalogAppApi({ id: app.id, enabled: !(app.enabled !== false) });
    if (res.ok && res.stats) {
      setStats(res.stats);
      setApps(res.apps);
    }
  };

  const handleSaveAliases = async (app: IndexedAppItem) => {
    if (!app.id) return;
    const raw = aliasDrafts[app.id] ?? (app.customAliases ?? []).join(', ');
    const aliases = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await updateCatalogAppApi({ id: app.id, aliases });
    if (res.ok && res.stats) {
      setStats(res.stats);
      setApps(res.apps);
      setFeedback(`Zapisano aliasy dla ${app.name}.`);
    }
  };

  const handleTestOpen = async (app: IndexedAppItem) => {
    const res = await testOpenCatalogAppApi(app.name);
    setFeedback(res.summary);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps.slice(0, 80);
    return apps.filter((a) =>
      a.name.toLowerCase().includes(q)
      || (a.customAliases ?? []).some((al) => al.toLowerCase().includes(q)),
    ).slice(0, 80);
  }, [apps, search]);

  if (!supported) return null;

  if (!stats || !stats.consentGranted) {
    return (
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-100">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          Katalog aplikacji offline (0 zł)
        </div>
        <p className="text-[12px] text-zinc-300 leading-relaxed">
          Aby odblokować sterowanie wszystkimi aplikacjami głosowo (0 LLM, 0 zł), NEXUS może wykonać
          jednorazowy lokalny skan Menu Start, Pulpitu, rejestru Windows i Microsoft Store.
          Dane pozostają wyłącznie na Twoim dysku i nigdy nie są wysyłane do chmury.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleScan(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[12px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {busy ? 'Skanowanie…' : 'Zezwól i zeskanuj aplikacje'}
        </button>
        {feedback && <div className="text-[11.5px] text-zinc-300">{feedback}</div>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-zinc-100">
            <AppWindow className="h-4 w-4 text-blue-400" />
            {stats.activeApps} aktywnych aplikacji · {stats.offlineCommandsCount} komend offline (0 zł)
          </h4>
          <p className="mt-0.5 text-[11.5px] text-zinc-400">
            Menu Start: {stats.countsBySource.start_menu} · Pulpit: {stats.countsBySource.desktop} ·
            Rejestr: {stats.countsBySource.registry} · UWP: {stats.countsBySource.uwp}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} onClick={() => void handleScan(false)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/15 px-2.5 text-[11.5px] text-zinc-200 hover:bg-white/10 disabled:opacity-50 cursor-pointer">
            <RefreshCw className="h-3 w-3" />
            Ponów skan
          </button>
          <button type="button" disabled={busy} onClick={() => void handleRevoke()} className="inline-flex h-7 items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 text-[11.5px] text-red-300 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer">
            <Trash2 className="h-3 w-3" />
            Cofnij zgodę i wyczyść
          </button>
        </div>
      </div>

      {feedback && <div className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11.5px] text-zinc-200">{feedback}</div>}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Szukaj aplikacji lub aliasu…"
          className="w-full rounded-lg border border-white/10 bg-[#0B1120] pl-8 pr-3 py-1.5 text-[12px] text-white"
        />
      </div>

      <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
        {filtered.map((app) => {
          const id = app.id ?? `${app.source}:${app.name}`;
          const enabled = app.enabled !== false;
          const draftVal = aliasDrafts[id] ?? (app.customAliases ?? []).join(', ');
          return (
            <div key={id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#0B1120]/70 px-2.5 py-2 text-[12px]">
              <button
                type="button"
                onClick={() => void handleToggle(app)}
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium cursor-pointer ${enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-700/50 text-zinc-400'}`}
              >
                {enabled ? 'Wł.' : 'Wył.'}
              </button>
              <span className="min-w-[140px] flex-1 font-medium text-zinc-100 truncate">{app.name}</span>
              <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400">{SOURCE_LABELS[app.source]}</span>
              <input
                value={draftVal}
                onChange={(e) => setAliasDrafts((prev) => ({ ...prev, [id]: e.target.value }))}
                onBlur={() => void handleSaveAliases(app)}
                placeholder="Aliasy (po przecinku)"
                className="w-40 rounded border border-white/10 bg-black/30 px-2 py-0.5 text-[11px] text-zinc-200"
              />
              <button
                type="button"
                onClick={() => void handleTestOpen(app)}
                className="inline-flex h-6 items-center gap-1 rounded border border-blue-500/30 bg-blue-500/10 px-2 text-[10.5px] text-blue-300 hover:bg-blue-500/20 cursor-pointer"
              >
                <Play className="h-2.5 w-2.5" />
                Test: Otwórz
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
