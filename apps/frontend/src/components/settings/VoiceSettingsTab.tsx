import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Cpu, Download, Loader2, Mic, Trash2, X } from 'lucide-react';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';
import {
  fetchVoiceSettings,
  saveVoiceSettings,
  type SttEngineId,
  type SttLanguageMode,
  type TinyAsrPackInfo,
  type VoiceSettingsState,
} from '../../utils/voiceSettingsApi';
import type { TinyAsrWorkerResponse } from '../../workers/tinyAsrWorker';
import { TtsVoiceSection } from './TtsVoiceSection';

const CACHE_NAME = 'nexus-tinyasr-models-v1';

export function VoiceSettingsTab() {
  const [settings, setSettings] = useState<VoiceSettingsState>({ sttEngine: 'tinyasr', sttLanguage: 'auto', vadEnabled: true, ttsEngine: 'edge', ttsVoice: 'pl-PL-ZofiaNeural', effectiveEngine: 'tinyasr', whisperAvailableInMode: true, isCloud: false });
  const [packs, setPacks] = useState<TinyAsrPackInfo[]>([]);
  const [wasmMeta, setWasmMeta] = useState<{ wasmUrl?: string; vadUrl?: string }>({});
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [downloading, setDownloading] = useState<Record<string, boolean>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const checkBrowserCache = useCallback(async (packList: TinyAsrPackInfo[]) => {
    if (typeof caches === 'undefined') return;
    try {
      const cache = await caches.open(CACHE_NAME);
      const next = new Set<string>();
      for (const p of packList) {
        if (await cache.match(p.url)) next.add(p.id);
      }
      setCachedIds(next);
    } catch {
      // Cache API unavailable
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchVoiceSettings()
      .then((res) => {
        if (!active) return;
        setSettings(res.settings);
        setPacks(res.packs);
        setWasmMeta({ wasmUrl: res.wasmUrl, vadUrl: res.vadUrl });
        void checkBrowserCache(res.packs);
      })
      .catch((err) => {
        if (active) setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Błąd ładowania ustawień głosu.'));
      });
    return () => {
      active = false;
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [checkBrowserCache]);

  const ensureWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL('../../workers/tinyAsrWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<TinyAsrWorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        setProgress((prev) => ({ ...prev, [msg.packId]: msg.percent }));
      } else if (msg.type === 'downloaded') {
        setDownloading((prev) => ({ ...prev, [msg.packId]: false }));
        setProgress((prev) => ({ ...prev, [msg.packId]: 100 }));
        setCachedIds((prev) => new Set(prev).add(msg.packId));
        setStatusMsg(`Paczka TinyASR (${msg.packId}) pobrana i zapisana lokalnie.`);
        setError(null);
      } else if (msg.type === 'error' && msg.packId) {
        setDownloading((prev) => ({ ...prev, [msg.packId!]: false }));
        setError(formatUserFriendlyError(msg.message));
      }
    };
    workerRef.current = worker;
    return worker;
  }, []);

  const updatePatch = async (patch: Partial<Pick<VoiceSettingsState, 'sttEngine' | 'sttLanguage' | 'vadEnabled' | 'ttsEngine' | 'ttsVoice'>>) => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await saveVoiceSettings(patch);
      setSettings(res.settings);
      setPacks(res.packs);
      setStatusMsg('Zapisano ustawienia głosu.');
    } catch (err) {
      setError(formatUserFriendlyError(err instanceof Error ? err.message : 'Nie udało się zapisać ustawień.'));
    }
  };

  const handleDownloadPack = (pack: TinyAsrPackInfo) => {
    if (typeof WebAssembly !== 'object') {
      setError('Twoja przeglądarka nie obsługuje WebAssembly (WASM). W trybie lokalnym przełącz silnik na Whisper.cpp.');
      return;
    }
    setError(null);
    setStatusMsg(null);
    setDownloading((prev) => ({ ...prev, [pack.id]: true }));
    setProgress((prev) => ({ ...prev, [pack.id]: 0 }));
    ensureWorker().postMessage({ type: 'download', packId: pack.id, url: pack.url, minBytes: pack.minBytes, wasmUrl: wasmMeta.wasmUrl, vadUrl: wasmMeta.vadUrl });
  };

  const handleCancelPack = (packId: string) => {
    workerRef.current?.postMessage({ type: 'cancel', packId });
    setDownloading((prev) => ({ ...prev, [packId]: false }));
  };

  const handleDeletePack = async (pack: TinyAsrPackInfo) => {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(pack.url);
    }
    setCachedIds((prev) => { const next = new Set(prev); next.delete(pack.id); return next; });
    setProgress((prev) => { const next = { ...prev }; delete next[pack.id]; return next; });
    setStatusMsg(`Usunięto paczkę ${pack.id} z pamięci przeglądarki.`);
  };

  const engineCard = (id: SttEngineId, title: string, desc: string, badge: string, disabled = false) => {
    const active = settings.sttEngine === id;
    return (
      <button
        key={id}
        type="button"
        disabled={disabled}
        onClick={() => void updatePatch({ sttEngine: id })}
        className={`rounded-xl border p-3.5 text-left transition-colors ${
          active
            ? 'border-[#2563EB]/60 bg-[#2563EB]/10'
            : 'border-white/[0.08] bg-[#141417] hover:border-white/[0.16]'
        } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-zinc-100">{title}</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            active ? 'bg-[#10B981]/20 text-[#34D399]' : 'bg-white/[0.08] text-zinc-400'
          }`}>
            {badge}
          </span>
        </div>
        <p className="mt-1 text-[11.5px] text-zinc-400">{desc}</p>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Mic className="h-4 w-4 text-[#34D399]" />
        <h3 className="text-[14px] font-semibold text-zinc-100">Rozpoznawanie mowy (STT) — NEXUS Live</h3>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-200">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Engine selector */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {engineCard(
          'whisper',
          'Whisper.cpp — Domyślny lokalnie (PL+EN)',
          settings.isCloud
            ? 'Opcja niedostępna na serwerze Render — użyj TinyASR (WASM).'
            : 'Ciepły whisper-server.exe (large-v3-turbo) ze słownikiem PL+EN (NotebookLM, DaVinci Resolve, VS Code, Obsidian).',
          settings.isCloud ? 'Tylko lokalnie' : 'Domyślny · Lokalnie',
          settings.isCloud,
        )}
        {engineCard(
          'tinyasr',
          'TinyASR — Lekki WASM / Cloud (~35 MB)',
          'Licencja Apache 2.0 (Telegram). Działa na CPU / WASM w przeglądarce — zero VRAM i zero wysyłania audio.',
          settings.isCloud ? 'Domyślny · Cloud' : 'Lekki · WASM',
        )}
      </div>

      {/* Language + VAD */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#141417] p-3.5">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-sky-400" />
          <label htmlFor="stt-lang-select" className="text-[12.5px] font-medium text-zinc-200">
            Język rozpoznawania
          </label>
          <select
            id="stt-lang-select"
            value={settings.sttLanguage}
            onChange={(e) => void updatePatch({ sttLanguage: e.target.value as SttLanguageMode })}
            className="rounded-lg border border-white/15 bg-[#0B1120] px-2.5 py-1 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
          >
            <option value="auto">Automatyczny</option>
            <option value="pl">Polski (pl-cs-sk)</option>
            <option value="en">Angielski (en)</option>
          </select>
        </div>

        <label className="inline-flex items-center gap-2 text-[12px] text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.vadEnabled}
            onChange={(e) => void updatePatch({ vadEnabled: e.target.checked })}
          />
          Bramka ciszy (VAD) — ignoruj pusty szum
        </label>
      </div>

      {/* TinyASR packs */}
      <div className="space-y-2">
        <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
          Paczki modeli TinyASR (Apache 2.0, pobieranie na żądanie)
        </h4>
        {packs.map((pack) => {
          const isCached = cachedIds.has(pack.id) || Boolean(pack.cachedLocally);
          const isBusy = Boolean(downloading[pack.id]);
          const pct = progress[pack.id] ?? 0;
          return (
            <div
              key={pack.id}
              className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-zinc-100">{pack.label}</span>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-400">
                      ~{pack.sizeMb} MB
                    </span>
                    {isCached && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#34D399]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Pobrana
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    Licencja: {pack.license} · RAM: ~{pack.ramMb} MB · VRAM: {pack.vramMb} MB
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {isBusy ? (
                    <button
                      type="button"
                      onClick={() => handleCancelPack(pack.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-[11.5px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" /> Anuluj ({pct}%)
                    </button>
                  ) : isCached ? (
                    <button
                      type="button"
                      onClick={() => void handleDeletePack(pack)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[11.5px] text-zinc-300 hover:border-rose-500/40 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Usuń
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDownloadPack(pack)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2563EB] px-3 text-[11.5px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" /> Pobierz
                    </button>
                  )}
                </div>
              </div>

              {isBusy && (
                <div className="mt-2.5 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#10B981] transition-[width] duration-200"
                      style={{ width: `${Math.max(3, pct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <TtsVoiceSection settings={settings} onChange={(patch) => void updatePatch(patch)} />
    </div>
  );
}
