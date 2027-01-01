import { CheckCircle2, Download, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { useExperimentalFeatures } from '../../hooks/useExperimentalFeatures';
import { NexusLogo } from '../NexusLogo';
import type { AppUpdaterController } from './useAppUpdater';
import { formatVersionBadge } from './updaterTypes';

interface AboutAppSectionProps {
  updater?: AppUpdaterController;
}

export function AboutAppSection({ updater }: AboutAppSectionProps) {
  const updaterState = updater?.updaterState ?? { status: 'idle' as const, availableVersion: null, downloadPercent: 0, error: null };
  const appInfo = updater?.appInfo ?? null;
  const currentVersion = updater?.currentVersion ?? null;
  const modeLabel = updater?.modeLabel ?? 'Web';
  const isSupported = updater?.isSupported ?? false;
  const [showExperimental, setShowExperimental] = useExperimentalFeatures();
  const versionBadge = formatVersionBadge(currentVersion);
  const availableBadge = formatVersionBadge(updaterState.availableVersion);
  const isChecking = updaterState.status === 'checking';
  const isDownloading = updaterState.status === 'downloading';

  return (
    <div className="space-y-4">
      {/* Identity card */}
      <div className="overflow-hidden rounded-2xl border border-[#2563EB]/30 bg-[#0B1120]">
        <div className="h-[3px] w-full bg-gradient-to-r from-[#2563EB] via-sky-400 to-[#10B981]" />
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <NexusLogo className="h-12 w-12 shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[18px] font-bold tracking-tight text-zinc-50">NEXUS</h3>
                <span className="rounded-full border border-[#10B981]/40 bg-[#10B981]/15 px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-[#34D399]">
                  {versionBadge}
                </span>
                <span className="rounded-full border border-[#2563EB]/40 bg-[#2563EB]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#60A5FA]">
                  {modeLabel}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-zinc-400">
                Centrum wieloagentowe AI z lokalnym skarbcem kluczy, Video Studio i Computer Use.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updater?.openWhatsNew('current')}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.1] cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#34D399]" />
            Co nowego w tej wersji
          </button>
        </div>
      </div>

      {/* Experimental Beta toggle */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <div>
            <h4 className="text-[13.5px] font-semibold text-zinc-100">
              Pokaż funkcje eksperymentalne (Beta)
            </h4>
            <p className="mt-0.5 text-[12px] text-zinc-400">
              Domyślnie wyłączone dla czystego widoku Rdzenia. Włączenie pokazuje: Mission Control, Nauka, Video Studio, App Studio i Pulpit.
            </p>
          </div>
          <input
            type="checkbox"
            aria-label="Pokaż funkcje eksperymentalne (Beta)"
            checked={showExperimental}
            onChange={(e) => setShowExperimental(e.target.checked)}
            className="h-4.5 w-4.5 shrink-0 accent-[#10B981] cursor-pointer"
          />
        </label>
      </div>

      {/* Auto-update panel */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-[13.5px] font-semibold text-zinc-100">Aktualizacje aplikacji</h4>
            <p className="mt-0.5 text-[12px] text-zinc-400">
              {isSupported
                ? 'Sprawdź dostępność nowych wydań z GitHub Releases (weryfikacja SHA-512).'
                : 'Auto-update dotyczy instalatora Windows .exe.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void updater?.checkForUpdates()}
            disabled={!isSupported || isChecking || isDownloading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#10B981] px-3.5 text-[12px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            {isChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Sprawdź aktualizacje
          </button>
        </div>

        {/* Live status box */}
        {isSupported && (
          <div className="rounded-xl border border-white/[0.07] bg-[#0B1120]/70 px-3.5 py-2.5 text-[12px]">
            {updaterState.status === 'idle' && (
              <span className="text-zinc-400">Gotowe do sprawdzenia aktualizacji.</span>
            )}
            {updaterState.status === 'checking' && (
              <span className="inline-flex items-center gap-2 text-sky-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Sprawdzanie dostępnych aktualizacji…
              </span>
            )}
            {updaterState.status === 'not-available' && (
              <span className="inline-flex items-center gap-2 text-[#34D399]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Masz najnowszą wersję ({versionBadge}).
              </span>
            )}
            {updaterState.status === 'available' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-sky-300">Dostępna {availableBadge}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updater?.openWhatsNew('preview')}
                    className="rounded-lg border border-white/15 px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    Zobacz zmiany
                  </button>
                  <button
                    type="button"
                    onClick={() => void updater?.downloadUpdate()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    Pobierz
                  </button>
                </div>
              </div>
            )}
            {updaterState.status === 'downloading' && (
              <span className="text-sky-300">
                Pobieram aktualizację {availableBadge}… {updaterState.downloadPercent}%
              </span>
            )}
            {updaterState.status === 'downloaded' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[#34D399]">Aktualizacja {availableBadge} gotowa!</span>
                <button
                  type="button"
                  onClick={() => void updater?.installUpdate()}
                  className="rounded-lg bg-[#10B981] px-2.5 py-1 text-[11.5px] font-semibold text-[#062219] hover:bg-[#34D399] cursor-pointer"
                >
                  Zainstaluj i zrestartuj
                </button>
              </div>
            )}
            {updaterState.status === 'error' && (
              <span className="text-rose-300">{updaterState.error || 'Błąd sprawdzania aktualizacji.'}</span>
            )}
          </div>
        )}
      </div>

      {/* Recent changelog history */}
      <div className="space-y-2">
        <h4 className="px-1 text-[12.5px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
          Ostatnie wydania
        </h4>
        {appInfo && appInfo.entries.length > 0 ? (
          <div className="space-y-2">
            {appInfo.entries.slice(0, 4).map((entry) => {
              const summaryLines = entry.body
                .split('\n')
                .map((l) => l.trim())
                .filter((l) => l.startsWith('- '))
                .slice(0, 3)
                .map((l) => l.replace(/^- /, '').replace(/\*\*/g, ''));

              return (
                <div
                  key={entry.version}
                  className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12.5px] font-semibold text-zinc-100">
                      {entry.title}
                    </span>
                    {entry.date && (
                      <span className="text-[11px] text-zinc-500">{entry.date}</span>
                    )}
                  </div>
                  {summaryLines.length > 0 && (
                    <ul className="mt-2 space-y-1 text-[12px] text-zinc-400">
                      {summaryLines.map((item, idx) => (
                        <li key={idx} className="truncate">
                          •{' '}
                          {item.split(/(`[^`]+`)/g).map((part, pIdx) =>
                            part.startsWith('`') && part.endsWith('`') ? (
                              <code
                                key={pIdx}
                                className="rounded bg-white/[0.08] px-1 py-[1px] font-mono text-[11px] text-zinc-200"
                              >
                                {part.slice(1, -1)}
                              </code>
                            ) : (
                              <span key={pIdx}>{part}</span>
                            ),
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-3.5 text-[12px] text-zinc-400">
            Brak załadowanej historii zmian. Kliknij „Co nowego w tej wersji”, aby sprawdzić ponownie.
          </div>
        )}
      </div>
    </div>
  );
}
