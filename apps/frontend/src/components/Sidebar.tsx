import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Pin, Plus, Search, Sparkles, X } from 'lucide-react';
import type { Bot } from '../types/bot';
import type { WorkspaceItem } from '../utils/workspacesApi';
import { SidebarBotRow } from './SidebarBotRow';
import { AppStudioWorkspace } from './app-studio/AppStudioWorkspace';
import { useExperimentalFeatures } from '../hooks/useExperimentalFeatures';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

interface SidebarProps {
  bots: Bot[];
  selectedBotId: string | null;
  workingBotIds?: string[];
  searchQuery: string;
  isMobileOpen: boolean;
  workspaces?: WorkspaceItem[];
  activeWorkspace?: WorkspaceItem | null;
  onSelectWorkspace?: (id: string) => void;
  onWorkspacesChange?: (next: WorkspaceItem[]) => void;
  onSearchChange: (q: string) => void;
  onSelectBot: (id: string) => void;
  onCreateBot: () => void;
  onOpenContextMenu: (bot: Bot, x: number, y: number) => void;
  onCloseMobile: () => void;
  appVersion?: string | null;
  onOpenAbout?: () => void;
}

export function Sidebar({
  bots,
  selectedBotId,
  workingBotIds = [],
  searchQuery,
  isMobileOpen,
  workspaces = [],
  activeWorkspace = null,
  onSelectWorkspace,
  onWorkspacesChange,
  onSearchChange,
  onSelectBot,
  onCreateBot,
  onOpenContextMenu,
  onCloseMobile,
  appVersion,
  onOpenAbout,
}: SidebarProps) {
  const [showExperimental] = useExperimentalFeatures();
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [rosterOpen, setRosterOpen] = useState(true);
  const [appStudioOpen, setAppStudioOpen] = useState(false);

  useEffect(() => {
    if (!isMobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseMobile(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobileOpen, onCloseMobile]);

  const normalized = searchQuery.trim().toLowerCase();
  const filteredBots = normalized
    ? bots.filter(
        (b) =>
          b.name.toLowerCase().includes(normalized) ||
          b.category.toLowerCase().includes(normalized) ||
          b.description.toLowerCase().includes(normalized),
      )
    : bots;

  const visibleBots = filteredBots.filter(
    (b) => b.id !== 'workflow-architect' && b.role !== 'system_hidden',
  );
  const systemBots = visibleBots.filter(
    (b) => b.isSystem || b.role === 'system_orchestrator' || b.id === 'nexus-orchestrator',
  );
  const favSet = new Set(activeWorkspace?.favoriteBotIds ?? []);
  const wsFavoriteBots = visibleBots.filter((b) => favSet.has(b.id) && !systemBots.includes(b));
  const pinnedBots = visibleBots.filter((b) => b.pinned && !systemBots.includes(b) && !wsFavoriteBots.includes(b));
  const regularBots = visibleBots.filter((b) => !b.pinned && !systemBots.includes(b) && !wsFavoriteBots.includes(b));
  const workingSet = new Set(workingBotIds);

  const renderBotRow = (bot: Bot) => (
    <SidebarBotRow
      key={bot.id}
      bot={bot}
      isActive={bot.id === selectedBotId}
      isWorking={workingSet.has(bot.id)}
      onSelect={(b) => {
        onSelectBot(b.id);
        onCloseMobile();
      }}
      onOpenContextMenu={onOpenContextMenu}
    />
  );

  const sidebarContent = (
    <aside className="flex h-full w-[min(85vw,272px)] sm:w-[256px] shrink-0 flex-col border-r border-[var(--nx-border)] bg-[var(--nx-sidebar)] select-none">
      {/* Header */}
      <div className="flex h-12 items-center justify-between border-b border-[var(--nx-border)] px-3.5">
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-semibold tracking-tight text-[var(--nx-text)]">
            Agenci i boty
          </span>
          <span className="rounded-full border border-[var(--nx-border)] bg-[var(--nx-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nx-text-muted)]">
            {visibleBots.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Zamknij listę botów"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] lg:hidden cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Workspace Switcher */}
      {onSelectWorkspace && onWorkspacesChange && workspaces.length > 0 && (
        <WorkspaceSwitcher
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          onSelect={onSelectWorkspace}
          onWorkspacesChange={onWorkspacesChange}
        />
      )}

      {/* Create Bot CTA + Search */}
      <div className="space-y-2 px-3 pb-2.5 pt-3">
        <button
          type="button"
          onClick={() => {
            onCreateBot();
            onCloseMobile();
          }}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--nx-primary-bg)] px-3 text-[12.5px] font-semibold text-[var(--nx-primary-fg)] transition hover:bg-[var(--nx-primary-hover)] cursor-pointer"
        >
          <Plus className="h-4 w-4 stroke-[2.3]" />
          Nowy bot
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--nx-text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Szukaj botów..."
            aria-label="Search bots"
            className="h-10 sm:h-8 w-full rounded-xl border border-[var(--nx-border)] bg-[var(--nx-input)] pl-8 pr-7 text-base sm:text-[12.5px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none transition-colors focus:border-[#3B82F6]/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Wyczyść wyszukiwanie"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Bot Roster */}
      <nav className="nx-scroll flex-1 overflow-y-auto px-2 pb-4" aria-label="Bot Roster">
        {visibleBots.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-[12.5px] font-medium text-[var(--nx-text-secondary)]">
              {normalized ? 'Brak pasujących botów' : 'Brak botów'}
            </p>
            <p className="mt-1 text-[11.5px] text-[var(--nx-text-muted)]">
              {normalized ? 'Spróbuj innej frazy.' : 'Utwórz pierwszego bota powyżej.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {systemBots.length > 0 && (
              <div>
                <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#3B82F6]/90">
                  Orchestrator
                </p>
                <div className="space-y-0.5">{systemBots.map(renderBotRow)}</div>
              </div>
            )}

            {wsFavoriteBots.length > 0 && (
              <div>
                <p className="mb-1 flex items-center gap-1 px-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-amber-400/90">
                  <Sparkles className="h-3 w-3" />
                  <span>W tej przestrzeni</span>
                  <span className="ml-auto rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] leading-none text-amber-300">
                    {wsFavoriteBots.length}
                  </span>
                </p>
                <div className="space-y-0.5">{wsFavoriteBots.map(renderBotRow)}</div>
              </div>
            )}

            {pinnedBots.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setPinnedOpen((v) => !v)}
                  className="mb-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text-secondary)] cursor-pointer"
                >
                  {pinnedOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  <Pin className="h-3 w-3" />
                  <span>Przypięte</span>
                  <span className="ml-auto rounded-full bg-[var(--nx-surface)] px-1.5 py-0.5 text-[9.5px] leading-none">
                    {pinnedBots.length}
                  </span>
                </button>
                {pinnedOpen && <div className="space-y-0.5">{pinnedBots.map(renderBotRow)}</div>}
              </div>
            )}

            <div>
              <button
                type="button"
                onClick={() => setRosterOpen((v) => !v)}
                className="mb-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text-secondary)] cursor-pointer"
              >
                {rosterOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                <span>Specjaliści</span>
                <span className="ml-auto rounded-full bg-[var(--nx-surface)] px-1.5 py-0.5 text-[9.5px] leading-none">
                  {regularBots.length}
                </span>
              </button>
              {rosterOpen && (
                <div className="space-y-0.5">
                  {regularBots.length > 0 ? (
                    regularBots.map(renderBotRow)
                  ) : (
                    <p className="px-2 py-2 text-[11.5px] text-[var(--nx-text-muted)]">
                      Wszystkie pasujące boty są przypięte powyżej.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </nav>
      {/* Version Footer */}
      <div className="flex shrink-0 items-center justify-between gap-1 border-t border-[var(--nx-border)] px-3 py-2">
        <button
          type="button"
          onClick={() => {
            onOpenAbout?.();
            onCloseMobile();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--nx-text-muted)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
          title="O aplikacji i historia zmian"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
          <span className="font-mono">NEXUS {appVersion ? `v${appVersion.replace(/^v/i, '')}` : 'v—'}</span>
        </button>
        {showExperimental && (
          <button
            type="button"
            onClick={() => {
              setAppStudioOpen(true);
              onCloseMobile();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#2563EB]/35 bg-[#2563EB]/10 px-2 py-1 text-[11px] font-semibold text-sky-300 transition-colors hover:bg-[#2563EB]/20 cursor-pointer"
            title="Otwórz NEXUS App Studio Lite"
          >
            <Sparkles className="h-3 w-3" />
            App Studio
          </button>
        )}
      </div>
      {showExperimental && <AppStudioWorkspace isOpen={appStudioOpen} onClose={() => setAppStudioOpen(false)} />}
    </aside>
  );

  return (
    <>
      <div className="hidden h-full lg:flex">{sidebarContent}</div>
      {isMobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full shadow-2xl">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
