import { useEffect, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';

interface UpdaterState {
  enabled: boolean;
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version: string | null;
  percent: number;
  manual: boolean;
  message: string | null;
}

interface NexusUpdaterBridge {
  getState: () => Promise<UpdaterState>;
  check: () => Promise<UpdaterState>;
  download: () => Promise<UpdaterState>;
  install: () => Promise<boolean>;
  onStatus: (cb: (state: UpdaterState) => void) => () => void;
}

function getBridge(): NexusUpdaterBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { nexusUpdater?: NexusUpdaterBridge }).nexusUpdater;
  return candidate && typeof candidate.onStatus === 'function' ? candidate : null;
}

export function UpdateBanner() {
  const [state, setState] = useState<UpdaterState | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;
    let active = true;
    void bridge.getState().then((s) => { if (active) setState(s); }).catch(() => {});
    const unsub = bridge.onStatus((next) => {
      if (!active) return;
      setState(next);
      if (next.status === 'available' || next.status === 'downloaded' || next.manual) {
        setDismissed(false);
      }
    });
    return () => { active = false; unsub(); };
  }, []);

  const bridge = getBridge();
  if (!bridge || !state || !state.enabled || dismissed) return null;

  const show =
    state.status === 'available' ||
    state.status === 'downloading' ||
    state.status === 'downloaded' ||
    (state.manual && (state.status === 'not-available' || state.status === 'error'));
  if (!show) return null;

  return (
    <div
      role="status"
      className="fixed right-4 bottom-10 z-[65] flex max-w-sm items-center gap-3 rounded-xl border border-white/15 bg-[#16161B]/95 px-3.5 py-2.5 text-[12px] text-zinc-100 shadow-2xl backdrop-blur"
    >
      <div className="min-w-0 flex-1">
        {state.status === 'available' && (
          <span>Dostępna aktualizacja <strong>v{state.version ?? '?'}</strong></span>
        )}
        {state.status === 'downloading' && (
          <span>Pobieranie aktualizacji… {state.percent}%</span>
        )}
        {state.status === 'downloaded' && (
          <span>Aktualizacja <strong>v{state.version ?? '?'}</strong> gotowa</span>
        )}
        {state.status === 'not-available' && <span>Masz najnowszą wersję NEXUS.</span>}
        {state.status === 'error' && <span className="text-rose-300">{state.message || 'Błąd aktualizacji.'}</span>}
      </div>

      {state.status === 'available' && (
        <button
          type="button"
          onClick={() => void bridge.download()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#3B82F6] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#2563EB] cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Pobierz aktualizację
        </button>
      )}
      {state.status === 'downloaded' && (
        <button
          type="button"
          onClick={() => void bridge.install()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-emerald-500 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Zainstaluj i zrestartuj
        </button>
      )}

      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Zamknij powiadomienie o aktualizacji"
        className="shrink-0 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
