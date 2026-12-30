import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Calendar, ChevronDown, Copy, History, LayoutTemplate,
  MoreHorizontal, Play, Redo2, RotateCcw, Save, Sparkles, Square, Trash2, Undo2,
} from 'lucide-react';
import type { WorkflowTemplate } from '../../utils/workflowsApi.ts';
import { WORKFLOW_STARTER_TEMPLATES, type WorkflowPresetTemplate } from './workflowPresets.ts';

interface WorkflowsTopBarProps {
  onClose?: () => void;
  workflows: WorkflowTemplate[];
  name: string;
  onNameChange: (name: string) => void;
  savedId?: string;
  isRunning?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dropdownOpen: boolean;
  templatesOpen: boolean;
  aiOpen: boolean;
  onToggleDropdown: () => void;
  onToggleTemplates: () => void;
  onToggleAi: () => void;
  onToggleSchedule: () => void;
  onToggleHistory?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onLoadWorkflow: (wf: WorkflowTemplate) => void;
  onOpenTemplate: (tpl: WorkflowPresetTemplate) => void;
  onDuplicate?: () => void;
  onDelete: () => void;
  onSave: () => void;
  onRun: () => void;
  onStop?: () => void;
  canResume?: boolean;
  onResume?: () => void;
  selectedCount?: number;
  onBulkDelete?: () => void;
}

