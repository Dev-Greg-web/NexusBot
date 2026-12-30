import React, { useMemo, useState } from 'react';
import {
  AlertTriangle, BookOpen, Brain, Code2, Cpu, FileText, Globe,
  Play, Plug, Plus, Power, Presentation, Sparkles, Terminal, Trash2, Wrench,
} from 'lucide-react';
import type { ConnectorView } from '../../utils/connectorsApi.ts';
import { BUILTIN_TOOLS, type AttachedToolRef, type CanvasNode, type WorkflowModelOption } from './workflowTypes.ts';
import { humanizeToolTitle } from './humanizeNodeLabels.ts';

interface AgentSubNodesLayerProps {
  node: CanvasNode;
  zoom?: number;
  models: WorkflowModelOption[];
  connectors: ConnectorView[];
  onChange: (patch: Partial<CanvasNode>) => void;
  onTestTool?: (ref: AttachedToolRef) => void;
}

const MEMORY_OPTIONS: Array<{ id: NonNullable<CanvasNode['memoryMode']>; label: string; sub: string }> = [
  { id: 'shared_memory', label: 'Wspólna pamięć', sub: 'globalna baza' },
  { id: 'private_memory', label: 'Prywatna pamięć', sub: 'pamięć bota' },
  { id: 'workflow_buffer', label: 'Bufor przepływu', sub: 'poprzednie kroki' },
  { id: 'none', label: 'Brak', sub: 'bez pamięci' },
];

const BUILTIN_PL: Record<string, string> = {
  web_search: 'Szukaj w sieci',
  browser: 'Przeglądarka',
  files: 'Pliki',
  shell: 'Terminal',
  document: 'Dokumenty',
  presentation: 'Prezentacje',
  code_symbols: 'Analiza kodu',
};

const getIcon = (kind: string, id: string) => {
  if (kind === 'model') return Cpu;
  if (kind === 'memory') return Brain;
  if (id === 'web_search' || id === 'browser') return Globe;
  if (id === 'shell') return Terminal;
  if (id === 'files' || id === 'document') return FileText;
  if (id === 'presentation') return Presentation;
  if (id === 'code_symbols') return Code2;
  if (id.includes('notebook')) return BookOpen;
  return id.includes('flow') ? Sparkles : Plug;
};

interface SubItem {
  key: string;
  slot: 'model' | 'memory' | 'tool';
  title: string;
  subtitle: string;
  icon: typeof Plug;
  disabled?: boolean;
  warning?: string;
  toolRef?: AttachedToolRef;
}

const sameRef = (a: AttachedToolRef, b: AttachedToolRef) =>
  a.kind === b.kind && a.id === b.id && (a.toolNames?.[0] ?? '') === (b.toolNames?.[0] ?? '');

const CARD_W = 296;
const portX = (slot: 'model' | 'memory' | 'tool') =>
  slot === 'model' ? CARD_W * 0.2 : slot === 'memory' ? CARD_W * 0.5 : CARD_W * 0.8;

