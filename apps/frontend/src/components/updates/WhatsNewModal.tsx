import { useEffect } from 'react';
import { Download, Sparkles, X } from 'lucide-react';
import type { AppVersionInfo } from '../../utils/appVersionApi';
import { MarkdownRenderer } from '../chat/MarkdownRenderer';
import { NexusLogo } from '../NexusLogo';
import { formatVersionBadge, normalizeVersion, type NormalizedUpdaterState, type WhatsNewMode } from './updaterTypes';

interface WhatsNewModalProps {
  isOpen: boolean;
  mode: WhatsNewMode;
  currentVersion: string | null;
  updaterState: NormalizedUpdaterState;
  appInfo: AppVersionInfo | null;
  onClose: () => void;
  onDownload?: () => void;
}

function resolveNotes(
  mode: WhatsNewMode,
  currentVersion: string | null,
  updaterState: NormalizedUpdaterState,
  appInfo: AppVersionInfo | null,
): { versionLabel: string; content: string; sourceLabel: string } {
  const targetVer = normalizeVersion(updaterState.availableVersion);
  const currVer = normalizeVersion(currentVersion ?? appInfo?.version);

  if (mode === 'preview' && targetVer) {
    if (updaterState.releaseNotes) {
      return {
        versionLabel: `v${targetVer}`,
        content: updaterState.releaseNotes,
        sourceLabel: 'GitHub Releases',
      };
    }
    const match = appInfo?.entries.find((e) => e.version === targetVer);
    if (match?.body) {
      return {
        versionLabel: `v${targetVer}`,
        content: match.body,
        sourceLabel: 'CHANGELOG.md',
      };
    }
    return {
      versionLabel: `v${targetVer}`,
      content: appInfo?.latestReleaseNotes || appInfo?.changelog || 'Brak szczegółowego opisu zmian dla tej wersji.',
      sourceLabel: 'CHANGELOG.md',
    };
  }

  const matchedCurrent = currVer ? appInfo?.entries.find((e) => e.version === currVer) : null;
  if (matchedCurrent?.body) {
    return {
      versionLabel: `v${matchedCurrent.version}`,
      content: matchedCurrent.body,
      sourceLabel: 'CHANGELOG.md',
    };
  }
  if (updaterState.releaseNotes && mode === 'post-update') {
    return {
      versionLabel: formatVersionBadge(currVer),
      content: updaterState.releaseNotes,
      sourceLabel: 'GitHub Releases',
    };
  }
  if (appInfo?.entries[0]?.body) {
    return {
      versionLabel: `v${appInfo.entries[0].version}`,
      content: appInfo.entries[0].body,
      sourceLabel: 'CHANGELOG.md',
    };
  }
  return {
    versionLabel: formatVersionBadge(currVer),
    content: appInfo?.changelog || 'Brak zapisanego opisu zmian w pliku `CHANGELOG.md`.',
    sourceLabel: 'CHANGELOG.md',
  };
}

export function WhatsNewModal({
  isOpen,
  mode,
  currentVersion,
  updaterState,
  appInfo,
  onClose,
  onDownload,
}: WhatsNewModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const { versionLabel, content, sourceLabel } = resolveNotes(mode, currentVersion, updaterState, appInfo);

  const heading =
    mode === 'post-update'
      ? `Zaktualizowano do NEXUS ${versionLabel}!`
      : mode === 'preview'
        ? `Co się zmieniło w NEXUS ${versionLabel}?`
        : `Co nowego w NEXUS ${versionLabel}`;

  const subtitle =
    mode === 'post-update'
      ? 'Zobacz, co nowego pojawiło się w tej wersji aplikacji.'
      : mode === 'preview'
        ? 'Podsumowanie zmian przed zainstalowaniem aktualizacji.'
        : 'Najważniejsze nowości, ulepszenia i poprawki.';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
    >
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[#2563EB]/35 bg-[#0B1120] shadow-2xl shadow-black/70 sm:max-h-[84dvh] sm:rounded-2xl">
        <div className="h-[3px] w-full bg-gradient-to-r from-[#2563EB] via-sky-400 to-[#10B981]" />

        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] bg-[#0F172A]/80 px-5 py-4">
          <div className="flex items-start gap-3">
            <NexusLogo className="mt-0.5 h-10 w-10 shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="whats-new-title" className="text-[16px] font-semibold tracking-tight text-zinc-50">
                  {heading}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#10B981]/35 bg-[#10B981]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#34D399]">
                  <Sparkles className="h-3 w-3" />
                  {versionLabel}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-zinc-400">
                {subtitle} · źródło: <span className="text-zinc-300">{sourceLabel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij okno Co nowego"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="nx-scroll flex-1 overflow-y-auto px-5 py-4 text-zinc-100">
          <MarkdownRenderer content={content} />
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] bg-[#0F172A]/80 px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {mode === 'preview' && updaterState.status === 'available' && onDownload && (
            <button
              type="button"
              onClick={() => {
                onDownload();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#10B981] px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg shadow-[#2563EB]/25 transition hover:brightness-110 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Pobierz aktualizację
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.12] cursor-pointer"
          >
            {mode === 'post-update' ? 'Super, dzięki!' : 'Zamknij'}
          </button>
        </div>
      </div>
    </div>
  );
}
