import { useEffect, useState } from 'react';
import {
  Activity, Bell, CalendarClock, Clapperboard, Command, FolderOpen, GitBranch, GraduationCap,
  MessageSquare, Monitor, Moon, MoreHorizontal, OctagonAlert, Radar, Settings,
  ShieldCheck, Sun, X,
} from 'lucide-react';
import type { ThemeMode } from '../types/bot';
import type { ActiveAppView } from './ActivityRail';

interface MobileBottomNavProps {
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

const PRIMARY_TABS: Array<{ id: ActiveAppView; label: string; Icon: typeof MessageSquare }> = [
  { id: 'chat', label: 'Czat', Icon: MessageSquare },
  { id: 'media', label: 'Vault', Icon: FolderOpen },
  { id: 'workflows', label: 'Workflows', Icon: GitBranch },
  { id: 'schedules', label: 'Plan', Icon: CalendarClock },
];

const MORE_VIEWS: Array<{ id: ActiveAppView; label: string; Icon: typeof Radar }> = [
  { id: 'studio', label: 'Video Studio', Icon: Clapperboard },
  { id: 'mission', label: 'Mission Control', Icon: Radar },
  { id: 'learning', label: 'Nauka', Icon: GraduationCap },
  { id: 'pulse', label: 'Pulse', Icon: Activity },
  { id: 'computer', label: 'Pulpit', Icon: Monitor },
];

export function MobileBottomNav({
  activeView, theme, unreadNotifications, pendingApprovals = 0, emergencyStopped,
  onSelectView, onOpenCommandPalette, onOpenNotifications, onOpenApprovals,
  onToggleTheme, onEmergencyStop, onOpenSettings,
}: MobileBottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const isMoreActive = MORE_VIEWS.some((v) => v.id === activeView);
  const badgeCount = unreadNotifications + pendingApprovals;

  const selectView = (view: ActiveAppView) => {
    onSelectView(view);
    setMoreOpen(false);
  };

  return (
    <>
      <nav
        aria-label="Nawigacja mobilna"
        className="flex shrink-0 items-center justify-around border-t border-white/[0.08] bg-[#0A0A0C]/95 px-1 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden"
      >
        {PRIMARY_TABS.map(({ id, label, Icon }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => selectView(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[44px] min-w-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 transition-colors cursor-pointer ${
                active ? 'text-[#3B82F6]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" />
              <span className="truncate text-[10px] font-medium leading-none">{label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          aria-label="Więcej"
          className={`relative flex min-h-[44px] min-w-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 transition-colors cursor-pointer ${
            moreOpen || isMoreActive ? 'text-[#3B82F6]' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <MoreHorizontal className="h-[18px] w-[18px] shrink-0" />
          <span className="truncate text-[10px] font-medium leading-none">Więcej</span>
          {badgeCount > 0 && (
            <span className="absolute right-[22%] top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
              {badgeCount > 99 ? '99' : badgeCount}
            </span>
          )}
        </button>
      </nav>

      {moreOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/65 backdrop-blur-[2px] md:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Więcej widoków i narzędzi"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[100vw] rounded-t-2xl border-t border-white/[0.1] bg-[#141417] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] text-zinc-100 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-semibold">Nawigacja i narzędzia</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Zamknij menu"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {MORE_VIEWS.map(({ id, label, Icon }) => {
                const active = activeView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectView(id)}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 text-left text-[12.5px] font-medium cursor-pointer ${
                      active
                        ? 'border-[#3B82F6]/40 bg-[#3B82F6]/15 text-blue-200'
                        : 'border-white/[0.08] bg-[#1B1B20] text-zinc-200'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/[0.08] pt-3">
              <button type="button" onClick={() => { setMoreOpen(false); onOpenCommandPalette(); }} className="flex min-h-[42px] items-center gap-2 rounded-xl bg-white/[0.05] px-3 text-[12px] text-zinc-200 cursor-pointer">
                <Command className="h-4 w-4 shrink-0" /> Szukaj
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onOpenApprovals?.(); }} className="flex min-h-[42px] items-center justify-between gap-2 rounded-xl bg-white/[0.05] px-3 text-[12px] text-zinc-200 cursor-pointer">
                <span className="flex items-center gap-2 truncate"><ShieldCheck className="h-4 w-4 shrink-0" /> Zatwierdzenia</span>
                {pendingApprovals > 0 && <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[9.5px] font-bold text-zinc-950">{pendingApprovals}</span>}
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onOpenNotifications(); }} className="flex min-h-[42px] items-center justify-between gap-2 rounded-xl bg-white/[0.05] px-3 text-[12px] text-zinc-200 cursor-pointer">
                <span className="flex items-center gap-2 truncate"><Bell className="h-4 w-4 shrink-0" /> Powiadomienia</span>
                {unreadNotifications > 0 && <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[9.5px] font-bold text-white">{unreadNotifications}</span>}
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onToggleTheme(); }} className="flex min-h-[42px] items-center gap-2 rounded-xl bg-white/[0.05] px-3 text-[12px] text-zinc-200 cursor-pointer">
                {theme === 'dark' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
                {theme === 'dark' ? 'Tryb jasny' : 'Tryb ciemny'}
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onOpenSettings(); }} className="flex min-h-[42px] items-center gap-2 rounded-xl bg-white/[0.05] px-3 text-[12px] text-zinc-200 cursor-pointer">
                <Settings className="h-4 w-4 shrink-0" /> Ustawienia
              </button>
              <button type="button" onClick={() => { setMoreOpen(false); onEmergencyStop(); }} className={`flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-[12px] font-medium cursor-pointer ${emergencyStopped ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/50' : 'bg-rose-500/10 text-rose-300'}`}>
                <OctagonAlert className="h-4 w-4 shrink-0" /> Stop
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
