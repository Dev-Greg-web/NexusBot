import { Pipette, RotateCcw } from 'lucide-react';
import {
  BOT_ICONS,
  CLAY_MASCOTS,
  FUZZY_MASCOTS,
  MASCOT_COLOR_PRESETS,
} from '../../constants/bots';
import type { BotColorId, BotIconId } from '../../types/bot';
import { isValidHex, normalizeHex, resolveBotColor } from '../../utils/mascotColor';
import { BotAvatar } from '../BotAvatar';

interface MascotPickerProps {
  icon: BotIconId;
  color: BotColorId;
  avatarColor: string;
  customColor?: string;
  hexInput: string;
  highlight?: boolean;
  onSelectIcon: (icon: BotIconId) => void;
  onSelectPreset: (color: BotColorId, hex: string) => void;
  onPickCustomColor: (hex: string) => void;
  onHexInputChange: (value: string) => void;
  onHexInputBlur: () => void;
  onRestoreOriginal: () => void;
}

export function MascotPicker({
  icon,
  color,
  avatarColor,
  customColor,
  hexInput,
  highlight = false,
  onSelectIcon,
  onSelectPreset,
  onPickCustomColor,
  onHexInputChange,
  onHexInputBlur,
  onRestoreOriginal,
}: MascotPickerProps) {
  const currentDef = BOT_ICONS.find((i) => i.id === icon) ?? BOT_ICONS[0];
  const resolved = resolveBotColor(color, customColor, avatarColor);
  const isDefaultColor =
    color === currentDef.defaultColor &&
    !customColor &&
    resolved.hex === (MASCOT_COLOR_PRESETS.find((p) => p.id === currentDef.defaultColor)?.hex ?? '');

  return (
    <div
      className={`min-w-0 space-y-4 rounded-2xl border p-4 ${
        highlight
          ? 'border-sky-500/60 bg-[var(--nx-surface)]'
          : 'border-[var(--nx-border)] bg-[var(--nx-surface)]/70'
      }`}
    >
      {/* Header + Restore */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[12.5px] font-medium text-[var(--nx-text)]">Mascot Color</span>
          <span className="truncate text-[11.5px] text-[var(--nx-text-muted)]">
            {resolved.label}
          </span>
        </div>

        <button
          type="button"
          onClick={onRestoreOriginal}
          disabled={isDefaultColor}
          title={`Restore default color for ${currentDef.label}`}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
            isDefaultColor
              ? 'cursor-not-allowed text-[var(--nx-text-muted)] opacity-45'
              : 'cursor-pointer text-[var(--nx-text-secondary)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'
          }`}
        >
          <RotateCcw className="h-3 w-3" />
          Restore
        </button>
      </div>

      {/* 2-Row Circular Color Swatches (thin blue active ring) */}
      <div className="grid grid-cols-9 justify-items-center gap-2">
        {MASCOT_COLOR_PRESETS.map((preset) => {
          const selected = color !== 'custom' && resolved.hex === preset.hex.toUpperCase();
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id, preset.hex)}
              title={preset.label}
              aria-label={`Color ${preset.label}`}
              aria-pressed={selected}
              className={`flex h-7 w-7 items-center justify-center rounded-full p-0.5 transition-transform hover:scale-110 cursor-pointer ${
                selected ? 'ring-2 ring-sky-500 ring-offset-2 ring-offset-[var(--nx-surface)]' : ''
              }`}
            >
              <span
                className="block h-full w-full rounded-full border border-black/15"
                style={{ backgroundColor: preset.hex }}
              />
            </button>
          );
        })}
      </div>

      {/* Custom HEX Color Picker */}
      <div className="flex items-center gap-2">
        <label
          className={`relative flex h-8 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
            color === 'custom'
              ? 'border-sky-500 bg-[var(--nx-surface-active)] text-[var(--nx-text)]'
              : 'border-[var(--nx-border)] bg-[var(--nx-panel)] text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)]'
          }`}
        >
          <input
            type="color"
            value={isValidHex(avatarColor) ? normalizeHex(avatarColor) : resolved.hex}
            onChange={(e) => onPickCustomColor(e.target.value)}
            aria-label="Pick custom mascot color"
            className="sr-only"
          />
          <span
            className="h-4 w-4 rounded-full border border-black/20"
            style={{ backgroundColor: resolved.hex }}
          />
          <Pipette className="h-3.5 w-3.5" />
          <span>Custom HEX</span>
        </label>

        <input
          type="text"
          value={hexInput}
          onChange={(e) => onHexInputChange(e.target.value)}
          onBlur={onHexInputBlur}
          aria-label="Custom hex color code"
          placeholder="#945BFF"
          maxLength={7}
          className="h-8 w-24 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] px-2.5 font-mono text-[12px] text-[var(--nx-text)] outline-none focus:border-sky-500"
        />
      </div>

      {/* Horizontal Thumbnail Strip: 8 Original Clay + 9 Fuzzy Plush Shapes */}
      <div className="border-t border-[var(--nx-border)] pt-3">
        <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--nx-text-muted)]">
          <span>Classic Clay (8) + Fuzzy Plush (9)</span>
          <span className="font-medium text-[var(--nx-text-secondary)]">{currentDef.label}</span>
        </div>

        <div
          className="nx-scroll flex items-center gap-1.5 overflow-x-auto pb-1.5"
          role="listbox"
          aria-label="Mascot shape selector"
        >
          {CLAY_MASCOTS.map((item) => {
            const selected = icon === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={`Mascot ${item.label}`}
                title={`${item.label} (Classic 3D)`}
                onClick={() => onSelectIcon(item.id)}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all cursor-pointer ${
                  selected
                    ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/60'
                    : 'border-[var(--nx-border)] bg-transparent hover:border-[var(--nx-border-strong)] hover:bg-[var(--nx-surface-hover)]'
                }`}
              >
                <BotAvatar icon={item.id} color={color} avatarColor={avatarColor} customColor={customColor} size="sm" />
              </button>
            );
          })}

          <div className="mx-0.5 h-7 w-px shrink-0 bg-[var(--nx-border-strong)]" aria-hidden="true" />

          {FUZZY_MASCOTS.map((item) => {
            const selected = icon === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={`Mascot ${item.label}`}
                title={`${item.label} (Fuzzy Plush)`}
                onClick={() => onSelectIcon(item.id)}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all cursor-pointer ${
                  selected
                    ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/60'
                    : 'border-[var(--nx-border)] bg-transparent hover:border-[var(--nx-border-strong)] hover:bg-[var(--nx-surface-hover)]'
                }`}
              >
                <BotAvatar icon={item.id} color={color} avatarColor={avatarColor} customColor={customColor} size="sm" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
