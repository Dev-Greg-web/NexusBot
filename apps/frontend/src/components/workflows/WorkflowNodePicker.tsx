import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Bot, Check, FileText, Film, Plug, Plus, Search, Workflow, X, Zap } from 'lucide-react';
import { fetchWorkflowNodeCatalog, type WorkflowNodeCatalogEntry } from '../../utils/workflowsApi.ts';
import { humanizeToolTitle } from './humanizeNodeLabels.ts';

export interface PickNodeItem {
  kind: string;
  label: string;
  extra?: { connectorId?: string; toolName?: string; inputSchema?: Record<string, unknown> };
}

type PaletteTab = 'all' | 'inputs' | 'ai' | 'docs_media' | 'automation' | 'google_flow' | 'notebooklm' | 'other_mcp';

const TABS: Array<{ id: PaletteTab; label: string; Icon: typeof Zap; color: string }> = [
  { id: 'all', label: 'Wszystkie', Icon: Zap, color: 'text-zinc-300' },
  { id: 'inputs', label: 'Wejścia', Icon: Zap, color: 'text-amber-300' },
  { id: 'ai', label: 'AI & Agenci', Icon: Bot, color: 'text-violet-300' },
  { id: 'docs_media', label: 'Dokumenty & Media', Icon: FileText, color: 'text-blue-300' },
  { id: 'automation', label: 'Automatyzacja', Icon: Workflow, color: 'text-teal-300' },
  { id: 'google_flow', label: 'Google Flow', Icon: Film, color: 'text-emerald-300' },
  { id: 'notebooklm', label: 'NotebookLM', Icon: BookOpen, color: 'text-cyan-300' },
  { id: 'other_mcp', label: 'Inne MCP', Icon: Plug, color: 'text-sky-300' },
];

const DOC_KINDS = new Set(['document', 'presentation', 'quiz', 'output', 'image', 'video']);
const INPUT_KINDS = new Set(['trigger', 'prompt', 'resource', 'asset']);

function bucketEntry(cat: string, it: WorkflowNodeCatalogEntry): PaletteTab {
  if (cat === 'google_flow') return 'google_flow';
  if (cat === 'notebooklm_official' || cat === 'notebooklm_cli') return 'notebooklm';
  if (cat === 'connectors_other') return 'other_mcp';
  if (INPUT_KINDS.has(it.kind)) return 'inputs';
  if (DOC_KINDS.has(it.kind)) return 'docs_media';
  if (cat === 'ai' || it.kind === 'agent' || it.kind === 'llm') return 'ai';
  return 'automation';
}

function sourceBadge(it: WorkflowNodeCatalogEntry): string | null {
  if (it.costBadge) return it.costBadge;
  if (it.category === 'notebooklm_official') return 'Official';
  if (it.category === 'notebooklm_cli') return 'Isolated';
  if (it.kind === 'flow_image' || it.kind === 'image') return '0 zł';
  if (it.kind === 'flow_video' || it.kind === 'video') return 'Płatne kr.';
  return null;
}

