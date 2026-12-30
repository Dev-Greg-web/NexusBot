import {
  DEFAULT_IDLE_PROFILE,
  DEFAULT_WORKING_PROFILE,
  type DockProfileSettings,
} from '../components/settings/DockProfileEditor';

export interface DockSettings {
  scale: number;
  mascotScale: number;
  opacity: number;
  glowIntensity: number;
  showClockInIdle: boolean;
  alwaysOnTop: boolean;
  overlayEnabled: boolean;
  overlayStatusPanelEnabled: boolean;
  overlayOpacity: number;
  idleProfile: DockProfileSettings;
  workingProfile: DockProfileSettings;
}

export type DockSettingsPatch = Partial<Omit<DockSettings, 'idleProfile' | 'workingProfile'>> & {
  idleProfile?: Partial<DockProfileSettings>;
  workingProfile?: Partial<DockProfileSettings>;
};

export const DEFAULT_DOCK: DockSettings = {
  scale: 1.0, mascotScale: 1.0, opacity: 0.94, glowIntensity: 1.0, showClockInIdle: true, alwaysOnTop: true,
  overlayEnabled: true, overlayStatusPanelEnabled: true, overlayOpacity: 0.92,
  idleProfile: { ...DEFAULT_IDLE_PROFILE },
  workingProfile: { ...DEFAULT_WORKING_PROFILE },
};

export function normalizeDock(raw: Partial<DockSettings> | undefined): DockSettings {
  const s = raw ?? {};
  const fallbackIdle: DockProfileSettings = {
    ...DEFAULT_IDLE_PROFILE,
    scale: typeof s.scale === 'number' ? s.scale : 1.0,
    mascotScale: typeof s.mascotScale === 'number' ? s.mascotScale : 1.0,
    opacity: typeof s.opacity === 'number' ? s.opacity : 0.94,
    glowIntensity: typeof s.glowIntensity === 'number' ? s.glowIntensity : 1.0,
    showClock: s.showClockInIdle !== false,
    alwaysOnTop: s.alwaysOnTop !== false,
  };
  return {
    ...DEFAULT_DOCK,
    ...s,
    idleProfile: { ...fallbackIdle, ...(s.idleProfile ?? {}) },
    workingProfile: { ...DEFAULT_WORKING_PROFILE, ...fallbackIdle, showClock: s.workingProfile?.showClock ?? false, ...(s.workingProfile ?? {}) },
  };
}

export function mergeDockPatches(base: DockSettingsPatch, next: DockSettingsPatch): DockSettingsPatch {
  return {
    ...base,
    ...next,
    ...(base.idleProfile || next.idleProfile
      ? { idleProfile: { ...(base.idleProfile ?? {}), ...(next.idleProfile ?? {}) } }
      : {}),
    ...(base.workingProfile || next.workingProfile
      ? { workingProfile: { ...(base.workingProfile ?? {}), ...(next.workingProfile ?? {}) } }
      : {}),
  };
}
