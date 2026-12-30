import { BOT_ICONS, MASCOT_COLOR_PRESETS, SEED_BOTS } from '../constants/bots';
import { migrateBotDeprecatedModels } from './botMigration';
import { cloneBotAiConfig } from '../types/ai';
import type { Bot, BotColorId, BotIconId, ThemeMode } from '../types/bot';
import { isValidHex, normalizeHex } from './mascotColor';
import { isEffortLevel, splitEffortSuffix, type EffortLevel } from './modelGrouping';

const BOTS_KEY = 'nexus_bots_v1';
const BOTS_MIGRATED_KEY = 'nexus_bots_migrated_v1';
const SELECTED_BOT_KEY = 'nexus_selected_bot_v1';
const SELECTED_MODEL_KEY = 'nexus_selected_model_v1';
const SELECTED_EFFORT_KEY = 'nexus_selected_effort_v1';
const EFFORT_BY_MODEL_KEY = 'nexus_effort_by_model_v1';
const THEME_KEY = 'nexus_theme_v1';

const VALID_ICONS = new Set<string>(BOT_ICONS.map((i) => i.id));
const VALID_COLORS = new Set<string>([...MASCOT_COLOR_PRESETS.map((c) => c.id), 'custom']);

const LEGACY_ICON_MAP: Record<string, BotIconId> = {
  orb: 'cloud',
  cube: 'fuzzy-square',
  capsule: 'fuzzy-capsule',
  prism: 'fuzzy-diamond',
  terminal: 'lightning',
  compass: 'droplet',
  quill: 'leaf',
  layers: 'star',
  spark: 'star',
  shield: 'heart',
  waveform: 'flame',
  orbit: 'fuzzy-circle',
};

const LEGACY_COLOR_MAP: Record<string, BotColorId> = {
  indigo: 'indigo',
  blue: 'azure',
  'sky-blue': 'sky',
  'ice-blue': 'sky',
  lavender: 'violet',
  'soft-purple': 'violet',
  emerald: 'emerald',
  teal: 'mint',
  amber: 'marigold',
  lemon: 'marigold',
  peach: 'tangerine',
  coral: 'coral-red',
  pink: 'rose',
  violet: 'violet',
  slate: 'indigo',
  graphite: 'indigo',
  crimson: 'crimson',
};

type LegacyBot = Partial<Bot> & { avatarId?: string; mascot?: string };

function migrateBot(raw: LegacyBot): Bot {
  const iconCandidate = String(raw.icon ?? raw.avatarId ?? raw.mascot ?? 'cloud');
  const icon: BotIconId = VALID_ICONS.has(iconCandidate)
    ? (iconCandidate as BotIconId)
    : LEGACY_ICON_MAP[iconCandidate] ?? 'cloud';

  const colorCandidate = String(raw.color ?? 'cloud-white');
  const color: BotColorId = VALID_COLORS.has(colorCandidate)
    ? (colorCandidate as BotColorId)
    : LEGACY_COLOR_MAP[colorCandidate] ?? 'cloud-white';

  const presetHex = MASCOT_COLOR_PRESETS.find((p) => p.id === color)?.hex ?? '#E8ECF2';
  const avatarColor =
    raw.avatarColor && isValidHex(raw.avatarColor)
      ? normalizeHex(raw.avatarColor)
      : color === 'custom' && raw.customColor && isValidHex(raw.customColor)
        ? normalizeHex(raw.customColor)
        : presetHex;

  const customColor =
    color === 'custom' ? avatarColor : raw.customColor && isValidHex(raw.customColor) ? normalizeHex(raw.customColor) : undefined;

  return {
    id: raw.id ?? `bot-${Date.now()}`,
    name: raw.name ?? 'Untitled Bot',
    description: raw.description ?? '',
    category: raw.category ?? 'General',
    icon,
    color,
    avatarColor,
    customColor,
    instructions: raw.instructions ?? '',
    aiConfig: cloneBotAiConfig(raw.aiConfig),
    status: raw.status ?? 'Ready',
    pinned: Boolean(raw.pinned),
    ...(raw.role ? { role: raw.role } : {}),
    ...(typeof raw.isSystem === 'boolean' ? { isSystem: raw.isSystem } : {}),
    ...(typeof raw.proactive === 'boolean' ? { proactive: raw.proactive } : {}),
    ...(Array.isArray(raw.capabilities) ? { capabilities: raw.capabilities } : {}),
    ...(Array.isArray(raw.tools) ? { tools: raw.tools } : {}),
    ...(raw.permissions ? { permissions: raw.permissions } : {}),
    createdAt: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
  };
}

