import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Code2, Compass, Film, Folder, Plus, SlidersHorizontal, Star } from 'lucide-react';
import { pickWindowsFolderApi } from '../utils/systemDialogApi.ts';
import { createWorkspaceApi, updateWorkspaceApi, type WorkspaceItem } from '../utils/workspacesApi.ts';

interface WorkspaceSwitcherProps {
  workspaces: WorkspaceItem[];
  activeWorkspace: WorkspaceItem | null;
  onSelect: (id: string) => void;
  onWorkspacesChange: (next: WorkspaceItem[]) => void;
}

function WsIcon({ icon, className }: { icon: string; className?: string }) {
  if (icon === 'code') return <Code2 className={className} />;
  if (icon === 'film') return <Film className={className} />;
  if (icon === 'book') return <BookOpen className={className} />;
  if (icon === 'compass') return <Compass className={className} />;
  return <Folder className={className} />;
}

function shortenPath(raw?: string | null): string | null {
  const s = raw?.trim();
  if (!s) return null;
  if (s.length <= 26) return s;
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts.length >= 2 ? `…/${parts.slice(-2).join('/')}` : `…${s.slice(-22)}`;
}

export const WorkspaceSwitcher: React.FC<WorkspaceSwitcherProps> = ({
  workspaces, activeWorkspace, onSelect, onWorkspacesChange,
}) => {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [dirVal, setDirVal] = useState('');
  const [nbVal, setNbVal] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeAll = () => { setOpen(false); setEditing(false); setCreating(false); };
    const onDown = (e: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) closeAll(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeAll(); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const startEdit = () => {
    if (!activeWorkspace) return;
    setDirVal(activeWorkspace.defaultDir ?? '');
    setNbVal(activeWorkspace.defaultNotebookId ?? '');
    setEditing(true); setCreating(false);
  };

  const saveEdit = async () => {
    if (!activeWorkspace) return;
    try {
      const updated = await updateWorkspaceApi(activeWorkspace.id, {
        defaultDir: dirVal.trim() || null,
        defaultNotebookId: nbVal.trim() || null,
      });
      onWorkspacesChange(workspaces.map((w) => (w.id === updated.id ? updated : w)));
      setEditing(false);
    } catch { /* keep open */ }
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    try {
      const created = await createWorkspaceApi({ name: trimmed, icon: 'folder', color: '#3B82F6' });
      onWorkspacesChange([...workspaces, created]);
      onSelect(created.id);
      setNewName(''); setCreating(false); setOpen(false);
    } catch { /* keep open */ }
  };

  const shortDir = shortenPath(activeWorkspace?.defaultDir);
  const favCount = activeWorkspace?.favoriteBotIds?.length ?? 0;

  return (
    <div ref={wrapRef} className="relative px-3 pt-2.5">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setEditing(false); setCreating(false); }}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141417] px-2.5 py-2 text-left transition hover:border-[#3B82F6]/45 hover:bg-[#1B1B20] cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white shadow-sm"
            style={{ backgroundColor: activeWorkspace?.color ?? '#3B82F6' }}
          >
            <WsIcon icon={activeWorkspace?.icon ?? 'folder'} className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-semibold text-zinc-100">
              {activeWorkspace?.name ?? 'Ogólny'}
            </span>
            <span className="block truncate text-[10px] text-zinc-400">
              {shortDir || (activeWorkspace?.defaultNotebookId ? `NB: ${activeWorkspace.defaultNotebookId.slice(0, 12)}` : `${favCount} ulubionych`)}
            </span>
          </span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-3 right-3 top-[58px] z-40 rounded-2xl border border-white/[0.08] bg-[#141417] p-2 text-xs shadow-2xl shadow-black/70">
          <div className="space-y-0.5">
            {workspaces.map((ws) => {
              const selected = ws.id === activeWorkspace?.id;
              const wsDir = shortenPath(ws.defaultDir);
              const wsFavs = ws.favoriteBotIds?.length ?? 0;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => { onSelect(ws.id); setOpen(false); }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left transition cursor-pointer ${
                    selected ? 'bg-[#3B82F6]/15 text-zinc-100' : 'text-zinc-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white" style={{ backgroundColor: ws.color }}>
                      <WsIcon icon={ws.icon} className="h-3 w-3" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-medium">{ws.name}</span>
                      {(wsDir || ws.defaultNotebookId) && (
                        <span className="block truncate text-[10px] text-zinc-500">{wsDir || `NB: ${ws.defaultNotebookId?.slice(0, 12)}`}</span>
                      )}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {wsFavs > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[#1B1B20] px-1.5 py-0.5 text-[9.5px] text-zinc-400">
                        <Star className="h-2.5 w-2.5 text-amber-400" />{wsFavs}
                      </span>
                    )}
                    {selected && <Check className="h-3.5 w-3.5 text-[#3B82F6]" />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center gap-1.5 border-t border-white/[0.08] pt-2">
            <button type="button" onClick={startEdit} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.08] cursor-pointer">
              <SlidersHorizontal className="h-3 w-3" /> Edytuj
            </button>
            <button type="button" onClick={() => { setCreating(true); setEditing(false); }} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#3B82F6] px-2 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500 cursor-pointer">
              <Plus className="h-3 w-3" /> Nowa
            </button>
          </div>

          {editing && activeWorkspace && (
            <div className="mt-2 space-y-1.5 border-t border-white/[0.08] pt-2">
              <div className="flex items-center gap-1">
                <input value={dirVal} onChange={(e) => setDirVal(e.target.value)} placeholder="Domyślny katalog (defaultDir)" className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60" />
                <button
                  type="button"
                  title="Wybierz w Eksploratorze Windows"
                  onClick={() => {
                    void pickWindowsFolderApi(dirVal || undefined).then((res) => {
                      if (res.ok && res.path) setDirVal(res.path);
                    });
                  }}
                  className="shrink-0 rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                >
                  Przeglądaj…
                </button>
              </div>
              <input value={nbVal} onChange={(e) => setNbVal(e.target.value)} placeholder="Domyślny Notebook ID" className="w-full rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60" />
              <button type="button" onClick={() => void saveEdit()} className="w-full rounded-lg bg-[#3B82F6] py-1.5 text-[11px] font-semibold text-white hover:bg-blue-500 cursor-pointer">
                Zapisz kontekst
              </button>
            </div>
          )}

          {creating && (
            <div className="mt-2 space-y-1.5 border-t border-white/[0.08] pt-2">
              <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleCreate(); }} placeholder="Nazwa przestrzeni..." className="w-full rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60" />
              <button type="button" onClick={() => void handleCreate()} className="w-full rounded-lg bg-emerald-600 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 cursor-pointer">
                Utwórz przestrzeń
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
