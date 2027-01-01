import React, { useState } from 'react';
import {
  Activity, Bell, CalendarClock, ChevronsLeft, ChevronsRight, Clapperboard, Command, FolderOpen, GitBranch, GraduationCap,
  MessageSquare, Monitor, Moon, OctagonAlert, Radar, Settings, ShieldCheck, Sun,
} from 'lucide-react';
import type { ThemeMode } from '../types/bot';
import { useExperimentalFeatures } from '../hooks/useExperimentalFeatures';
import { NexusLogo } from './NexusLogo';

export type ActiveAppView = 'chat' | 'workflows' | 'mission' | 'media' | 'studio' | 'learning' | 'schedules' | 'pulse' | 'computer';

interface ActivityRailProps {
  activeView: ActiveAppView;
  theme: ThemeMode;
  unreadNotifications: number;
  pendingApprovals?: number;
  emergencyStopped: boolean;
  onSelectView: (view: ActiveAppView) => void;
  onOpenCommandPalette: () => void;
  onOpenNotifications: () => void;
  onOpenApprovals?: () => void;
  onToggleTheme: () => void;
  onEmergencyStop: () => void;
  onOpenSettings: () => void;
}

const RAIL_STORAGE_KEY = 'nexus.railCollapsed';

const NAV_ITEMS: Array<{ id: ActiveAppView; label: string; Icon: typeof MessageSquare }> = [
  { id: 'chat', label: 'Czat', Icon: MessageSquare },
  { id: 'workflows', label: 'Workflows', Icon: GitBranch },
  { id: 'mission', label: 'Mission Control', Icon: Radar },
  { id: 'media', label: 'Media Vault', Icon: FolderOpen },
  { id: 'studio', label: 'Video Studio', Icon: Clapperboard },
  { id: 'learning', label: 'Nauka', Icon: GraduationCap },
  { id: 'schedules', label: 'Zaplanowane', Icon: CalendarClock },
  { id: 'pulse', label: 'Pulse', Icon: Activity },
  { id: 'computer', label: 'Pulpit', Icon: Monitor },
];

const EXPERIMENTAL_VIEWS = new Set<ActiveAppView>(['mission', 'learning', 'studio', 'computer']);