export function hasStoredLocalBots(): boolean {
  try {
    return localStorage.getItem(BOTS_KEY) !== null;
  } catch {
    return false;
  }
}

export function isLocalBotsMigrated(): boolean {
  try {
    return localStorage.getItem(BOTS_MIGRATED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLocalBotsMigrated(): void {
  try {
    localStorage.setItem(BOTS_MIGRATED_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

export function loadBots(): Bot[] {
  try {
    const raw = localStorage.getItem(BOTS_KEY);
    if (raw === null) {
      localStorage.setItem(BOTS_KEY, JSON.stringify(SEED_BOTS));
      return SEED_BOTS;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => migrateBotDeprecatedModels(migrateBot(item as LegacyBot)));
    }
    return SEED_BOTS;
  } catch {
    return SEED_BOTS;
  }
}

export function saveBots(bots: Bot[]): void {
  try {
    localStorage.setItem(BOTS_KEY, JSON.stringify(bots));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSelectedBotId(): string | null {
  try {
    return localStorage.getItem(SELECTED_BOT_KEY);
  } catch {
    return null;
  }
}

export function saveSelectedBotId(id: string | null): void {
  try {
    if (id) localStorage.setItem(SELECTED_BOT_KEY, id);
    else localStorage.removeItem(SELECTED_BOT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export function loadSelectedModelId(): string | null {
  try {
    return localStorage.getItem(SELECTED_MODEL_KEY);
  } catch {
    return null;
  }
}

export function saveSelectedModelId(id: string | null): void {
  try {
    if (id) localStorage.setItem(SELECTED_MODEL_KEY, id);
    else localStorage.removeItem(SELECTED_MODEL_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadEffortByModelMap(): Record<string, EffortLevel> {
  try {
    const raw = localStorage.getItem(EFFORT_BY_MODEL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, EffortLevel> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && isEffortLevel(v)) {
        out[splitEffortSuffix(k).baseId] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveEffortForModel(baseModelId: string, effort: EffortLevel | null): Record<string, EffortLevel> {
  const normalized = splitEffortSuffix(baseModelId).baseId;
  const current = loadEffortByModelMap();
  if (effort) current[normalized] = effort;
  else delete current[normalized];
  try {
    localStorage.setItem(EFFORT_BY_MODEL_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
  return current;
}

export function getEffortForModel(baseModelId: string | null, map?: Record<string, EffortLevel>): EffortLevel | null {
  if (!baseModelId) return null;
  const normalized = splitEffortSuffix(baseModelId).baseId;
  const source = map ?? loadEffortByModelMap();
  return source[normalized] ?? null;
}

export function loadSelectedModelSelection(): { baseModelId: string | null; effort: EffortLevel | null } {
  try {
    const rawId = localStorage.getItem(SELECTED_MODEL_KEY);
    const rawEffort = localStorage.getItem(SELECTED_EFFORT_KEY);
    const byModel = loadEffortByModelMap();
    if (!rawId) return { baseModelId: null, effort: isEffortLevel(rawEffort) ? rawEffort : null };
    const { baseId, effort: migratedEffort } = splitEffortSuffix(rawId);
    const effort = migratedEffort ?? byModel[baseId] ?? (isEffortLevel(rawEffort) ? rawEffort : null);
    if (migratedEffort) {
      localStorage.setItem(SELECTED_MODEL_KEY, baseId);
      localStorage.setItem(SELECTED_EFFORT_KEY, migratedEffort);
      saveEffortForModel(baseId, migratedEffort);
    } else if (effort && !byModel[baseId]) {
      saveEffortForModel(baseId, effort);
    }
    return { baseModelId: baseId, effort };
  } catch {
    return { baseModelId: null, effort: null };
  }
}

export function saveSelectedModelSelection(baseModelId: string | null, effort: EffortLevel | null): void {
  const normalized = baseModelId ? splitEffortSuffix(baseModelId).baseId : null;
  saveSelectedModelId(normalized);
  if (normalized) saveEffortForModel(normalized, effort);
  try {
    if (effort) localStorage.setItem(SELECTED_EFFORT_KEY, effort);
    else localStorage.removeItem(SELECTED_EFFORT_KEY);
  } catch {
    // Ignore storage errors
  }
}
