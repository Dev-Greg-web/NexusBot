import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, CalendarClock, Clapperboard, Folder, FolderOpen, GitBranch, GraduationCap, MessageSquare, Monitor,
  OctagonAlert, Plus, Radar, Search, Settings, ShieldAlert, SunMoon, Plug,
} from 'lucide-react';
import type { Bot } from '../types/bot';
import { listWorkflows, type WorkflowTemplate } from '../utils/workflowsApi';
import type { WorkspaceItem } from '../utils/workspacesApi';
import type { ActiveAppView } from './ActivityRail';

interface CommandPaletteProps {
  isOpen: boolean;
  bots: Bot[];
  workspaces?: WorkspaceItem[];
  onClose: () => void;
  onSelectView: (view: ActiveAppView) => void;
  onSelectBot: (botId: string) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onOpenSettings: () => void;
  onNewChat: () => void;
  onCreateBot: () => void;
  onToggleTheme: () => void;
  onReclaimDesktop: () => void;
  onEmergencyStop: () => void;
}

interface PaletteItem {
  id: string;
  group: 'Widoki' | 'Przestrzenie' | 'Boty' | 'Workflows' | 'Akcje błyskawiczne';
  label: string;
  hint?: string;
  Icon: typeof Search;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen, bots, workspaces = [], onClose, onSelectView, onSelectBot, onSelectWorkspace, onOpenSettings,
  onNewChat, onCreateBot, onToggleTheme, onReclaimDesktop, onEmergencyStop,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [workflows, setWorkflows] = useState<WorkflowTemplate[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIdx(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
    listWorkflows().then(setWorkflows).catch(() => setWorkflows([]));
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void) => () => { onClose(); fn(); };
    const list: PaletteItem[] = [
      { id: 'v-chat', group: 'Widoki', label: 'Czat i boty', Icon: MessageSquare, run: closeAnd(() => onSelectView('chat')) },
      { id: 'v-wf', group: 'Widoki', label: 'Workflows (Canvas)', Icon: GitBranch, run: closeAnd(() => onSelectView('workflows')) },
      { id: 'v-mission', group: 'Widoki', label: 'Mission Control', Icon: Radar, run: closeAnd(() => onSelectView('mission')) },
      { id: 'v-media', group: 'Widoki', label: 'Media Vault', Icon: FolderOpen, run: closeAnd(() => onSelectView('media')) },
      { id: 'v-studio', group: 'Widoki', label: 'Video Studio', Icon: Clapperboard, run: closeAnd(() => onSelectView('studio')) },
      { id: 'v-learn', group: 'Widoki', label: 'Learning Studio', Icon: GraduationCap, run: closeAnd(() => onSelectView('learning')) },
      { id: 'v-sched', group: 'Widoki', label: 'Zaplanowane zadania', Icon: CalendarClock, run: closeAnd(() => onSelectView('schedules')) },
      { id: 'v-pulse', group: 'Widoki', label: 'Proactive Pulse', Icon: Activity, run: closeAnd(() => onSelectView('pulse')) },
      { id: 'v-comp', group: 'Widoki', label: 'Desktop Control (Computer Use)', Icon: Monitor, run: closeAnd(() => onSelectView('computer')) },
      { id: 'v-settings', group: 'Widoki', label: 'Ustawienia', Icon: Settings, run: closeAnd(onOpenSettings) },
      { id: 'v-conn', group: 'Widoki', label: 'Konektory MCP / API', Icon: Plug, run: closeAnd(onOpenSettings) },

      { id: 'a-new-chat', group: 'Akcje błyskawiczne', label: 'Nowy czat', Icon: MessageSquare, run: closeAnd(onNewChat) },
      { id: 'a-new-bot', group: 'Akcje błyskawiczne', label: 'Nowy bot', Icon: Plus, run: closeAnd(onCreateBot) },
      { id: 'a-theme', group: 'Akcje błyskawiczne', label: 'Przełącz motyw (Dark / Light)', Icon: SunMoon, run: closeAnd(onToggleTheme) },
      { id: 'a-reclaim', group: 'Akcje błyskawiczne', label: 'Przejmij kontrolę pulpitu', hint: 'Ctrl+Shift+F11', Icon: ShieldAlert, run: closeAnd(onReclaimDesktop) },
      { id: 'a-estop', group: 'Akcje błyskawiczne', label: 'Emergency Stop', hint: 'Ctrl+Shift+F12', Icon: OctagonAlert, run: closeAnd(onEmergencyStop) },
    ];

    if (onSelectWorkspace) {
      for (const ws of workspaces) {
        list.push({
          id: `ws-${ws.id}`,
          group: 'Przestrzenie',
          label: `Przestrzeń: ${ws.name}`,
          hint: ws.memoryTag ?? undefined,
          Icon: Folder,
          run: closeAnd(() => { onSelectWorkspace(ws.id); onSelectView('chat'); }),
        });
      }
    }

    for (const b of bots) {
      if (b.role === 'system_hidden' || b.id === 'workflow-architect') continue;
      list.push({
        id: `bot-${b.id}`,
        group: 'Boty',
        label: b.name,
        hint: b.category,
        Icon: MessageSquare,
        run: closeAnd(() => { onSelectBot(b.id); onSelectView('chat'); }),
      });
    }

    for (const wf of workflows) {
      list.push({
        id: `wf-${wf.id}`,
        group: 'Workflows',
        label: wf.name,
        hint: `${wf.steps?.length ?? 0} kroków`,
        Icon: GitBranch,
        run: closeAnd(() => onSelectView('workflows')),
      });
    }

    const q = query.trim().toLowerCase();
    return q
      ? list.filter((it) => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q) || (it.hint?.toLowerCase().includes(q) ?? false))
      : list;
  }, [bots, workspaces, workflows, query, onClose, onSelectView, onSelectBot, onSelectWorkspace, onOpenSettings, onNewChat, onCreateBot, onToggleTheme, onReclaimDesktop, onEmergencyStop]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0)); }
    else if (e.key === 'Enter' && items[activeIdx]) { e.preventDefault(); items[activeIdx].run(); }
  };

  const groups: PaletteItem['group'][] = ['Widoki', 'Przestrzenie', 'Boty', 'Workflows', 'Akcje błyskawiczne'];
  let runningIdx = -1;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/65 px-4 pt-[12vh] backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Paleta poleceń"
    >
      <div
        className="flex max-h-[68vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-panel)] shadow-2xl shadow-black/50"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--nx-border)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--nx-text-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Szukaj widoków, botów, workflow lub akcji..."
            className="flex-1 bg-transparent text-[13.5px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none"
          />
          <kbd className="rounded border border-[var(--nx-border)] bg-[var(--nx-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--nx-text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="nx-scroll flex-1 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-[12.5px] text-[var(--nx-text-muted)]">Brak pasujących wyników.</p>
          ) : (
            groups.map((grp) => {
              const groupItems = items.filter((it) => it.group === grp);
              if (groupItems.length === 0) return null;
              return (
                <div key={grp} className="mb-2 last:mb-0">
                  <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--nx-text-muted)]">
                    {grp}
                  </p>
                  {groupItems.map((it) => {
                    runningIdx++;
                    const idx = runningIdx;
                    const active = idx === activeIdx;
                    const Icon = it.Icon;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={it.run}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition cursor-pointer ${
                          active
                            ? 'bg-[#3B82F6]/15 text-[var(--nx-text)]'
                            : 'text-[var(--nx-text-secondary)] hover:bg-[var(--nx-surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#3B82F6]' : 'text-[var(--nx-text-muted)]'}`} />
                          <span className="truncate font-medium">{it.label}</span>
                        </span>
                        {it.hint && (
                          <span className="shrink-0 rounded bg-[var(--nx-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--nx-text-muted)]">
                            {it.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