export const ActivityRail: React.FC<ActivityRailProps> = ({
  activeView, theme, unreadNotifications, pendingApprovals = 0, emergencyStopped,
  onSelectView, onOpenCommandPalette, onOpenNotifications, onOpenApprovals,
  onToggleTheme, onEmergencyStop, onOpenSettings,
}) => {
  const [showExperimental] = useExperimentalFeatures();
  const visibleItems = showExperimental ? NAV_ITEMS : NAV_ITEMS.filter((item) => !EXPERIMENTAL_VIEWS.has(item.id));
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(RAIL_STORAGE_KEY) === '1'; } catch { return false; }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(RAIL_STORAGE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  const itemBase = collapsed
    ? 'group relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors cursor-pointer'
    : 'group relative flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[12.5px] font-medium transition-colors cursor-pointer';

  const utilCls = `${itemBase} text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100`;

  return (
    <aside
      aria-label="Nawigacja główna"
      className={`hidden h-full shrink-0 flex-col justify-between border-r border-white/[0.08] bg-[#0A0A0C] py-2.5 transition-[width] duration-150 md:flex ${
        collapsed ? 'w-[54px] items-center px-0' : 'w-[184px] px-2.5'
      }`}
    >
      <div className={`flex flex-col gap-1 ${collapsed ? 'items-center' : 'w-full'}`}>
        <div className={`mb-2 flex items-center ${collapsed ? 'flex-col gap-1.5' : 'justify-between px-1'}`}>
          <button
            type="button"
            onClick={() => onSelectView('chat')}
            title="NEXUS 2.0"
            className="flex items-center gap-2 rounded-lg p-0.5 transition hover:bg-white/[0.05] cursor-pointer"
          >
            <NexusLogo className="h-7 w-7 shrink-0" />
            {!collapsed && <span className="text-[13px] font-semibold tracking-tight text-zinc-100">NEXUS</span>}
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? 'Rozwiń pasek nawigacji' : 'Zwiń pasek nawigacji'}
            aria-label={collapsed ? 'Rozwiń pasek nawigacji' : 'Zwiń pasek nawigacji'}
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 cursor-pointer"
          >
            {collapsed ? <ChevronsRight className="h-3.5 w-3.5" /> : <ChevronsLeft className="h-3.5 w-3.5" />}
          </button>
        </div>

        {visibleItems.map(({ id, label, Icon }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              title={collapsed ? label : undefined}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectView(id)}
              className={`${itemBase} ${
                active ? 'bg-[#3B82F6]/15 text-[#3B82F6]' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
              }`}
            >
              {active && <span className="absolute -left-[9px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#3B82F6]" />}
              <Icon className="h-[17px] w-[17px] shrink-0" />
              {!collapsed && <span className="truncate">{label}</span>}
            </button>
          );
        })}
      </div>

      <div className={`flex flex-col gap-1 border-t border-white/[0.08] pt-2 ${collapsed ? 'items-center' : 'w-full'}`}>
        <button type="button" onClick={onOpenCommandPalette} title={collapsed ? 'Szukaj (Ctrl+K)' : undefined} aria-label="Paleta poleceń" className={utilCls}>
          <Command className="h-[16px] w-[16px] shrink-0" />
          {!collapsed && <><span className="flex-1 truncate text-left">Szukaj</span><kbd className="rounded border border-white/[0.1] bg-[#141417] px-1 text-[9.5px] text-zinc-500">⌘K</kbd></>}
        </button>

        <button type="button" onClick={onOpenApprovals} title={collapsed ? 'Zatwierdzenia' : undefined} aria-label="Centrum zatwierdzeń" className={utilCls}>
          <ShieldCheck className="h-[16px] w-[16px] shrink-0" />
          {!collapsed && <span className="flex-1 truncate text-left">Zatwierdzenia</span>}
          {pendingApprovals > 0 && (
            <span className={`${collapsed ? 'absolute right-1 top-1' : ''} flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9.5px] font-bold text-zinc-950`}>
              {pendingApprovals > 99 ? '99' : pendingApprovals}
            </span>
          )}
        </button>

        <button type="button" onClick={onOpenNotifications} title={collapsed ? 'Powiadomienia' : undefined} aria-label="Powiadomienia" className={utilCls}>
          <Bell className="h-[16px] w-[16px] shrink-0" />
          {!collapsed && <span className="flex-1 truncate text-left">Powiadomienia</span>}
          {unreadNotifications > 0 && (
            <span className={`${collapsed ? 'absolute right-1 top-1' : ''} flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-bold text-white`}>
              {unreadNotifications > 99 ? '99' : unreadNotifications}
            </span>
          )}
        </button>

        <button type="button" onClick={onToggleTheme} title={collapsed ? (theme === 'dark' ? 'Tryb jasny' : 'Tryb ciemny') : undefined} aria-label={theme === 'dark' ? 'Tryb jasny' : 'Tryb ciemny'} className={utilCls}>
          {theme === 'dark' ? <Sun className="h-[16px] w-[16px] shrink-0" /> : <Moon className="h-[16px] w-[16px] shrink-0" />}
          {!collapsed && <span className="truncate">Motyw</span>}
        </button>

        <button type="button" onClick={onEmergencyStop} title={collapsed ? 'Emergency Stop' : undefined} aria-label="Emergency Stop" className={`${itemBase} ${emergencyStopped ? 'animate-pulse bg-rose-500/25 text-rose-400 ring-1 ring-rose-500/50' : 'text-rose-400/85 hover:bg-rose-500/15 hover:text-rose-300'}`}>
          <OctagonAlert className="h-[16px] w-[16px] shrink-0" />
          {!collapsed && <span className="truncate">Stop</span>}
        </button>

        <button type="button" onClick={onOpenSettings} title={collapsed ? 'Ustawienia' : undefined} aria-label="Ustawienia" className={utilCls}>
          <Settings className="h-[16px] w-[16px] shrink-0" />
          {!collapsed && <span className="truncate">Ustawienia</span>}
        </button>
      </div>
    </aside>
  );
};
