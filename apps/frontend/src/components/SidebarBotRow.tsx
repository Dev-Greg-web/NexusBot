import { MoreHorizontal } from 'lucide-react';
import type { Bot, BotStatus } from '../types/bot';
import { BotAvatar } from './BotAvatar';

interface SidebarBotRowProps {
  bot: Bot;
  isActive: boolean;
  isWorking: boolean;
  onSelect: (bot: Bot) => void;
  onOpenContextMenu: (bot: Bot, x: number, y: number) => void;
}

const STATUS_DOT: Record<BotStatus, string> = {
  Ready: 'bg-emerald-500',
  Draft: 'bg-zinc-400',
  Paused: 'bg-amber-500',
};

export function SidebarBotRow({
  bot,
  isActive,
  isWorking,
  onSelect,
  onOpenContextMenu,
}: SidebarBotRowProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(bot)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(bot);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onOpenContextMenu(bot, e.clientX, e.clientY);
      }}
      className={`group relative flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--nx-focus)] ${
        isActive
          ? 'border-white/12 bg-[var(--nx-surface-active)] text-[var(--nx-text)] shadow-sm'
          : 'border-transparent text-[var(--nx-text-secondary)] hover:border-white/[0.06] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'
      }`}
    >
      {isActive && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-gradient-to-b from-cyan-400 to-violet-500"
        />
      )}
      <div className={`relative shrink-0 ${isWorking ? 'nx-bot-float' : ''}`}>
        <BotAvatar icon={bot.icon} color={bot.color} avatarColor={bot.avatarColor} customColor={bot.customColor} size="sm" />
        {isWorking ? (
          <span
            title="Pracuje"
            aria-label={`${bot.name} pracuje`}
            className="nx-status-ring absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--nx-sidebar)] bg-emerald-400"
          />
        ) : (
          <span
            title={bot.status}
            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--nx-sidebar)] ${STATUS_DOT[bot.status]}`}
          />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={`truncate text-[13px] leading-tight ${isActive ? 'font-semibold text-[var(--nx-text)]' : 'font-medium'}`}>
            {bot.name}
          </span>
          {isWorking && (
            <span className="nx-working-dots inline-flex shrink-0 items-center gap-[2px]" aria-hidden="true" title="Pracuje...">
              <span />
              <span />
              <span />
            </span>
          )}
        </div>
        <p className={`mt-0.5 truncate text-[11px] leading-tight ${isWorking ? 'text-emerald-400/90' : 'text-[var(--nx-text-muted)]'}`}>
          {isWorking ? 'Pracuje…' : bot.category}
        </p>
      </div>

      <button
        type="button"
        aria-label={`More options for ${bot.name}`}
        onClick={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          onOpenContextMenu(bot, rect.left, rect.bottom + 4);
        }}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--nx-text-muted)] transition-opacity hover:bg-[var(--nx-surface-active)] hover:text-[var(--nx-text)] cursor-pointer ${
          isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
        }`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
    </div>
  );
}
