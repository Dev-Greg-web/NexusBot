import { MASCOT_COLOR_PRESETS } from '../constants/bots';
import type { BotColorId } from '../types/bot';

export interface MascotMaterialPalette {
  baseHex: string;
  highlight: string;
  light: string;
  mid: string;
  shadow: string;
  deep: string;
  rim: string;
  dropShadow: string;
  softBg: string;
  badgeText: string;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSL {
  h: number;
  s: number;
  l: number;
}

const DEFAULT_HEX = '#E8ECF2';
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function isValidHex(value: string): boolean {
  return /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

export function normalizeHex(hex: string, fallback = DEFAULT_HEX): string {
  const cleaned = hex.trim();
  const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex: string): RGB {
  const n = normalizeHex(hex).slice(1);
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: RGB): string {
  const h = (c: number) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }: HSL): RGB {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hn < 60) [rn, gn, bn] = [c, x, 0];
  else if (hn < 120) [rn, gn, bn] = [x, c, 0];
  else if (hn < 180) [rn, gn, bn] = [0, c, x];
  else if (hn < 240) [rn, gn, bn] = [0, x, c];
  else if (hn < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return { r: (rn + m) * 255, g: (gn + m) * 255, b: (bn + m) * 255 };
}

const hslHex = (h: number, s: number, l: number) => rgbToHex(hslToRgb({ h, s, l }));

export function deriveMascotPalette(inputHex: string): MascotMaterialPalette {
  const baseHex = normalizeHex(inputHex);
  const rgb = hexToRgb(baseHex);
  const { h, s, l } = rgbToHsl(rgb);
  const isVeryLight = l >= 86;
  const isNeutral = s < 10;

  // Shift underside shadow slightly cool for natural 3D clay & plush depth
  const shadowHue = isNeutral ? 225 : h + (h >= 20 && h <= 80 ? -14 : -10);
  const shadowSat = isNeutral ? 18 : clamp(s + 14, 18, 88);

  const highlight = isVeryLight
    ? '#FFFFFF'
    : hslHex(h + 4, clamp(s - 18, 0, 100), clamp(l + (100 - l) * 0.72, 0, 99));
  const light = isVeryLight
    ? hslHex(shadowHue, 14, 98)
    : hslHex(h + 2, clamp(s - 6, 0, 100), clamp(l + (100 - l) * 0.34, 0, 96));
  const shadow = hslHex(shadowHue, shadowSat, isVeryLight ? 76 : clamp(l - 18, 12, 74));
  const deep = hslHex(shadowHue, clamp(shadowSat + 8, 18, 92), isVeryLight ? 58 : clamp(l - 33, 6, 56));
  const rim = isVeryLight
    ? hslHex(222, 22, 92)
    : hslHex(h + 6, clamp(s + 8, 10, 92), clamp(l + 18, 28, 95));

  const deepRgb = hexToRgb(deep);
  const dropShadow = `rgba(${deepRgb.r}, ${deepRgb.g}, ${deepRgb.b}, ${isVeryLight ? 0.28 : 0.34})`;
  const softBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${isVeryLight ? 0.14 : 0.16})`;
  const badgeText = l < 36 ? hslHex(h, clamp(s + 10, 10, 80), 74) : isVeryLight ? '#94A3B8' : baseHex;

  return { baseHex, highlight, light, mid: baseHex, shadow, deep, rim, dropShadow, softBg, badgeText };
}

export function resolveBotColor(
  color: BotColorId,
  customColor?: string,
  avatarColor?: string,
): { label: string; hex: string; palette: MascotMaterialPalette } {
  const explicitHex = avatarColor && isValidHex(avatarColor)
    ? normalizeHex(avatarColor)
    : color === 'custom' && customColor && isValidHex(customColor)
      ? normalizeHex(customColor)
      : null;

  if (explicitHex) {
    const matchedPreset = MASCOT_COLOR_PRESETS.find((p) => p.hex.toUpperCase() === explicitHex);
    return {
      label: matchedPreset ? matchedPreset.label : `Custom (${explicitHex})`,
      hex: explicitHex,
      palette: deriveMascotPalette(explicitHex),
    };
  }

  const preset = MASCOT_COLOR_PRESETS.find((p) => p.id === color) ?? MASCOT_COLOR_PRESETS[0];
  return {
    label: preset.label,
    hex: preset.hex,
    palette: deriveMascotPalette(preset.hex),
  };
}
