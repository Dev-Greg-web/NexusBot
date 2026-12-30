import { Sparkles } from 'lucide-react';
import type { BotCategory, BotColorId, BotIconId } from '../types/bot';
import type { MascotMaterialPalette } from '../utils/mascotColor';
import { BotAvatar } from './BotAvatar';

interface BotLivePreviewProps {
  name: string;
  description: string;
  category: BotCategory;
  icon: BotIconId;
  iconLabel: string;
  color: BotColorId;
  colorLabel: string;
  avatarColor: string;
  customColor?: string;
  instructions: string;
  palette: MascotMaterialPalette;
}

export function BotLivePreview({
  name,
  description,
  category,
  icon,
  iconLabel,
  color,
  colorLabel,
  avatarColor,
  customColor,
  instructions,
  palette,
}: BotLivePreviewProps) {
  return (
    <div className="flex flex-col gap-5 bg-[var(--nx-bg)] p-5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nx-text-muted)]">
          Live Preview
        </span>
        <span className="rounded-full border border-[var(--nx-border)] px-2 py-0.5 text-[10.5px] text-[var(--nx-text-muted)]">
          {iconLabel} · {colorLabel}
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-5 py-8 text-center">
        <BotAvatar
          icon={icon}
          color={color}
          avatarColor={avatarColor}
          customColor={customColor}
          size="2xl"
        />
        <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
          <h3 className="max-w-full break-words text-[18px] font-semibold text-[var(--nx-text)]">
            {name}
          </h3>
          <span
            className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
            style={{ backgroundColor: palette.softBg, color: palette.badgeText }}
          >
            {category}
          </span>
        </div>
        <p className="mt-2 max-w-[240px] text-[12.5px] leading-relaxed text-[var(--nx-text-secondary)]">
          {description}
        </p>
        {instructions.trim() && (
          <div className="mt-4 inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--nx-border)] px-2.5 py-1 text-[11px] text-[var(--nx-text-secondary)]">
            <Sparkles className="h-3 w-3 shrink-0" style={{ color: palette.badgeText }} />
            <span className="truncate">Instructions saved</span>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-sidebar)] p-2">
        <div className="flex items-center gap-2.5 rounded-xl bg-[var(--nx-surface-active)] p-2">
          <div className="relative shrink-0">
            <BotAvatar
              icon={icon}
              color={color}
              avatarColor={avatarColor}
              customColor={customColor}
              size="sm"
            />
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--nx-sidebar)] bg-emerald-500" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-semibold text-[var(--nx-text)] leading-tight">
              {name}
            </p>
            <p className="truncate text-[11.5px] text-[var(--nx-text-muted)] leading-tight mt-0.5">
              {category}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
