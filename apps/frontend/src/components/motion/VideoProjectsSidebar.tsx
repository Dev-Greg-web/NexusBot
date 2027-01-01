import React, { useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import type { MotionProjectSummary } from '../../utils/motionStudioProjectsApi';

interface Props {
  projects: MotionProjectSummary[];
  selectedId: string | null;
  busy: boolean;
  isCloud: boolean;
  visible: boolean;
  onSelect: (projectId: string) => void;
  onDelete: (project: MotionProjectSummary) => void;
  onCleanupDuplicates: () => void;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' });
}

export const VideoProjectsSidebar: React.FC<Props> = ({
  projects, selectedId, busy, isCloud, visible, onSelect, onDelete, onCleanupDuplicates,
}) => {
  const [searchQ, setSearchQ] = useState('');

  const filteredProjects = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return q ? projects.filter((p) => p.title.toLowerCase().includes(q) || p.aspect.toLowerCase().includes(q)) : projects;
  }, [projects, searchQ]);

  return (
    <aside className={`${visible ? 'flex' : 'hidden'} min-h-0 flex-col gap-2.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0D1321] p-3 lg:flex`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Projekty ({projects.length})</span>
        <button
          type="button"
          onClick={onCleanupDuplicates}
          disabled={isCloud || busy}
          className="text-[10.5px] font-medium text-slate-400 transition hover:text-amber-300 disabled:opacity-40 cursor-pointer"
        >
          Wyczyść duplikaty
        </button>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          placeholder="Szukaj projektu…"
          className="w-full rounded-xl border border-white/[0.08] bg-[#070B14] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 outline-none focus:border-blue-500/60"
        />
      </div>
      <div className="nx-studio-scroll flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {filteredProjects.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-slate-500">Brak zapisanych projektów.</p>
        ) : (
          filteredProjects.map((p) => (
            <div
              key={p.projectId}
              className={`group flex items-start justify-between gap-1.5 rounded-xl border px-2.5 py-2 transition ${
                selectedId === p.projectId ? 'border-blue-500/50 bg-blue-500/15' : 'border-transparent hover:bg-[#111A2E]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(p.projectId)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="truncate text-[12.5px] font-semibold text-slate-100">{p.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-400">
                  <span className="rounded bg-[#070B14] px-1.5 py-0.5 font-mono text-[10px] text-blue-300">{p.aspect}</span>
                  <span>{p.sceneCount} scen · {p.durationSec}s · {formatShortDate(p.updatedAt)}</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onDelete(p)}
                disabled={isCloud || busy}
                aria-label={`Usuń ${p.title}`}
                className="rounded-lg p-1 text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-300 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