export const AgentSubNodesLayer: React.FC<AgentSubNodesLayerProps> = ({
  node, zoom = 1, models, connectors, onChange, onTestTool,
}) => {
  const [openPicker, setOpenPicker] = useState<'model' | 'memory' | 'tool' | null>(null);
  const [search, setSearch] = useState('');
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const attached = node.attachedTools ?? [];
  const offsets = node.subNodeOffsets ?? {};

  const items = useMemo<SubItem[]>(() => {
    const list: SubItem[] = [];
    if (node.model) {
      const m = models.find((x) => x.id === node.model);
      list.push({
        key: 'model', slot: 'model',
        title: m ? m.label : (node.model.split('/').pop() ?? 'Model AI'),
        subtitle: node.provider ?? m?.provider ?? 'model AI',
        icon: getIcon('model', node.model),
      });
    }
    if (node.memoryMode && node.memoryMode !== 'none') {
      const mem = MEMORY_OPTIONS.find((x) => x.id === node.memoryMode);
      list.push({ key: 'memory', slot: 'memory', title: mem?.label ?? 'Pamięć', subtitle: mem?.sub ?? 'pamięć', icon: Brain });
    }
    attached.forEach((ref, idx) => {
      if (ref.kind === 'builtin') {
        const bt = BUILTIN_TOOLS.find((b) => b.id === ref.id);
        list.push({
          key: `b-${ref.id}-${idx}`, slot: 'tool',
          title: BUILTIN_PL[ref.id] ?? bt?.label ?? ref.id,
          subtitle: ref.toolNames?.[0] ? humanizeToolTitle(ref.toolNames[0]).title : 'narzędzie',
          icon: getIcon('builtin', ref.id), disabled: ref.disabled, toolRef: ref,
        });
      } else {
        const conn = connectors.find((c) => c.id === ref.id);
        const warning = !conn ? 'Konektor nie istnieje' : !conn.enabled ? 'Konektor wyłączony' : conn.status === 'error' ? conn.lastError ?? 'Błąd konektora' : undefined;
        list.push({
          key: `c-${ref.id}-${ref.toolNames?.[0] ?? 'all'}-${idx}`, slot: 'tool',
          title: conn?.name ?? ref.id,
          subtitle: ref.toolNames?.[0] ? humanizeToolTitle(ref.toolNames[0]).title : `${conn?.tools.length ?? 0} akcji`,
          icon: getIcon('connector', ref.id), disabled: ref.disabled, warning, toolRef: ref,
        });
      }
    });
    return list;
  }, [node.model, node.provider, node.memoryMode, attached, models, connectors]);

  const startCircleDrag = (itemKey: string, e: React.PointerEvent) => {
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = offsets[itemKey] ?? { dx: 0, dy: 0 };

    const onMove = (ev: PointerEvent) => {
      const dx = Math.round(orig.dx + (ev.clientX - startX) / zoom);
      const dy = Math.round(orig.dy + (ev.clientY - startY) / zoom);
      onChange({ subNodeOffsets: { ...offsets, [itemKey]: { dx, dy } } });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetOffset = (itemKey: string) => {
    const next = { ...offsets };
    delete next[itemKey];
    onChange({ subNodeOffsets: next });
  };

  const addTool = (nextRef: AttachedToolRef) => {
    if (!attached.some((t) => sameRef(t, nextRef))) onChange({ attachedTools: [...attached, nextRef] });
    setOpenPicker(null); setSearch('');
  };
  const toggleDisabled = (target: AttachedToolRef) =>
    onChange({ attachedTools: attached.map((t) => (sameRef(t, target) ? { ...t, disabled: !t.disabled } : t)) });
  const removeItem = (item: SubItem) => {
    if (item.slot === 'model') onChange({ model: '', provider: undefined });
    else if (item.slot === 'memory') onChange({ memoryMode: 'none' });
    else if (item.toolRef) onChange({ attachedTools: attached.filter((t) => !sameRef(t, item.toolRef!)) });
  };

  const q = search.trim().toLowerCase();
  const filteredBuiltins = BUILTIN_TOOLS.filter((b) => !q || (BUILTIN_PL[b.id] ?? b.label).toLowerCase().includes(q) || b.id.toLowerCase().includes(q));
  const connectorActions = useMemo(() => {
    const out: Array<{ conn: ConnectorView; toolName?: string; label: string }> = [];
    for (const c of connectors) {
      if (c.tools.length > 0) c.tools.forEach((t) => out.push({ conn: c, toolName: t.name, label: `${c.name}: ${humanizeToolTitle(t.name).title}` }));
      else out.push({ conn: c, label: `${c.name} (${c.enabled ? 'aktywny' : 'wyłączony'})` });
    }
    return q ? out.filter((x) => x.label.toLowerCase().includes(q)) : out;
  }, [connectors, q]);

  const ports: Array<{ key: 'model' | 'memory' | 'tool'; label: string; active: boolean; xPct: string }> = [
    { key: 'model', label: 'Model*', active: Boolean(node.model), xPct: '20%' },
    { key: 'memory', label: 'Pamięć', active: Boolean(node.memoryMode && node.memoryMode !== 'none'), xPct: '50%' },
    { key: 'tool', label: 'Narzędzia', active: attached.length > 0, xPct: '80%' },
  ];

  const slotSpacing = Math.max(CARD_W, items.length * 108);
  const startLeft = (CARD_W - slotSpacing) / 2;

  return (
    <div className="relative select-none" data-no-drag="true" onPointerDown={stop} onClick={stop}>
      <div className="relative h-9 w-full">
        {ports.map((p) => (
          <div key={p.key} style={{ left: p.xPct }} className="absolute top-0 flex -translate-x-1/2 flex-col items-center">
            <div className={`-mt-1.5 h-2.5 w-2.5 rotate-45 border transition ${p.active ? 'border-indigo-400 bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)]' : 'border-zinc-500 bg-[#18181D]'}`} />
            <span className="mt-1 whitespace-nowrap text-[10px] font-medium text-zinc-400">{p.label}</span>
            <button type="button" onClick={() => setOpenPicker((cur) => (cur === p.key ? null : p.key))} title={`Podepnij: ${p.label}`} className="mt-0.5 flex h-4 w-4 items-center justify-center rounded border border-white/15 bg-[#1C1C22] text-zinc-300 hover:border-indigo-400 hover:text-white cursor-pointer">
              <Plus className="h-2.5 w-2.5" />
            </button>
          </div>
        ))}

        {openPicker === 'model' && (
          <div onWheel={stop} className="absolute left-0 top-9 z-50 max-h-56 w-64 overflow-auto rounded-xl border border-white/15 bg-[#14151B]/98 p-1.5 text-[11px] shadow-2xl backdrop-blur-xl">
            <p className="px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500">Wybierz model AI</p>
            <button type="button" onClick={() => { onChange({ model: '', provider: undefined }); setOpenPicker(null); }} className="flex w-full rounded-lg px-2 py-1.5 text-left text-zinc-400 hover:bg-white/5 cursor-pointer">Domyślny bota (auto)</button>
            {models.map((m) => (
              <button key={`${m.provider}:${m.id}`} type="button" onClick={() => { onChange({ model: m.id, provider: m.provider }); setOpenPicker(null); }} className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-white/10 cursor-pointer ${node.model === m.id ? 'bg-indigo-500/20 text-indigo-200' : 'text-zinc-200'}`}>
                <span className="truncate">{m.label}</span><span className="ml-1 shrink-0 text-[9.5px] text-zinc-500">{m.provider}</span>
              </button>
            ))}
          </div>
        )}
        {openPicker === 'memory' && (
          <div onWheel={stop} className="absolute left-1/2 top-9 z-50 w-52 -translate-x-1/2 rounded-xl border border-white/15 bg-[#14151B]/98 p-1.5 text-[11px] shadow-2xl backdrop-blur-xl">
            <p className="px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500">Tryb pamięci</p>
            {MEMORY_OPTIONS.map((m) => (
              <button key={m.id} type="button" onClick={() => { onChange({ memoryMode: m.id }); setOpenPicker(null); }} className={`flex w-full flex-col rounded-lg px-2 py-1.5 text-left hover:bg-white/10 cursor-pointer ${(node.memoryMode ?? 'none') === m.id ? 'bg-emerald-500/20 text-emerald-200' : 'text-zinc-200'}`}>
                <span className="font-medium">{m.label}</span><span className="text-[9.5px] text-zinc-500">{m.sub}</span>
              </button>
            ))}
          </div>
        )}
        {openPicker === 'tool' && (
          <div onWheel={stop} className="absolute right-0 top-9 z-50 flex max-h-64 w-64 flex-col rounded-xl border border-white/15 bg-[#14151B]/98 p-2 text-[11px] shadow-2xl backdrop-blur-xl">
            <input spellCheck={false} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Szukaj narzędzia..." className="mb-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-100 outline-none focus:ring-1 focus:ring-cyan-500/60" />
            <div className="overflow-auto">
              {filteredBuiltins.length > 0 && <p className="px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500">Wbudowane</p>}
              {filteredBuiltins.map((bt) => (
                <button key={bt.id} type="button" onClick={() => addTool({ kind: 'builtin', id: bt.id })} className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-zinc-200 hover:bg-white/10 cursor-pointer">
                  <Wrench className="h-3 w-3 shrink-0 text-cyan-400" /><span className="truncate">{BUILTIN_PL[bt.id] ?? bt.label}</span>
                </button>
              ))}
              {connectorActions.length > 0 && <p className="mt-1.5 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-cyan-400">Konektory MCP</p>}
              {connectorActions.map((ca, i) => (
                <button key={`${ca.conn.id}-${ca.toolName ?? 'all'}-${i}`} type="button" onClick={() => addTool({ kind: 'connector', id: ca.conn.id, toolNames: ca.toolName ? [ca.toolName] : undefined })} className="flex w-full items-center justify-between gap-1.5 rounded-lg px-1.5 py-1 text-left text-zinc-200 hover:bg-white/10 cursor-pointer">
                  <span className="truncate">{ca.label}</span><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${!ca.conn.enabled ? 'bg-zinc-500' : ca.conn.status === 'error' ? 'bg-rose-400' : 'bg-emerald-400'}`} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="relative h-32 w-full overflow-visible">
          <svg className="pointer-events-none absolute left-0 top-0 h-full w-full overflow-visible">
            {items.map((item, idx) => {
              const off = offsets[item.key] ?? { dx: 0, dy: 0 };
              const x1 = portX(item.slot);
              const x2 = startLeft + (idx + 0.5) * (slotSpacing / items.length) + off.dx;
              const y2 = 44 + off.dy;
              const midY = Math.max(18, y2 * 0.55);
              const stroke = item.warning ? 'rgba(245,158,11,0.6)' : item.disabled ? 'rgba(113,113,122,0.3)' : item.slot === 'model' ? 'rgba(167,139,250,0.55)' : item.slot === 'memory' ? 'rgba(52,211,153,0.55)' : 'rgba(34,211,238,0.55)';
              return <path key={item.key} d={`M ${x1} 0 C ${x1} ${midY}, ${x2} ${y2 - midY}, ${x2} ${y2}`} fill="none" stroke={stroke} strokeWidth={1.5} strokeDasharray="4 4" />;
            })}
          </svg>

          {items.map((item, idx) => {
            const SubIcon = item.icon;
            const off = offsets[item.key] ?? { dx: 0, dy: 0 };
            const cx = startLeft + (idx + 0.5) * (slotSpacing / items.length) + off.dx;
            const cy = 40 + off.dy;
            const ringCls = item.warning ? 'border-amber-500/70 shadow-[0_0_16px_rgba(245,158,11,0.2)]' : item.disabled ? 'border-zinc-700' : item.slot === 'model' ? 'border-violet-400/45 hover:border-violet-300/80 shadow-[0_0_18px_rgba(139,92,246,0.22)]' : item.slot === 'memory' ? 'border-emerald-400/45 hover:border-emerald-300/80 shadow-[0_0_18px_rgba(16,185,129,0.22)]' : 'border-cyan-400/45 hover:border-cyan-300/80 shadow-[0_0_18px_rgba(6,182,212,0.22)]';

            return (
              <div key={item.key} style={{ left: cx - 52, top: cy }} className={`group absolute flex w-[104px] flex-col items-center ${item.disabled ? 'opacity-45 grayscale' : ''}`}>
                <div className="pointer-events-none absolute -top-6 z-30 flex items-center gap-0.5 rounded-lg border border-white/15 bg-zinc-950/95 px-1 py-0.5 opacity-0 shadow-lg transition group-hover:pointer-events-auto group-hover:opacity-100">
                  {item.toolRef && onTestTool && <button type="button" title="Przetestuj" onClick={() => onTestTool(item.toolRef!)} className="rounded p-0.5 text-emerald-400 hover:bg-white/10 cursor-pointer"><Play className="h-2.5 w-2.5 fill-current" /></button>}
                  {item.toolRef && <button type="button" title={item.disabled ? 'Włącz' : 'Wyłącz'} onClick={() => toggleDisabled(item.toolRef!)} className={`rounded p-0.5 hover:bg-white/10 cursor-pointer ${item.disabled ? 'text-amber-400' : 'text-zinc-300'}`}><Power className="h-2.5 w-2.5" /></button>}
                  <button type="button" title="Odepnij" onClick={() => removeItem(item)} className="rounded p-0.5 text-rose-400 hover:bg-white/10 cursor-pointer"><Trash2 className="h-2.5 w-2.5" /></button>
                </div>
                <div className="-mb-1 z-10 h-2 w-2 rotate-45 border border-white/25 bg-[#1B1C23]" />
                <div
                  onPointerDown={(e) => startCircleDrag(item.key, e)}
                  onDoubleClick={() => resetOffset(item.key)}
                  title="Przeciągnij, aby przesunąć (dwuklik resetuje)"
                  className={`relative flex h-14 w-14 items-center justify-center rounded-full border-2 bg-gradient-to-b from-[#1E1F27] to-[#131419] shadow-[0_8px_24px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.1)] transition cursor-grab active:cursor-grabbing ${ringCls}`}
                >
                  <SubIcon className={`h-5 w-5 ${item.slot === 'model' ? 'text-violet-300' : item.slot === 'memory' ? 'text-emerald-300' : 'text-cyan-300'}`} />
                  {item.warning && <span title={item.warning} className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-zinc-950 shadow"><AlertTriangle className="h-2.5 w-2.5" /></span>}
                </div>
                <span className="mt-1.5 w-full truncate text-center text-[11px] font-medium leading-tight text-zinc-100">{item.title}</span>
                <span className="w-full truncate text-center text-[10px] leading-tight text-zinc-400">{item.subtitle}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
