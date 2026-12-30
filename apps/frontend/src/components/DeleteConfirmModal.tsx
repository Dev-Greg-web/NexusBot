import { useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Bot } from '../types/bot';
import { BotAvatar } from './BotAvatar';

interface DeleteConfirmModalProps {
  bot: Bot | null;
  onCancel: () => void;
  onConfirm: (bot: Bot) => void;
}

export function DeleteConfirmModal({ bot, onCancel, onConfirm }: DeleteConfirmModalProps) {
  useEffect(() => {
    if (!bot) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [bot, onCancel]);

  if (!bot) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[3px]"
        onClick={onCancel}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-panel)] p-5 shadow-2xl shadow-black/40">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close confirmation"
          className="absolute right-3.5 top-3.5 flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex flex-col items-center text-center pt-2">
          <BotAvatar icon={bot.icon} color={bot.color} avatarColor={bot.avatarColor} customColor={bot.customColor} size="lg" />
          <h2
            id="delete-modal-title"
            className="mt-4 text-[16px] font-semibold text-[var(--nx-text)]"
          >
            Delete "{bot.name}"?
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--nx-text-secondary)]">
            This bot will be permanently removed from your local workspace storage.
          </p>
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 flex-1 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] text-[13px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:border-[var(--nx-border-strong)] hover:text-[var(--nx-text)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(bot)}
            className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-[13px] font-semibold text-white transition-colors hover:bg-rose-500 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Bot
          </button>
        </div>
      </div>
    </div>
  );
}
