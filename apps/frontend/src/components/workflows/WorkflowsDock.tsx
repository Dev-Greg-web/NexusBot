import React from 'react';
import {
  ChevronDown, ChevronUp, Hand, LayoutGrid, Maximize2, MousePointer2,
  Plus, Search, ZoomIn, ZoomOut,
} from 'lucide-react';
import { WorkflowNodePicker, type PickNodeItem } from './WorkflowNodePicker.tsx';
import { ScheduleManager } from './ScheduleManager.tsx';
import type { CanvasNode } from './workflowTypes.ts';

interface WorkflowsDockProps {
  zoom: number;
  tool: 'select' | 'pan';
  logsOpen: boolean;
  logs: string[];
  validation: { ok: true } | { ok: false; error: string };
  status: string | null;
  name: string;
  searchOpen: boolean;
  searchQuery: string;
  filteredNodes: CanvasNode[];
  pickerOpen: boolean;
  scheduleOpen: boolean;
  onZoomChange: (next: number) => void;
  onFitView: () => void;
  onAutoLayout: () => void;
  onToolChange: (t: 'select' | 'pan') => void;
  onToggleSearch: () => void;
  onTogglePicker: () => void;
  onToggleLogs: () => void;
  onSearchQueryChange: (q: string) => void;
  onJumpToNode: (n: CanvasNode) => void;
  onPickNode: (kind: string, label: string, extra?: { connectorId?: string; toolName?: string; inputSchema?: Record<string, unknown> }) => void;
  onPickMany?: (items: PickNodeItem[]) => void;
  onClosePicker: () => void;
}

export const WorkflowsDock: React.FC<WorkflowsDockProps> = ({
  zoom, tool, logsOpen, logs, validation, status, name,
  searchOpen, searchQuery, filteredNodes, pickerOpen, scheduleOpen,
  onZoomChange, onFitView, onAutoLayout, onToolChange,
  onToggleSearch, onTogglePicker, onToggleLogs, onSearchQueryChange,
  onJumpToNode, onPickNode, onPickMany, onClosePicker,
}) => (
  <>
    <div className="absolute bottom-4 left-4 z-20 hidden items-center gap-1 rounded-xl border border-white/15 bg-zinc-950/90 px-2 py-1 text-[11px] backdrop-blur md:flex">
      <button type="button" onClick={() => onZoomChange(Math.max(0.25, Number((zoom - 0.1).toFixed(2))))} className="rounded p-1 hover:bg-white/10 cursor-pointer"><ZoomOut className="h-3.5 w-3.5" /></button>
      <span className="w-10 text-center font-mono">{Math.round(zoom * 100)}%</span>
      <button type="button" onClick={() => onZoomChange(Math.min(2, Number((zoom + 0.1).toFixed(2))))} className="rounded p-1 hover:bg-white/10 cursor-pointer"><ZoomIn className="h-3.5 w-3.5" /></button>
      <button type="button" onClick={onFitView} title="Dopasuj" className="rounded p-1 hover:bg-white/10 cursor-pointer"><Maximize2 className="h-3.5 w-3.5" /></button>
      <button type="button" onClick={onAutoLayout} title="Auto-Layout" className="rounded p-1 hover:bg-white/10 cursor-pointer"><LayoutGrid className="h-3.5 w-3.5" /></button>
    </div>

    <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-2xl border border-white/15 bg-zinc-950/90 px-2 py-1.5 text-xs shadow-2xl backdrop-blur">
      <button type="button" onClick={() => onToolChange('select')} className={`rounded-lg p-1.5 cursor-pointer ${tool === 'select' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}><MousePointer2 className="h-4 w-4" /></button>
      <button type="button" onClick={() => onToolChange('pan')} className={`rounded-lg p-1.5 cursor-pointer ${tool === 'pan' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}><Hand className="h-4 w-4" /></button>
      <button type="button" onClick={(e) => { e.stopPropagation(); onToggleSearch(); }} className="rounded-lg p-1.5 text-zinc-400 hover:text-white cursor-pointer"><Search className="h-4 w-4" /></button>
      <button type="button" onClick={(e) => { e.stopPropagation(); onTogglePicker(); }} className="ml-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-white px-3 py-1.5 font-semibold text-zinc-950 hover:bg-zinc-200 cursor-pointer"><Plus className="h-3.5 w-3.5" /> Dodaj węzeł</button>
    </div>

    <div className="absolute bottom-4 right-4 z-20 hidden flex-col items-end gap-2 md:flex">
      {logsOpen && (
        <div className="w-80 rounded-xl border border-white/15 bg-zinc-950/95 p-3 text-[11px] shadow-2xl">
          <p className={`mb-1.5 font-semibold ${validation.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{validation.ok ? 'Graf poprawny (DAG)' : validation.error}</p>
          <div className="max-h-36 space-y-1 overflow-auto font-mono text-zinc-400">{logs.length ? logs.map((l, i) => <div key={i}>{l}</div>) : <div>Brak logów.</div>}</div>
        </div>
      )}
      <button type="button" onClick={(e) => { e.stopPropagation(); onToggleLogs(); }} className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-950/90 px-3 py-1.5 text-xs backdrop-blur cursor-pointer">
        {logsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />} {status ?? name}
      </button>
    </div>

    {searchOpen && (
      <div onClick={(e) => e.stopPropagation()} className="absolute bottom-16 left-1/2 z-30 w-64 -translate-x-1/2 rounded-xl border border-white/15 bg-zinc-950 p-2 text-xs shadow-2xl">
        <input autoFocus value={searchQuery} onChange={(e) => onSearchQueryChange(e.target.value)} placeholder="Szukaj węzła..." className="w-full rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 outline-none" />
        {filteredNodes.map((n) => (
          <button key={n.id} type="button" onClick={() => onJumpToNode(n)} className="mt-1 w-full rounded px-2 py-1 text-left hover:bg-white/10 cursor-pointer">
            {n.label}
          </button>
        ))}
      </div>
    )}
    {pickerOpen && (
      <div className="absolute bottom-16 left-1/2 z-30 -translate-x-1/2">
        <WorkflowNodePicker onPick={onPickNode} onPickMany={onPickMany} onClose={onClosePicker} />
      </div>
    )}
    {scheduleOpen && (
      <div onClick={(e) => e.stopPropagation()} className="absolute right-4 top-4 z-30 w-96 rounded-2xl border border-white/15 bg-zinc-950/95 p-4 shadow-2xl">
        <ScheduleManager />
      </div>
    )}
  </>
);