export const WorkflowNodePicker: React.FC<{
  onPick: (kind: string, label: string, extra?: PickNodeItem['extra']) => void;
  onPickMany?: (items: PickNodeItem[]) => void;
  onClose: () => void;
  title?: string;
}> = ({ onPick, onPickMany, onClose, title }) => {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<PaletteTab>('all');
  const [entries, setEntries] = useState<Array<WorkflowNodeCatalogEntry & { tab: PaletteTab }>>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetchWorkflowNodeCatalog()
      .then((res) => {
        if (!alive) return;
        const flat: Array<WorkflowNodeCatalogEntry & { tab: PaletteTab }> = [];
        for (const [cat, list] of Object.entries(res.categories ?? {})) {
          for (const it of list) {
            if (it.label === 'NotebookLM' || it.label === 'Connector (MCP / API)') continue;
            flat.push({ ...it, tab: bucketEntry(cat, it) });
          }
        }
        setEntries(flat);
      })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const counts = useMemo(() => {
    const map: Record<PaletteTab, number> = { all: entries.length, inputs: 0, ai: 0, docs_media: 0, automation: 0, google_flow: 0, notebooklm: 0, other_mcp: 0 };
    for (const it of entries) map[it.tab] += 1;
    return map;
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((it) => {
      if (activeTab !== 'all' && it.tab !== activeTab) return false;
      if (!q) return true;
      const hum = it.toolName ? humanizeToolTitle(it.toolName) : null;
      return (
        it.label.toLowerCase().includes(q) ||
        (hum?.title ?? '').toLowerCase().includes(q) ||
        it.kind.toLowerCase().includes(q) ||
        (it.toolName ?? '').toLowerCase().includes(q) ||
        (it.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [entries, activeTab, query]);

  const toggleMulti = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const commitMany = () => {
    const chosen: PickNodeItem[] = entries
      .filter((it) => selectedIds.has(it.id))
      .map((it) => ({
        kind: it.kind,
        label: it.toolName ? humanizeToolTitle(it.toolName).title : it.label,
        extra: { connectorId: it.connectorId, toolName: it.toolName, inputSchema: it.inputSchema },
      }));
    if (chosen.length === 0) return;
    if (onPickMany) onPickMany(chosen);
    else chosen.forEach((c) => onPick(c.kind, c.label, c.extra));
    onClose();
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      data-no-drag="true"
      onWheel={stop}
      onClick={stop}
      onPointerDown={stop}
      className="w-[580px] max-w-[92vw] rounded-2xl border border-white/[0.12] bg-[#101014]/98 p-3 text-xs text-zinc-100 shadow-2xl backdrop-blur-xl"
    >
      <div className="mb-2.5 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={title ? `${title} — szukaj...` : 'Szukaj węzłów (np. flow, pdf, notatnik)...'}
            className="w-full rounded-xl border border-white/[0.08] bg-[#1A1A20] py-1.5 pl-8 pr-7 text-xs outline-none focus:border-[#3B82F6]/60"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Wyczyść" className="absolute right-2 top-2 text-zinc-400 hover:text-white cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Zamknij" className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex gap-3">
        <aside className="flex w-44 shrink-0 flex-col gap-0.5 border-r border-white/[0.07] pr-2">
          {TABS.map(({ id, label, Icon, color }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] font-medium transition cursor-pointer ${
                  active ? 'bg-[#3B82F6]/15 text-blue-200' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#3B82F6]' : color}`} />
                  <span className="truncate">{label}</span>
                </span>
                <span className="rounded bg-white/[0.06] px-1 text-[9.5px] text-zinc-400">{counts[id]}</span>
              </button>
            );
          })}
        </aside>

        <div className="nx-scroll grid max-h-[360px] flex-1 grid-cols-2 content-start gap-2 overflow-y-auto pr-1">
          {loading ? (
            <p className="col-span-2 py-8 text-center text-zinc-500">Ładowanie katalogu…</p>
          ) : filtered.length === 0 ? (
            <p className="col-span-2 py-8 text-center text-zinc-500">Brak pasujących węzłów.</p>
          ) : (
            filtered.map((it) => {
              const tabMeta = TABS.find((t) => t.id === it.tab) ?? TABS[0];
              const Icon = tabMeta.Icon;
              const badge = sourceBadge(it);
              const humanized = it.toolName ? humanizeToolTitle(it.toolName) : null;
              const displayLabel = humanized ? humanized.title : it.label;
              const displayDesc = humanized ? humanized.subtitle : (it.description || it.kind);
              const isChecked = selectedIds.has(it.id);

              return (
                <div
                  key={it.id}
                  onClick={(e) => {
                    if (e.shiftKey || selectedIds.size > 0) {
                      toggleMulti(it.id);
                    } else {
                      onPick(it.kind, displayLabel, { connectorId: it.connectorId, toolName: it.toolName, inputSchema: it.inputSchema });
                      onClose();
                    }
                  }}
                  className={`group flex flex-col gap-1 rounded-xl border p-2.5 text-left transition cursor-pointer ${
                    isChecked ? 'border-blue-500/70 bg-blue-500/15' : 'border-white/[0.06] bg-[#16161B] hover:border-[#3B82F6]/45 hover:bg-[#1D1D25]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#212129]">
                        <Icon className={`h-3 w-3 ${tabMeta.color}`} />
                      </span>
                      <span className="truncate text-[11.5px] font-semibold text-zinc-100">{displayLabel}</span>
                    </span>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      title={isChecked ? 'Usuń z zaznaczenia' : 'Zaznacz do dodania grupowego'}
                      onClick={(e) => { e.stopPropagation(); toggleMulti(it.id); }}
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition cursor-pointer ${
                        isChecked ? 'border-blue-400 bg-blue-500 text-white' : 'border-white/20 bg-white/5 text-zinc-400 hover:border-blue-400 hover:text-white'
                      }`}
                    >
                      {isChecked ? <Check className="h-2.5 w-2.5" /> : <Plus className="h-2.5 w-2.5" />}
                    </button>
                  </div>
                  <p className="line-clamp-2 text-[10.5px] leading-snug text-zinc-400">{displayDesc}</p>
                  {badge && <span className="mt-auto self-start rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-medium text-zinc-300">{badge}</span>}
                </div>
              );
            })
          )}
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.08] pt-2.5">
          <button type="button" onClick={() => setSelectedIds(new Set())} className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer">
            Wyczyść zaznaczenie
          </button>
          <button
            type="button"
            onClick={commitMany}
            className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-blue-500 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Dodaj zaznaczone ({selectedIds.size})
          </button>
        </div>
      )}
    </div>
  );
};
