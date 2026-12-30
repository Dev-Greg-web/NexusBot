import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clapperboard, FolderOpen, Search, Sparkles, Trash2 } from 'lucide-react';
import {
  deleteMediaBatch, formatBytes, getMediaAssetById, getMediaQuota,
  listMediaAssets, setMediaPinned, type MediaAsset, type MediaSortMode, type StorageQuotaSnapshot,
} from '../../utils/mediaVaultApi.ts';
import { MediaPreviewModal } from './MediaPreviewModal.tsx';
import { MediaVaultCard } from './MediaVaultCard.tsx';
import { MotionStudioModal } from '../motion/MotionStudioModal.tsx';
import { MotionStudioProgressBar } from '../motion/MotionStudioProgressBar.tsx';
import { useMotionStudioJob } from '../../hooks/useMotionStudioJob.ts';
import type { MediaNavTarget } from '../../hooks/useCrossViewNavigation.ts';

type VaultFilter = 'all' | 'video' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'pinned' | 'today' | 'week';

const FILTERS: Array<{ id: VaultFilter; label: string }> = [
  { id: 'all', label: 'Wszystkie' },
  { id: 'video', label: 'Wideo' },
  { id: 'pdf', label: 'PDF' },
  { id: 'docx', label: 'DOCX' },
  { id: 'xlsx', label: 'XLSX' },
  { id: 'pptx', label: 'PPTX' },
  { id: 'html', label: 'Aplikacje / HTML' },
  { id: 'pinned', label: 'Przypięte' },
  { id: 'today', label: 'Dzisiaj' },
  { id: 'week', label: 'Ten tydzień' },
];

const BAR_SEGMENTS: Array<{ key: keyof StorageQuotaSnapshot['byKind']; label: string; color: string }> = [
  { key: 'video', label: 'Wideo', color: 'bg-rose-500' },
  { key: 'audio', label: 'Audio', color: 'bg-purple-500' },
  { key: 'image', label: 'Obrazy', color: 'bg-sky-500' },
  { key: 'document', label: 'Dokumenty', color: 'bg-emerald-500' },
  { key: 'presentation', label: 'PPTX', color: 'bg-amber-500' },
  { key: 'archive', label: 'ZIP', color: 'bg-[#3B82F6]' },
];

function startOfDayMs(offsetDays = 0): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.getTime();
}

function groupLabel(iso: string): 'Dzisiaj' | 'Wczoraj' | 'Starsze' {
  const ts = new Date(iso).getTime();
  if (ts >= startOfDayMs(0)) return 'Dzisiaj';
  if (ts >= startOfDayMs(-1)) return 'Wczoraj';
  return 'Starsze';
}

