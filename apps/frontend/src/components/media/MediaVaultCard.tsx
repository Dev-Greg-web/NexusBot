import { Download, Eye, FileArchive, FileCode2, FileSpreadsheet, FileText, Image, Music, Pin, Presentation, Video } from 'lucide-react';
import { pinArtifactToChat } from '../../hooks/usePinnedArtifacts.ts';
import { apiFetch } from '../../utils/apiClient.ts';
import { formatBytes, getMediaDownloadUrl, type MediaAsset } from '../../utils/mediaVaultApi.ts';
import { VaultThumbnail } from './VaultThumbnail.tsx';

interface Props {
  asset: MediaAsset;
  selected: boolean;
  isDuplicate?: boolean;
  onToggleSelect: (id: string) => void;
  onPreview: (asset: MediaAsset) => void;
  onTogglePin: (asset: MediaAsset) => void;
}

function fileExtBadge(asset: MediaAsset): { label: string; cls: string; icon: typeof FileText } {
  const ext = asset.filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return { label: 'PDF', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/25', icon: FileText };
  if (ext === 'docx' || ext === 'doc') return { label: 'DOCX', cls: 'bg-blue-500/15 text-blue-300 border-blue-500/25', icon: FileText };
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return { label: 'XLSX', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25', icon: FileSpreadsheet };
  if (ext === 'pptx' || ext === 'ppt') return { label: 'PPTX', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/25', icon: Presentation };
  if (ext === 'html' || ext === 'htm') return { label: 'HTML', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/25', icon: FileCode2 };
  if (asset.kind === 'image') return { label: ext.toUpperCase() || 'IMG', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/25', icon: Image };
  if (asset.kind === 'video') return { label: ext.toUpperCase() || 'VID', cls: 'bg-pink-500/15 text-pink-300 border-pink-500/25', icon: Video };
  if (asset.kind === 'audio') return { label: ext.toUpperCase() || 'AUD', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/25', icon: Music };
  if (asset.kind === 'archive') return { label: 'ZIP', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/25', icon: FileArchive };
  return { label: ext.toUpperCase() || 'FILE', cls: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25', icon: FileText };
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function MediaVaultCard({ asset, selected, isDuplicate, onToggleSelect, onPreview, onTogglePin }: Props) {
  const badge = fileExtBadge(asset);
  const Icon = badge.icon;

  return (
    <div
      className={`group flex flex-col gap-2.5 rounded-xl border p-3 transition ${
        selected ? 'border-[#3B82F6] bg-[#3B82F6]/10' : 'border-white/[0.08] bg-[#141417] hover:border-white/[0.18]'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(asset.id)}
          className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#3B82F6] cursor-pointer"
        />
        {asset.kind === 'image' ? (
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0F0F13]">
            <VaultThumbnail assetId={asset.id} alt={asset.filename} />
          </div>
        ) : (
          <div className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg border ${badge.cls}`}>
            <Icon className="h-4 w-4" />
            <span className="mt-0.5 text-[8px] font-bold tracking-wider">{badge.label}</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-xs font-semibold text-zinc-100" title={asset.filename}>{asset.filename}</p>
            {asset.pinned && <Pin className="h-3 w-3 shrink-0 text-amber-300" />}
            {isDuplicate && (
              <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold text-amber-300">DUP</span>
            )}
          </div>
          <p className="mt-0.5 text-[10.5px] text-zinc-400">
            {formatBytes(asset.sizeBytes)} · {badge.label} · {formatShortDate(asset.createdAt)}
          </p>
          {asset.provider?.startsWith('motion-studio:') && (
            <p className="mt-1 inline-flex max-w-full truncate rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9.5px] text-cyan-200">
              Wygenerowano: {asset.provider.replace('motion-studio:', '')}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPreview(asset)}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-[#1B1B20] py-1 text-[11px] text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
        >
          <Eye className="h-3 w-3" /> Podgląd
        </button>
        <button
          type="button"
          title="Pobierz"
          onClick={() => {
            void apiFetch(getMediaDownloadUrl(asset.id)).then(async (res) => {
              if (!res.ok) return;
              const url = URL.createObjectURL(await res.blob());
              const a = document.createElement('a');
              a.href = url; a.download = asset.filename;
              document.body.appendChild(a); a.click(); a.remove();
              URL.revokeObjectURL(url);
            }).catch(() => {});
          }}
          className="rounded-lg bg-[#3B82F6] p-1.5 text-white hover:bg-blue-500 cursor-pointer"
        >
          <Download className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onTogglePin(asset)}
          className={`rounded-lg border p-1.5 cursor-pointer ${
            asset.pinned ? 'border-amber-400/35 bg-amber-500/20 text-amber-300' : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.1]'
          }`}
          title="Przypnij na górze"
        >
          <Pin className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => pinArtifactToChat({ id: `vault-${asset.id}`, title: asset.filename, kind: asset.kind, path: asset.relativePath, source: 'vault' })}
          className="rounded-lg border border-amber-400/25 bg-amber-500/15 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
        >
          Do czatu
        </button>
      </div>
    </div>
  );
}
