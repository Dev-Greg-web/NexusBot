import { useEffect, useRef, useState } from 'react';
import {
  Activity, Clock, EyeOff, History, MessageSquarePlus, MoreHorizontal,
  Network, PanelRight, Pencil, Sparkles, Trash2,
} from 'lucide-react';
import { PersistentMissionModal } from './missions/PersistentMissionModal';

interface WorkspaceHeaderMenuProps {
  botId: string;
  temporaryChat: boolean;
  isProactive: boolean;
  hasMessages: boolean;
  isStreaming: boolean;
  canNewChat: boolean;
  canHistory: boolean;
  onNewChat?: () => void;
  onToggleTemporary: () => void;
  onToggleProactive?: () => void;
  onToggleHistory: () => void;
  onOpenTasks: () => void;
  onToggleNetwork: () => void;
  onEditBot: () => void;
  onClearChat?: () => void;
  onToggleDetails: () => void;
}

export function WorkspaceHeaderMenu({
  botId, temporaryChat, isProactive, hasMessages, isStreaming,
  canNewChat, canHistory, onNewChat, onToggleTemporary, onToggleProactive,
  onToggleHistory, onOpenTasks, onToggleNetwork, onEditBot, onClearChat, onToggleDetails,
}: WorkspaceHeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const [missionOpen, setMissionOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  const itemCls = 'flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13px] font-medium text-zinc-200 hover:bg-white/[0.08] cursor-pointer';

  return (
    <div ref={wrapRef} className="relative md:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Więcej akcji czatu"
        aria-expanded={open}
        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#141417] text-zinc-200 hover:bg-[#1B1B20] cursor-pointer"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-12 z-50 w-60 rounded-2xl border border-white/[0.12] bg-[#141417] p-1.5 shadow-2xl shadow-black/70"
        >
          {canNewChat && onNewChat && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onNewChat(); }} className={itemCls}>
              <MessageSquarePlus className="h-4 w-4 text-blue-400" /> Nowy czat
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleTemporary(); }} className={itemCls}>
            <EyeOff className={`h-4 w-4 ${temporaryChat ? 'text-amber-300' : 'text-zinc-400'}`} />
            {temporaryChat ? 'Wyłącz Temporary' : 'Tryb Temporary'}
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); setMissionOpen(true); }} className={itemCls}>
            <Clock className="h-4 w-4 text-emerald-400" /> PERSISTENT (misja)
          </button>
          {onToggleProactive && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleProactive(); }} className={itemCls}>
              <Sparkles className={`h-4 w-4 ${isProactive ? 'text-emerald-400' : 'text-zinc-400'}`} />
              Proactive: {isProactive ? 'ON' : 'OFF'}
            </button>
          )}
          {canHistory && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleHistory(); }} className={itemCls}>
              <History className="h-4 w-4 text-zinc-400" /> Historia czatów
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onOpenTasks(); }} className={itemCls}>
            <Activity className="h-4 w-4 text-zinc-400" /> Zadania
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleNetwork(); }} className={itemCls}>
            <Network className="h-4 w-4 text-zinc-400" /> Sieć agentów
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onEditBot(); }} className={itemCls}>
            <Pencil className="h-4 w-4 text-zinc-400" /> Edytuj bota
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggleDetails(); }} className={itemCls}>
            <PanelRight className="h-4 w-4 text-zinc-400" /> Szczegóły bota
          </button>
          {hasMessages && !isStreaming && onClearChat && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onClearChat(); }}
              className="mt-1 flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border-t border-white/[0.08] px-3 text-left text-[13px] font-medium text-rose-300 hover:bg-rose-500/10 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" /> Wyczyść czat
            </button>
          )}
        </div>
      )}

      {missionOpen && (
        <PersistentMissionModal
          agentId={botId}
          onClose={() => setMissionOpen(false)}
          onCreated={() => setMissionOpen(false)}
        />
      )}
    </div>
  );
}
