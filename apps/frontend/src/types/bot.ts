import type { BotAiConfig } from './ai';

export type BotCategory =
  | 'General'
  | 'Coding'
  | 'Research'
  | 'Writing'
  | 'Productivity'
  | 'Design'
  | 'Operations';

export type BotStatus = 'Ready' | 'Draft' | 'Paused';

export type BotColorPresetId =
  | 'coral-red'
  | 'vermilion'
  | 'tangerine'
  | 'marigold'
  | 'lime'
  | 'mint'
  | 'emerald'
  | 'sky'
  | 'azure'
  | 'indigo'
  | 'cobalt'
  | 'violet'
  | 'orchid'
  | 'rose'
  | 'crimson'
  | 'bronze'
  | 'sand'
  | 'cloud-white';

export type BotColorId = BotColorPresetId | 'custom';

export type ClayMascotId =
  | 'cloud'
  | 'droplet'
  | 'star'
  | 'heart'
  | 'lightning'
  | 'flame'
  | 'ghost'
  | 'leaf';

export type FuzzyMascotId =
  | 'fuzzy-circle'
  | 'fuzzy-square'
  | 'fuzzy-diamond'
  | 'fuzzy-triangle'
  | 'fuzzy-hexagon'
  | 'fuzzy-pentagon'
  | 'fuzzy-oval'
  | 'fuzzy-capsule'
  | 'fuzzy-cloud';

export type BotIconId = ClayMascotId | FuzzyMascotId;

export type BotRole = 'system_orchestrator' | 'system_hidden' | 'orchestrator' | 'specialist';

export interface Bot {
  id: string;
  name: string;
  description: string;
  category: BotCategory;
  icon: BotIconId;
  color: BotColorId;
  avatarColor?: string;
  customColor?: string;
  instructions: string;
  aiConfig?: BotAiConfig;
  role?: BotRole;
  isSystem?: boolean;
  proactive?: boolean;
  capabilities?: string[];
  tools?: string[];
  permissions?: Record<string, boolean>;
  status: BotStatus;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BotFormData {
  name: string;
  description: string;
  category: BotCategory;
  icon: BotIconId;
  color: BotColorId;
  avatarColor: string;
  customColor?: string;
  instructions: string;
  aiConfig: BotAiConfig;
  role?: BotRole;
  proactive?: boolean;
  status: BotStatus;
}

export type ThemeMode = 'dark' | 'light';
