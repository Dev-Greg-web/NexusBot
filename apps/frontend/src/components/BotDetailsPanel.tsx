import {
  Palette,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  X,
} from 'lucide-react';
import { BOT_ICONS, BOT_STATUSES } from '../constants/bots';
import type { Bot, BotStatus } from '../types/bot';
import { resolveBotColor } from '../utils/mascotColor';
import { BotAvatar } from './BotAvatar';

interface BotDetailsPanelProps {
  bot: Bot | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (bot: Bot) => void;
  onConfigureAi: (bot: Bot) => void;
  onChangeIcon: (bot: Bot) => void;
  onTogglePin: (bot: Bot) => void;
  onChangeStatus: (bot: Bot, status: BotStatus) => void;
  onDelete: (bot: Bot) => void;
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function BotDetailsPanel({
  bot,
  isOpen,
  onClose,
  onEdit,
  onConfigureAi,
  onChangeIcon,
  onTogglePin,
  onChangeStatus,
  onDelete,
}: BotDetailsPanelProps) {
  if (!isOpen || !bot) return null;

  const resolvedColor = resolveBotColor(bot.color, bot.customColor, bot.avatarColor);
  const { palette } = resolvedColor;
  const iconLabel = BOT_ICONS.find((i) => i.id === bot.icon)?.label ?? bot.icon;

  const panelContent = (
    <aside
      aria-label="Bot details"
      className="flex h-full w-[312px] shrink-0 flex-col border-l border-[var(--nx-border)] bg-[var(--nx-panel)]"
    >
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--nx-border)] px-4">
        <h2 className="text-[13.5px] font-semibold text-[var(--nx-text)]">Bot Details</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close bot details"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="nx-scroll flex-1 space-y-5 overflow-y-auto p-4">
        {/* Identity Card */}
        <div className="flex flex-col items-center rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-5 text-center">
          <button
            type="button"
            onClick={() => onChangeIcon(bot)}
            title="Change icon and color"
            className="group relative rounded-[18px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--nx-border-strong)] cursor-pointer"
          >
            <BotAvatar icon={bot.icon} color={bot.color} avatarColor={bot.avatarColor} customColor={bot.customColor} size="lg" />
            <span className="absolute inset-0 flex items-center justify-center rounded-[18px] bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
              <Palette className="h-5 w-5 text-white" />
            </span>
          </button>

          <h3 className="mt-3.5 text-[16px] font-semibold text-[var(--nx-text)]">{bot.name}</h3>
          <span
            className="mt-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: palette.softBg,
              color: palette.badgeText,
            }}
          >
            {bot.category}
          </span>

          <div className="mt-4 flex w-full gap-2">
            <button
              type="button"
              onClick={() => onTogglePin(bot)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] text-[12px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              {bot.pinned ? (
                <>
                  <PinOff className="h-3.5 w-3.5" />
                  Unpin
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5" />
                  Pin
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onEdit(bot)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] text-[12px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
          </div>
        </div>

        {/* Status */}
        <section>
          <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
            Status
          </h4>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-1">
            {BOT_STATUSES.map((status) => {
              const active = bot.status === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => onChangeStatus(bot, status)}
                  className={`rounded-lg py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--nx-surface-active)] text-[var(--nx-text)] shadow-xs'
                      : 'text-[var(--nx-text-muted)] hover:text-[var(--nx-text-secondary)]'
                  }`}
                >
                  {status}
                </button>
              );
            })}
          </div>
        </section>

        {/* Description */}
        <section>
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
            Description
          </h4>
          <p className="text-[13px] leading-relaxed text-[var(--nx-text-secondary)]">
            {bot.description || 'No description added yet.'}
          </p>
        </section>

        {/* Instructions */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
              Instructions
            </h4>
            <button
              type="button"
              onClick={() => onEdit(bot)}
              className="text-[11.5px] font-medium text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              Edit
            </button>
          </div>
          <div className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3">
            {bot.instructions ? (
              <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--nx-text-secondary)]">
                {bot.instructions}
              </p>
            ) : (
              <p className="text-[12.5px] italic text-[var(--nx-text-muted)]">
                No behavior instructions configured yet.
              </p>
            )}
          </div>
        </section>

        {/* AI Configuration Summary */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
              AI Configuration
            </h4>
            <button
              type="button"
              onClick={() => onConfigureAi(bot)}
              className="text-[11.5px] font-medium text-[var(--nx-text-muted)] hover:text-[var(--nx-text)] cursor-pointer"
            >
              Configure
            </button>
          </div>
          <div className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3 text-[12.5px]">
            <p className="font-medium text-[var(--nx-text)]">
              {bot.aiConfig?.mode === 'free_pool'
                ? 'Free Pool'
                : bot.aiConfig?.mode === 'auto_fallback'
                  ? 'Auto Fallback'
                  : 'Manual'}
            </p>
            <p className="mt-0.5 truncate text-[11.5px] text-[var(--nx-text-muted)]">
              {bot.aiConfig?.mode === 'free_pool'
                ? `${bot.aiConfig.freePoolIds.length} verified free models`
                : bot.aiConfig?.primary
                  ? `${bot.aiConfig.primary.provider} / ${bot.aiConfig.primary.modelId}`
                  : 'No model assigned yet'}
            </p>
          </div>
        </section>

        {/* Appearance */}
        <section>
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
            Appearance
          </h4>
          <button
            type="button"
            onClick={() => onChangeIcon(bot)}
            className="flex w-full items-center justify-between rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 py-2.5 text-left transition-colors hover:border-[var(--nx-border-strong)] cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span
                className="h-4 w-4 rounded-full border border-black/15 ring-1 ring-white/25"
                style={{ backgroundColor: resolvedColor.hex }}
              />
              <span className="text-[13px] font-medium text-[var(--nx-text)]">
                {iconLabel} · {resolvedColor.label}
              </span>
            </div>
            <span className="text-[11.5px] font-medium text-[var(--nx-text-muted)]">
              Customize
            </span>
          </button>
        </section>

        {/* Metadata */}
        <section className="space-y-1.5 border-t border-[var(--nx-border)] pt-4 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="text-[var(--nx-text-muted)]">Created</span>
            <span className="text-[var(--nx-text-secondary)]">{formatDate(bot.createdAt)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--nx-text-muted)]">Updated</span>
            <span className="text-[var(--nx-text-secondary)]">{formatDate(bot.updatedAt)}</span>
          </div>
        </section>
      </div>

      {/* Footer Actions */}
      <div className="shrink-0 space-y-2 border-t border-[var(--nx-border)] p-3.5">
        <button
          type="button"
          onClick={() => onEdit(bot)}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[var(--nx-primary-bg)] text-[13px] font-semibold text-[var(--nx-primary-fg)] transition-colors hover:bg-[var(--nx-primary-hover)] cursor-pointer"
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit Bot
        </button>
        {!(bot.isSystem || bot.id === 'nexus-orchestrator' || bot.role === 'system_orchestrator') && (
          <button
            type="button"
            onClick={() => onDelete(bot)}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/5 text-[13px] font-medium text-rose-500 transition-colors hover:bg-rose-500/12 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Bot
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop inline right panel */}
      <div className="hidden h-full xl:flex">{panelContent}</div>

      {/* Tablet / Mobile slide-over drawer */}
      <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
          onClick={onClose}
          aria-hidden="true"
        />
        <div className="relative z-10 h-full shadow-2xl">{panelContent}</div>
      </div>
    </>
  );
}