export const WorkflowsTopBar: React.FC<WorkflowsTopBarProps> = ({
  onClose, workflows, name, onNameChange, savedId, isRunning = false, canUndo, canRedo,
  dropdownOpen, templatesOpen, aiOpen,
  onToggleDropdown, onToggleTemplates, onToggleAi, onToggleSchedule, onToggleHistory,
  onUndo, onRedo, onLoadWorkflow, onOpenTemplate, onDuplicate, onDelete, onSave, onRun, onStop, canResume = false, onResume,
  selectedCount = 0, onBulkDelete,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const tplRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen && !templatesOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreOpen && moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
      if (templatesOpen && tplRef.current && !tplRef.current.contains(target)) onToggleTemplates();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (moreOpen) setMoreOpen(false);
      if (templatesOpen) onToggleTemplates();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [moreOpen, templatesOpen, onToggleTemplates]);

  return (
    <div className="no-scrollbar z-30 flex items-center justify-start gap-2 overflow-x-auto border-b border-white/[0.07] bg-[#0D0D10]/95 px-2.5 py-2 text-xs backdrop-blur sm:gap-3 sm:px-3.5 md:justify-between md:overflow-visible">
      {/* Left island */}
      <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#131317] px-1.5 py-1 whitespace-nowrap">
        {onClose && (
          <button type="button" onClick={onClose} title="Wróć" className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 cursor-pointer">
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        )}
        <div className="relative">
          <button type="button" onClick={onToggleDropdown} className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#1A1A20] px-2.5 text-zinc-200 hover:bg-[#212129] cursor-pointer">
            Wszystkie ({workflows.length}) <ChevronDown className="h-3 w-3 text-zinc-400" />
          </button>
          {dropdownOpen && (
            <div className="absolute left-0 top-9 z-40 w-64 rounded-xl border border-white/[0.1] bg-[#131317] p-1.5 shadow-2xl">
              {workflows.length === 0 ? (
                <p className="px-2.5 py-2 text-zinc-500">Brak zapisanych przepływów.</p>
              ) : workflows.map((wf) => (
                <button key={wf.id} type="button" onClick={() => onLoadWorkflow(wf)} className="w-full truncate rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.07] cursor-pointer">
                  {wf.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div ref={tplRef} className="relative">
          <button
            type="button"
            onClick={onToggleTemplates}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 font-medium transition cursor-pointer ${
              templatesOpen ? 'bg-[#3B82F6]/20 text-blue-200' : 'bg-[#1A1A20] text-zinc-200 hover:bg-[#212129]'
            }`}
          >
            <LayoutTemplate className="h-3.5 w-3.5 text-blue-400" /> Szablony <ChevronDown className="h-3 w-3 text-zinc-400" />
          </button>
          {templatesOpen && (
            <div className="absolute left-0 top-9 z-40 w-80 rounded-xl border border-white/[0.12] bg-[#14151B]/98 p-1.5 shadow-2xl backdrop-blur-xl">
              <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Gotowe szablony startowe</p>
              {WORKFLOW_STARTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onOpenTemplate(tpl)}
                  className="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.07] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-100">{tpl.name}</span>
                    <span className="shrink-0 rounded bg-white/[0.07] px-1.5 py-0.5 text-[9.5px] text-zinc-400">{tpl.nodes.length} kroków</span>
                  </div>
                  <span className="text-[10.5px] text-zinc-400">{tpl.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          aria-label="Nazwa przepływu"
          className="h-7 w-44 rounded-lg border border-transparent bg-transparent px-2 text-[12.5px] font-semibold text-zinc-100 outline-none transition hover:border-white/[0.1] hover:bg-[#1A1A20] focus:border-[#3B82F6]/60 focus:bg-[#1A1A20]"
        />
        <span
          title={savedId ? 'Zapisany w bazie' : 'Niezapisany szkic'}
          className={`mr-1.5 h-2 w-2 shrink-0 rounded-full ${savedId ? 'bg-emerald-400' : 'bg-amber-400'}`}
        />
      </div>

      {/* Right island */}
      <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#131317] px-1.5 py-1 whitespace-nowrap">
        <button type="button" onClick={onUndo} disabled={!canUndo} title="Cofnij (Ctrl+Z)" className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100 disabled:opacity-30 cursor-pointer">
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} title="Ponów (Ctrl+Y)" className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100 disabled:opacity-30 cursor-pointer">
          <Redo2 className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-white/[0.08]" />
        <button
          type="button"
          onClick={onToggleAi}
          className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition cursor-pointer ${
            aiOpen ? 'border-[#3B82F6]/50 bg-[#3B82F6]/20 text-blue-200' : 'border-indigo-400/25 bg-gradient-to-r from-indigo-500/15 to-blue-500/15 text-indigo-200 hover:border-indigo-400/45'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" /> AI Builder
        </button>
        {onToggleHistory && (
          <button type="button" onClick={onToggleHistory} title="Historia wersji" className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-zinc-300 hover:bg-white/[0.07] cursor-pointer">
            <History className="h-3.5 w-3.5" /> <span className="hidden md:inline">Historia</span>
          </button>
        )}
        <div ref={moreRef} className="relative">
          <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-label="Więcej opcji" className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/[0.07] cursor-pointer">
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {moreOpen && (
            <div className="absolute right-0 top-9 z-40 w-52 rounded-xl border border-white/[0.1] bg-[#131317] p-1.5 shadow-2xl">
              <button type="button" onClick={() => { setMoreOpen(false); onSave(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.07] cursor-pointer">
                <Save className="h-3.5 w-3.5 text-zinc-400" /> Zapisz
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onToggleSchedule(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.07] cursor-pointer">
                <Calendar className="h-3.5 w-3.5 text-zinc-400" /> Harmonogram
              </button>
              {onDuplicate && (
                <button type="button" onClick={() => { setMoreOpen(false); onDuplicate(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.07] cursor-pointer">
                  <Copy className="h-3.5 w-3.5 text-zinc-400" /> Duplikuj przepływ
                </button>
              )}
              {savedId && (
                <button type="button" onClick={() => { setMoreOpen(false); onDelete(); }} className="mt-0.5 flex w-full items-center gap-2 rounded-lg border-t border-white/[0.06] px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15 cursor-pointer">
                  <Trash2 className="h-3.5 w-3.5" /> Usuń przepływ
                </button>
              )}
            </div>
          )}
        </div>
        {selectedCount > 1 && onBulkDelete && (
          <button
            type="button"
            onClick={onBulkDelete}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 font-medium text-rose-200 hover:bg-rose-500/25 cursor-pointer"
          >
            <Trash2 className="h-3 w-3" /> Usuń zaznaczone ({selectedCount})
          </button>
        )}
        {canResume && !isRunning && onResume && (
          <button
            type="button"
            onClick={onResume}
            title="Wznów od błędu (pomiń ukończone węzły)"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" /> Wznów od błędu
          </button>
        )}
        {isRunning && onStop ? (
          <button type="button" onClick={onStop} className="ml-0.5 inline-flex h-7 items-center gap-1.5 rounded-lg bg-rose-600 px-3 font-semibold text-white hover:bg-rose-500 cursor-pointer">
            <Square className="h-3 w-3 fill-current" /> Zatrzymaj
          </button>
        ) : (
          <button type="button" onClick={onRun} className="ml-0.5 inline-flex h-7 items-center gap-1.5 rounded-lg bg-zinc-100 px-3 font-semibold text-zinc-950 hover:bg-white cursor-pointer">
            <Play className="h-3 w-3 fill-current" /> Uruchom przepływ
          </button>
        )}
      </div>
    </div>
  );
};
