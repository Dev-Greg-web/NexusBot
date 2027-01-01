import { AlertTriangle, CheckCircle2, Download, RefreshCw, Sparkles, X } from 'lucide-react';
import { formatBytes, formatSpeed, formatVersionBadge, type NormalizedUpdaterState } from './updaterTypes';

interface UpdateBannerProps {
  state: NormalizedUpdaterState;
  dismissed: boolean;
  onDismiss: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onRetry: () => void;
  onViewChanges: () => void;
}

export function UpdateBanner({
  state,
  dismissed,
  onDismiss,
  onDownload,
  onInstall,
  onRetry,
  onViewChanges,
}: UpdateBannerProps) {
  if (!state.supported || dismissed) return null;

  const show =
    state.status === 'available' ||
    state.status === 'downloading' ||
    state.status === 'downloaded' ||
    (state.manual && (state.status === 'not-available' || state.status === 'error')) ||
    state.status === 'error';

  if (!show) return null;

  const targetVer = formatVersionBadge(state.availableVersion);
  const speedText = formatSpeed(state.bytesPerSecond);
  const progressMeta =
    state.total > 0
      ? `${formatBytes(state.transferred)} / ${formatBytes(state.total)}${speedText ? ` · ${speedText}` : ''}`
      : speedText;

  const isDownloaded = state.status === 'downloaded';
  const isError = state.status === 'error';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-16 right-3 left-3 z-[65] sm:bottom-10 sm:left-auto sm:right-4 sm:w-[376px] overflow-hidden rounded-2xl border bg-[#0B1120]/95 shadow-2xl shadow-black/50 backdrop-blur-md transition-all ${
        isDownloaded
          ? 'border-[#10B981]/50'
          : isError
            ? 'border-rose-500/40'
            : 'border-[#2563EB]/40'
      }`}
    >
      {/* Top gradient accent bar */}
      <div
        className={`h-[2px] w-full ${
          isDownloaded
            ? 'bg-gradient-to-r from-[#10B981] to-emerald-300'
            : isError
              ? 'bg-gradient-to-r from-rose-500 to-amber-500'
              : 'bg-gradient-to-r from-[#2563EB] via-sky-400 to-[#10B981]'
        }`}
      />

      <div className="p-3.5">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
              isDownloaded
                ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#34D399]'
                : isError
                  ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                  : 'border-[#2563EB]/40 bg-[#2563EB]/15 text-[#60A5FA]'
            }`}
          >
            {isDownloaded ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : isError ? (
              <AlertTriangle className="h-4 w-4" />
            ) : state.status === 'downloading' ? (
              <Download className="h-4 w-4 animate-pulse" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            {state.status === 'available' && (
              <>
                <p className="text-[13px] font-semibold text-zinc-100">
                  Dostępna nowa wersja NEXUS {targetVer}
                </p>
                <p className="mt-0.5 text-[11.5px] text-zinc-400">
                  Sprawdź, co nowego, albo pobierz aktualizację w tle.
                </p>
              </>
            )}

            {state.status === 'downloading' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[13px] font-semibold text-zinc-100">
                    Pobieram aktualizację {targetVer}…
                  </p>
                  <span className="shrink-0 font-mono text-[12px] font-semibold text-[#34D399]">
                    {state.downloadPercent}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#10B981] transition-[width] duration-300"
                    style={{ width: `${Math.max(2, state.downloadPercent)}%` }}
                  />
                </div>
                {progressMeta && (
                  <p className="mt-1.5 text-[11px] font-mono text-zinc-400">{progressMeta}</p>
                )}
              </>
            )}

            {state.status === 'downloaded' && (
              <>
                <p className="text-[13px] font-semibold text-[#34D399]">
                  Aktualizacja {targetVer} gotowa!
                </p>
                <p className="mt-0.5 text-[11.5px] text-zinc-300">
                  Aplikacja zrestartuje się dopiero po kliknięciu przycisku poniżej.
                </p>
              </>
            )}

            {state.status === 'not-available' && (
              <p className="text-[12.5px] font-medium text-zinc-100">
                Masz najnowszą wersję NEXUS.
              </p>
            )}

            {state.status === 'error' && (
              <>
                <p className="text-[13px] font-semibold text-rose-300">
                  Nie udało się zaktualizować
                </p>
                <p className="mt-0.5 break-words text-[11.5px] text-zinc-300">
                  {state.error || 'Wystąpił nieoczekiwany błąd podczas sprawdzania aktualizacji.'}
                </p>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Zamknij powiadomienie o aktualizacji"
            className="shrink-0 rounded-lg p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {(state.status === 'available' || state.status === 'downloaded' || state.status === 'error') && (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {state.status === 'available' && (
              <>
                <button
                  type="button"
                  onClick={onDismiss}
                  className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 cursor-pointer"
                >
                  Później
                </button>
                <button
                  type="button"
                  onClick={onViewChanges}
                  className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.1] cursor-pointer"
                >
                  Zobacz zmiany
                </button>
                <button
                  type="button"
                  onClick={onDownload}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#10B981] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-lg shadow-[#2563EB]/20 transition hover:brightness-110 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Pobierz
                </button>
              </>
            )}

            {state.status === 'downloaded' && (
              <>
                <button
                  type="button"
                  onClick={onDismiss}
                  className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 cursor-pointer"
                >
                  Później
                </button>
                <button
                  type="button"
                  onClick={onInstall}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] px-3 py-1.5 text-[11.5px] font-semibold text-[#062219] shadow-lg shadow-[#10B981]/25 transition hover:bg-[#34D399] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Zainstaluj i zrestartuj
                </button>
              </>
            )}

            {state.status === 'error' && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-[11.5px] font-semibold text-rose-200 transition hover:bg-rose-500/25 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Spróbuj ponownie
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
