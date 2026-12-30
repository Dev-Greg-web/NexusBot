import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import type { Bot } from '../types/bot';

interface ContextMenuProps {
  bot: Bot;
  x: number;
  y: number;
  onClose: () => void;
  onOpen: (bot: Bot) => void;
  onTogglePin: (bot: Bot) => void;
  onEdit: (bot: Bot) => void;
  onChangeIcon: (bot: Bot) => void;
  onDelete: (bot: Bot) => void;
}

export function ContextMenu({
  bot,
  x,
  y,
  onClose,
  onOpen,
  onTogglePin,
  onEdit,
  onChangeIcon,
  onDelete,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const padding = 8;
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - padding) {
      left = Math.max(padding, window.innerWidth - rect.width - padding);
    }
    if (top + rect.height > window.innerHeight - padding) {
      top = Math.max(padding, window.innerHeight - rect.height - padding);
    }
    setPos({ left, top });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [onClose]);

  const itemClass =
    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer';

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${bot.name}`}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-48 rounded-xl border border-[var(--nx-border-strong)] bg-[var(--nx-surface)] p-1.5 shadow-xl shadow-black/25 backdrop-blur-md"
    >
      <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--nx-text-muted)] truncate">
        {bot.name}
      </div>
      <div className="my-1 h-px bg-[var(--nx-border)]" />

      <button
        type="button"
        role="menuitem"
        className={`${itemClass} text-[var(--nx-text)] hover:bg-[var(--nx-surface-hover)]`}
        onClick={() => {
          onOpen(bot);
          onClose();
        }}
      >
        <ExternalLink className="h-3.5 w-3.5 text-[var(--nx-text-secondary)]" />
        Open
      </button>

      <button
        type="button"
        role="menuitem"
        className={`${itemClass} text-[var(--nx-text)] hover:bg-[var(--nx-surface-hover)]`}
        onClick={() => {
          onTogglePin(bot);
          onClose();
        }}
      >
        {bot.pinned ? (
          <PinOff className="h-3.5 w-3.5 text-[var(--nx-text-secondary)]" />
        ) : (
          <Pin className="h-3.5 w-3.5 text-[var(--nx-text-secondary)]" />
        )}
        {bot.pinned ? 'Unpin' : 'Pin to top'}
      </button>

      <button
        type="button"
        role="menuitem"
        className={`${itemClass} text-[var(--nx-text)] hover:bg-[var(--nx-surface-hover)]`}
        onClick={() => {
          onEdit(bot);
          onClose();
        }}
      >
        <Pencil className="h-3.5 w-3.5 text-[var(--nx-text-secondary)]" />
        Edit bot
      </button>

      <button
        type="button"
        role="menuitem"
        className={`${itemClass} text-[var(--nx-text)] hover:bg-[var(--nx-surface-hover)]`}
        onClick={() => {
          onChangeIcon(bot);
          onClose();
        }}
      >
        <Palette className="h-3.5 w-3.5 text-[var(--nx-text-secondary)]" />
        Change icon
      </button>

      {!(bot.isSystem || bot.id === 'nexus-orchestrator' || bot.role === 'system_orchestrator') && (
        <>
          <div className="my-1 h-px bg-[var(--nx-border)]" />
          <button
            type="button"
            role="menuitem"
            className={`${itemClass} text-rose-500 hover:bg-rose-500/10`}
            onClick={() => {
              onDelete(bot);
              onClose();
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete bot
          </button>
        </>
      )}
    </div>
  );
}
