import React from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import { downloadViaApi } from '../../utils/apiClient';
import { formatBytes, getMediaDownloadUrl, type MediaAsset } from '../../utils/mediaVaultApi.ts';
import { MarkdownRenderer } from '../chat/MarkdownRenderer.tsx';

interface DocumentFallbackCardProps {
  asset: MediaAsset;
  onDownload: () => void;
}

export function isHtmlAsset(asset: MediaAsset): boolean {
  const lower = asset.filename.toLowerCase();
  return lower.endsWith('.html') || lower.endsWith('.htm') || asset.mimeType.toLowerCase().startsWith('text/html');
}

export function isMarkdownAsset(asset: MediaAsset): boolean {
  const lower = asset.filename.toLowerCase();
  return lower.endsWith('.md') || asset.mimeType.toLowerCase().startsWith('text/markdown');
}

export function isInlineDocument(asset: MediaAsset): boolean {
  return asset.filename.toLowerCase().endsWith('.pdf') || isHtmlAsset(asset) || isMarkdownAsset(asset);
}

export function resolveBlobMime(asset: MediaAsset, headerType: string | null): string {
  const lower = asset.filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (headerType && headerType !== 'application/octet-stream') return headerType.split(';')[0].trim();
  return asset.mimeType || 'application/octet-stream';
}

export const DocumentFallbackCard: React.FC<DocumentFallbackCardProps> = ({ asset, onDownload }) => {
  const lower = asset.filename.toLowerCase();
  const isSpreadsheet = lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv');
  const isPresentation = lower.endsWith('.pptx') || lower.endsWith('.ppt');
  const Icon = isSpreadsheet ? FileSpreadsheet : isPresentation ? Presentation : FileText;
  const accent = isSpreadsheet
    ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
    : isPresentation
      ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
      : 'text-blue-300 border-blue-500/30 bg-blue-500/10';
  const ext = lower.includes('.') ? lower.split('.').pop()!.toUpperCase() : 'FILE';

  return (
    <div className="flex min-h-[42vh] flex-col items-center justify-center gap-4 rounded-xl border border-white/10 bg-[#141418] p-8 text-center">
      <div className={`flex h-16 w-16 items-center justify-center rounded-2xl border ${accent}`}>
        <Icon className="h-8 w-8" />
      </div>
      <div className="max-w-md space-y-1">
        <p className="truncate text-base font-semibold text-zinc-100">{asset.filename}</p>
        <p className="text-xs text-zinc-400">
          {ext} · {formatBytes(asset.sizeBytes)} · {asset.mimeType || 'Dokument'}
        </p>
        <p className="pt-1 text-xs text-zinc-500">
          Ten format nie obsługuje podglądu bezpośrednio w przeglądarce. Pobierz plik, aby otworzyć go lokalnie.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onDownload}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Pobierz plik
        </button>
        <button
          type="button"
          onClick={() => { void downloadViaApi(getMediaDownloadUrl(asset.id), asset.filename).catch(() => {}); }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Otwórz
        </button>
      </div>
    </div>
  );
};

export const MarkdownPreviewBox: React.FC<{ content: string }> = ({ content }) => (
  <div className="mx-auto max-h-[68vh] max-w-4xl overflow-auto rounded-xl border border-white/10 bg-[#121216] p-6 text-sm text-zinc-100">
    <MarkdownRenderer content={content} />
  </div>
);