export const MediaVaultPanel: React.FC<{ initialTarget?: MediaNavTarget | null }> = ({ initialTarget }) => {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [quota, setQuota] = useState<StorageQuotaSnapshot | null>(null);
  const [sort, setSort] = useState<MediaSortMode>('newest');
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [motionOpen, setMotionOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [nextAssets, nextQuota] = await Promise.all([listMediaAssets({ sort }), getMediaQuota()]);
    setAssets(nextAssets); setQuota(nextQuota);
  }, [sort]);
  const motion = useMotionStudioJob({ onComplete: () => { void refresh(); } });

  useEffect(() => { refresh().catch(() => {}); }, [refresh]);

  useEffect(() => {
    if (!initialTarget) return;
    if (initialTarget.assetId) {
      getMediaAssetById(initialTarget.assetId).then(setPreviewAsset).catch(() => {});
      return;
    }
    const targetName = initialTarget.path?.split(/[\\/]/).pop()?.toLowerCase();
    if (!targetName) return;
    const found = assets.find((a) => a.filename.toLowerCase() === targetName);
    if (found) setPreviewAsset(found);
  }, [initialTarget, assets]);

  const duplicateIds = useMemo(() => {
    const sorted = [...assets].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.createdAt.localeCompare(b.createdAt));
    const seen = new Set<string>();
    const dups = new Set<string>();
    for (const a of sorted) {
      const key = `${a.filename.trim().toLowerCase()}|${a.sizeBytes}`;
      if (seen.has(key)) {
        if (!a.pinned) dups.add(a.id);
      } else {
        seen.add(key);
      }
    }
    return dups;
  }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    const todayMs = startOfDayMs(0);
    const weekMs = startOfDayMs(-6);
    return assets.filter((a) => {
      const ext = a.filename.split('.').pop()?.toLowerCase() ?? '';
      if (filter === 'video' && a.kind !== 'video' && ext !== 'mp4' && ext !== 'webm' && ext !== 'mov') return false;
      if (filter === 'pdf' && ext !== 'pdf') return false;
      if (filter === 'docx' && ext !== 'docx' && ext !== 'doc') return false;
      if (filter === 'xlsx' && ext !== 'xlsx' && ext !== 'xls' && ext !== 'csv') return false;
      if (filter === 'pptx' && ext !== 'pptx' && ext !== 'ppt') return false;
      if (filter === 'html' && ext !== 'html' && ext !== 'htm' && !a.mimeType.toLowerCase().startsWith('text/html')) return false;
      if (filter === 'pinned' && !a.pinned) return false;
      if (filter === 'today' && new Date(a.createdAt).getTime() < todayMs) return false;
      if (filter === 'week' && new Date(a.createdAt).getTime() < weekMs) return false;
      if (q && !a.filename.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assets, filter, query]);

  const grouped = useMemo(() => {
    const groups: Record<'Dzisiaj' | 'Wczoraj' | 'Starsze', MediaAsset[]> = { Dzisiaj: [], Wczoraj: [], Starsze: [] };
    for (const a of filteredAssets) groups[groupLabel(a.createdAt)].push(a);
    return (['Dzisiaj', 'Wczoraj', 'Starsze'] as const).map((label) => ({ label, items: groups[label] })).filter((g) => g.items.length > 0);
  }, [filteredAssets]);

  const selectedBytes = useMemo(
    () => assets.filter((a) => selectedIds.has(a.id)).reduce((sum, a) => sum + a.sizeBytes, 0),
    [assets, selectedIds],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4000);
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0 || busy) return;
    setBusy(true);
    try {
      const res = await deleteMediaBatch([...selectedIds]);
      if (res.skippedPinnedIds?.length) {
        const count = res.skippedPinnedIds.length;
        showToast(`Nie usunięto ${count} przypiętych plików — najpierw je odepnij.`);
      }
      setSelectedIds(new Set());
      await refresh();
    } finally { setBusy(false); }
  };

  const handleCleanDuplicates = async () => {
    if (duplicateIds.size === 0 || busy) return;
    setBusy(true);
    try { await deleteMediaBatch([...duplicateIds]); await refresh(); } finally { setBusy(false); }
  };

  const handlePin = async (asset: MediaAsset) => {
    await setMediaPinned(asset.id, !asset.pinned);
    await refresh();
  };

  return (
    <div className="flex h-full w-full flex-col gap-3 bg-[#0A0A0C] p-3 text-zinc-100 sm:gap-3.5 sm:p-5">
      {quota && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-3.5">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-100">Media Vault ({quota.assetCount} plików)</span>
            <span className="text-zinc-400">{formatBytes(quota.usedBytes)} / {formatBytes(quota.quotaBytes)} ({quota.usedPercent}%)</span>
          </div>
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#1B1B20]">
            {BAR_SEGMENTS.map((seg) => {
              const pct = (quota.byKind[seg.key] / Math.max(1, quota.quotaBytes)) * 100;
              return pct > 0 ? <div key={seg.key} className={seg.color} style={{ width: `${pct}%` }} title={`${seg.label}: ${formatBytes(quota.byKind[seg.key])}`} /> : null;
            })}
          </div>
          {(quota.threshold === 'warn_75' || quota.threshold === 'critical_90' || quota.threshold === 'blocked_98') && (
            <div className={`mt-2 flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs ${quota.threshold === 'warn_75' ? 'bg-amber-500/15 text-amber-300' : 'bg-rose-500/15 text-rose-300'}`}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {quota.threshold === 'blocked_98' ? 'Limit 98% przekroczony — usuń nieużywane pliki.' : quota.threshold === 'critical_90' ? 'Zajętość przekroczyła 90%.' : 'Zajętość przekroczyła 75%.'}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative min-w-0 w-full sm:min-w-[200px] sm:flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Szukaj po nazwie pliku..."
            className="h-10 sm:h-8.5 w-full rounded-xl border border-white/[0.08] bg-[#141417] pl-8.5 pr-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-[#3B82F6]/60"
          />
        </div>
        <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 sm:py-1 text-[11px] font-medium transition cursor-pointer ${filter === f.id ? 'bg-[#3B82F6] text-white' : 'border border-white/[0.08] bg-[#141417] text-zinc-300 hover:bg-[#1B1B20]'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <select value={sort} onChange={(e) => setSort(e.target.value as MediaSortMode)} aria-label="Sortuj" className="h-8.5 rounded-xl border border-white/[0.08] bg-[#141417] px-2.5 text-xs text-zinc-200 outline-none focus:border-[#3B82F6]/60">
          <option value="newest">Najnowsze</option>
          <option value="largest">Największe</option>
          <option value="oldest">Najstarsze</option>
          <option value="unused">Nieużywane</option>
        </select>
        <button type="button" onClick={() => setMotionOpen(true)} className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/15 px-3 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer">
          <Clapperboard className="h-3.5 w-3.5" /> Motion Studio
        </button>
        {duplicateIds.size > 0 && (
          <button type="button" disabled={busy} onClick={() => void handleCleanDuplicates()} className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer">
            <Sparkles className="h-3.5 w-3.5" /> Wyczyść duplikaty ({duplicateIds.size})
          </button>
        )}
        </div>
      </div>

      {motion.job && <MotionStudioProgressBar job={motion.job} onCancel={motion.cancelJob} onDismiss={motion.dismissJob} />}
      {motionOpen && <MotionStudioModal onClose={() => setMotionOpen(false)} onSubmit={motion.startJob} />}

      <div className="nx-scroll flex-1 space-y-4 overflow-auto pr-1">
        {grouped.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/[0.1] bg-[#141417]/60 p-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 text-[#3B82F6]"><FolderOpen className="h-5 w-5" /></span>
            <p className="text-sm font-semibold text-zinc-200">{assets.length === 0 ? 'Twoje Media Vault jest puste' : 'Brak plików pasujących do filtra'}</p>
          </div>
        ) : (
          grouped.map(({ label, items }) => (
            <section key={label} className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {label} <span className="text-zinc-600">({items.length})</span>
              </h3>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((asset) => (
                  <MediaVaultCard
                    key={asset.id} asset={asset} selected={selectedIds.has(asset.id)}
                    isDuplicate={duplicateIds.has(asset.id)} onToggleSelect={toggleSelect}
                    onPreview={setPreviewAsset} onTogglePin={(a) => void handlePin(a)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      {toast && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2 text-xs font-medium text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-[#3B82F6]/35 bg-[#141417] px-4 py-2 text-xs">
          <span>Zaznaczono {selectedIds.size} · Zwolnisz {formatBytes(selectedBytes)}</span>
          <button type="button" disabled={busy} onClick={() => void handleDeleteSelected()} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer">
            <Trash2 className="h-3.5 w-3.5" /> Usuń zaznaczone
          </button>
        </div>
      )}

      <MediaPreviewModal asset={previewAsset} onClose={() => setPreviewAsset(null)} onUpdated={(updated) => { setPreviewAsset(updated); refresh().catch(() => {}); }} />
    </div>
  );
};
