import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Download, ExternalLink, FolderArchive, Loader2, Pin, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient.ts';
import {
  DocumentFallbackCard,
  MarkdownPreviewBox,
  isHtmlAsset,
  isInlineDocument,
  isMarkdownAsset,
  resolveBlobMime,
} from './DocumentPreviewCard.tsx';
import {
  formatBytes,
  getArchiveEntries,
  getMediaDownloadUrl,
  getMediaPreviewUrl,
  setMediaPinned,
  type MediaAsset,
  type ZipEntryInfo,
} from '../../utils/mediaVaultApi.ts';

interface MediaPreviewModalProps {
  asset: MediaAsset | null;
  onClose: () => void;
  onUpdated?: (asset: MediaAsset) => void;
}

export const MediaPreviewModal: React.FC<MediaPreviewModalProps> = ({ asset, onClose, onUpdated }) => {
  const [entries, setEntries] = useState<ZipEntryInfo[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mdText, setMdText] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(false);
  const [blobError, setBlobError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const needsBlobPreview = Boolean(
    asset && (asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio' || (asset.kind === 'document' && isInlineDocument(asset))),
  );

  useEffect(() => {
    if (!asset || asset.kind !== 'archive') {
      setEntries([]);
      return;
    }
    setLoadingEntries(true);
    getArchiveEntries(asset.id)
      .then(setEntries)
      .catch(() => setEntries([]))
      .finally(() => setLoadingEntries(false));
  }, [asset]);

  useEffect(() => {
    if (!asset || !needsBlobPreview) {
      setBlobUrl(null);
    setMdText(null);
      setBlobError(null);
      setLoadingBlob(false);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoadingBlob(true);
    setBlobError(null);
    setBlobUrl(null);
    setMdText(null);

    apiFetch(getMediaPreviewUrl(asset.id))
      .then(async (res) => {
        if (!res.ok) {
          const msg = await res.text().catch(() => '');
          throw new Error(msg.slice(0, 160) || `HTTP ${res.status}`);
        }
        if (isMarkdownAsset(asset)) {
          const text = await res.text();
          if (!cancelled) setMdText(text);
          return;
        }
        const raw = await res.blob();
        const mime = resolveBlobMime(asset, res.headers.get('content-type'));
        const typedBlob = raw.type === mime ? raw : new Blob([raw], { type: mime });
        createdUrl = URL.createObjectURL(typedBlob);
        if (cancelled) {
          URL.revokeObjectURL(createdUrl);
          return;
        }
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          setBlobError(err instanceof Error ? err.message : 'Nie udało się wczytać podglądu pliku.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBlob(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [asset, needsBlobPreview, retryCount]);

  const handleDownload = useCallback(async () => {
    if (!asset) return;
    try {
      if (blobUrl) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = asset.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      const res = await apiFetch(getMediaDownloadUrl(asset.id));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = asset.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBlobError(err instanceof Error ? err.message : 'Błąd pobierania pliku.');
    }
  }, [asset, blobUrl]);

  if (!asset) return null;

  const togglePin = async () => {
    try {
      const updated = await setMediaPinned(asset.id, !asset.pinned);
      onUpdated?.(updated);
    } catch {
      // ignore UI error
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="flex max-h-[95dvh] w-full max-w-[100vw] flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-[#141417] text-zinc-100 shadow-2xl sm:max-h-[90dvh] sm:max-w-4xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{asset.filename}</h3>
            <p className="text-xs text-zinc-400">
              {formatBytes(asset.sizeBytes)} · {asset.storageProvider} · {new Date(asset.createdAt).toLocaleString()}
              {asset.provider?.startsWith('motion-studio:') && (
                <> · <span className="font-mono text-cyan-300">Wygenerowano: {asset.provider.replace('motion-studio:', '')}</span></>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePin}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                asset.pinned ? 'bg-amber-500/20 text-amber-300' : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {asset.pinned ? 'Zachowano' : 'Zachowaj'}
            </button>
            {blobUrl && (
              <button
                type="button"
                onClick={() => {
                  const win = window.open(blobUrl, '_blank');
                  if (!win) {
                    const a = document.createElement('a');
                    a.href = blobUrl;
                    a.target = '_blank';
                    a.rel = 'noopener';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Otwórz w nowej karcie
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Pobierz
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {needsBlobPreview && loadingBlob && (
            <div className="flex h-[56vh] flex-col items-center justify-center gap-2.5 text-xs text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-[#3B82F6]" />
              <span>Wczytywanie podglądu pliku…</span>
            </div>
          )}

          {needsBlobPreview && !loadingBlob && blobError && (
            <div className="flex h-[46vh] flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-center">
              <AlertCircle className="h-7 w-7 text-rose-400" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-rose-200">Nie udało się wczytać podglądu</p>
                <p className="text-xs text-rose-300/80">{blobError}</p>
              </div>
              <button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Spróbuj ponownie
              </button>
            </div>
          )}

          {!loadingBlob && !blobError && blobUrl && asset.kind === 'image' && (
            <img src={blobUrl} alt={asset.filename} className="mx-auto max-h-[70vh] rounded-lg object-contain" />
          )}
          {!loadingBlob && !blobError && blobUrl && asset.kind === 'video' && (
            <video src={blobUrl} controls className="mx-auto max-h-[70vh] w-full rounded-lg bg-black" />
          )}
          {!loadingBlob && !blobError && blobUrl && asset.kind === 'audio' && (
            <div className="flex h-40 items-center justify-center">
              <audio src={blobUrl} controls className="w-full max-w-lg" />
            </div>
          )}
          {!loadingBlob && !blobError && asset.kind === 'document' && (
            isMarkdownAsset(asset) && mdText !== null ? (
              <MarkdownPreviewBox content={mdText} />
            ) : !isInlineDocument(asset) ? (
              <DocumentFallbackCard asset={asset} onDownload={() => void handleDownload()} />
            ) : blobUrl && isHtmlAsset(asset) ? (
              <iframe
                src={blobUrl}
                title={asset.filename}
                sandbox="allow-scripts allow-forms allow-modals"
                className="h-[68vh] w-full rounded-lg border border-white/10 bg-white"
              />
            ) : blobUrl ? (
              <iframe
                src={`${blobUrl}${asset.filename.toLowerCase().endsWith('.pdf') ? '#toolbar=1&view=FitH' : ''}`}
                title={asset.filename}
                className="h-[68vh] w-full rounded-lg border border-white/10 bg-white"
              />
            ) : null
          )}

          {asset.kind === 'archive' && (
            <div className="rounded-xl border border-white/10 bg-white/5 p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-zinc-300">
                <FolderArchive className="h-4 w-4 text-amber-300" />
                Zawartość archiwum ({entries.length})
              </div>
              {loadingEntries ? (
                <p className="text-xs text-zinc-400">Wczytywanie listy plików…</p>
              ) : entries.length === 0 ? (
                <p className="text-xs text-zinc-400">Archiwum jest puste lub nie można odczytać listy.</p>
              ) : (
                <ul className="divide-y divide-white/5 text-xs">
                  {entries.map((entry) => (
                    <li key={entry.name} className="flex items-center justify-between py-1.5">
                      <span className="truncate font-mono text-zinc-200">{entry.name}</span>
                      <span className="ml-3 shrink-0 text-zinc-400">{formatBytes(entry.sizeBytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {!needsBlobPreview && asset.kind !== 'archive' && (
            <div className="py-12 text-center text-sm text-zinc-400">
              Brak wbudowanego podglądu dla tego typu pliku. Użyj przycisku Pobierz.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
