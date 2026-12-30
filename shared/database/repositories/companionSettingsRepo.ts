import type { DatabaseSync } from 'node:sqlite';

export interface DockProfileSettings {
  scale: number; mascotScale: number; opacity: number; glowIntensity: number;
  showClock: boolean; alwaysOnTop: boolean; autoHide: boolean; animationsEnabled: boolean;
}
export interface CompanionSettings {
  dockVisible: boolean; dockPinned: boolean; autoHide: boolean; minimizeToTray: boolean;
  notificationsEnabled: boolean; notifyOnCompleted: boolean; notifyOnFailed: boolean; notifyOnCancelled: boolean;
  soundEnabled: boolean; soundVolume: number; completionSound: 'nexus-chime' | 'soft-pulse' | 'crisp-bell';
  failureSound: 'soft-alert' | 'muted'; animationsEnabled: boolean; startWithWindows: boolean; autoReconnect: boolean;
  scale: number; mascotScale: number; opacity: number; glowIntensity: number; showClockInIdle: boolean; alwaysOnTop: boolean;
  overlayEnabled: boolean; overlayBorderEnabled: boolean; overlayCursorEnabled: boolean; overlayClickEffectsEnabled: boolean;
  overlayStatusPanelEnabled: boolean; overlayTrailIntensity: number; overlayOpacity: number;
  idleProfile: DockProfileSettings; workingProfile: DockProfileSettings;
}

const DEFAULT_IDLE_PROFILE: DockProfileSettings = { scale: 1, mascotScale: 1, opacity: 0.94, glowIntensity: 1, showClock: true, alwaysOnTop: true, autoHide: false, animationsEnabled: true };
const DEFAULT_WORKING_PROFILE: DockProfileSettings = { ...DEFAULT_IDLE_PROFILE, showClock: false };
export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  dockVisible: true, dockPinned: true, autoHide: false, minimizeToTray: true, notificationsEnabled: true,
  notifyOnCompleted: true, notifyOnFailed: true, notifyOnCancelled: true, soundEnabled: true, soundVolume: 0.55,
  completionSound: 'nexus-chime', failureSound: 'soft-alert', animationsEnabled: true, startWithWindows: false,
  autoReconnect: true, scale: 1, mascotScale: 1, opacity: 0.94, glowIntensity: 1, showClockInIdle: true,
  alwaysOnTop: true, overlayEnabled: true, overlayBorderEnabled: true, overlayCursorEnabled: true,
  overlayClickEffectsEnabled: true, overlayStatusPanelEnabled: true, overlayTrailIntensity: 0.6, overlayOpacity: 0.92,
  idleProfile: { ...DEFAULT_IDLE_PROFILE }, workingProfile: { ...DEFAULT_WORKING_PROFILE },
};

function parseSettings(raw: string): Partial<CompanionSettings> {
  try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Partial<CompanionSettings> : {}; }
  catch { return {}; }
}
function clampProfile(raw: Partial<DockProfileSettings>, fallback: DockProfileSettings): DockProfileSettings {
  const num = (value: unknown, min: number, max: number, def: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : def;
  return {
    scale: num(raw.scale, 0.8, 2, fallback.scale), mascotScale: num(raw.mascotScale, 0.8, 1.8, fallback.mascotScale),
    opacity: num(raw.opacity, 0.6, 1, fallback.opacity), glowIntensity: num(raw.glowIntensity, 0.5, 1.8, fallback.glowIntensity),
    showClock: typeof raw.showClock === 'boolean' ? raw.showClock : fallback.showClock,
    alwaysOnTop: typeof raw.alwaysOnTop === 'boolean' ? raw.alwaysOnTop : fallback.alwaysOnTop,
    autoHide: typeof raw.autoHide === 'boolean' ? raw.autoHide : fallback.autoHide,
    animationsEnabled: typeof raw.animationsEnabled === 'boolean' ? raw.animationsEnabled : fallback.animationsEnabled,
  };
}
function profileFromFlat(settings: Partial<CompanionSettings>, showClock: boolean): DockProfileSettings {
  return clampProfile({ scale: settings.scale, mascotScale: settings.mascotScale, opacity: settings.opacity, glowIntensity: settings.glowIntensity,
    showClock: typeof settings.showClockInIdle === 'boolean' ? settings.showClockInIdle : showClock,
    alwaysOnTop: typeof settings.alwaysOnTop === 'boolean' ? settings.alwaysOnTop : settings.dockPinned,
    autoHide: settings.autoHide, animationsEnabled: settings.animationsEnabled }, { ...DEFAULT_IDLE_PROFILE, showClock });
}

export class SqliteCompanionSettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(): CompanionSettings {
    const row = this.db.prepare('SELECT settings_json FROM companion_settings WHERE id = 1').get() as { settings_json: string } | undefined;
    if (!row) return { ...DEFAULT_COMPANION_SETTINGS, idleProfile: { ...DEFAULT_IDLE_PROFILE }, workingProfile: { ...DEFAULT_WORKING_PROFILE } };
    const parsed = parseSettings(row.settings_json), idle = profileFromFlat(parsed, true), working = profileFromFlat(parsed, false);
    return { ...DEFAULT_COMPANION_SETTINGS, ...parsed, idleProfile: parsed.idleProfile ? clampProfile(parsed.idleProfile, idle) : idle,
      workingProfile: parsed.workingProfile ? clampProfile(parsed.workingProfile, working) : working };
  }

  update(patch: Partial<CompanionSettings>): CompanionSettings {
    const current = this.get(), { idleProfile, workingProfile, ...flatPatch } = patch;
    const next: CompanionSettings = { ...current, ...flatPatch,
      idleProfile: idleProfile ? clampProfile(idleProfile, current.idleProfile) : { ...current.idleProfile },
      workingProfile: workingProfile ? clampProfile(workingProfile, current.workingProfile) : { ...current.workingProfile } };
    next.soundVolume = Math.min(1, Math.max(0, Number(next.soundVolume) || 0));
    next.scale = Math.min(2, Math.max(0.8, Number(next.scale) || 1));
    next.mascotScale = Math.min(1.8, Math.max(0.8, Number(next.mascotScale) || 1));
    next.opacity = Math.min(1, Math.max(0.6, Number(next.opacity) || 0.94));
    next.glowIntensity = Math.min(1.8, Math.max(0.5, Number(next.glowIntensity) || 1));
    next.showClockInIdle = next.showClockInIdle !== false;
    next.overlayEnabled = next.overlayEnabled !== false; next.overlayBorderEnabled = next.overlayBorderEnabled !== false;
    next.overlayCursorEnabled = next.overlayCursorEnabled !== false; next.overlayClickEffectsEnabled = next.overlayClickEffectsEnabled !== false;
    next.overlayStatusPanelEnabled = next.overlayStatusPanelEnabled !== false;
    next.overlayTrailIntensity = Math.min(1, Math.max(0, Number.isFinite(Number(next.overlayTrailIntensity)) ? Number(next.overlayTrailIntensity) : 0.6));
    next.overlayOpacity = Math.min(1, Math.max(0.2, Number.isFinite(Number(next.overlayOpacity)) ? Number(next.overlayOpacity) : 0.92));
    if (typeof flatPatch.alwaysOnTop === 'boolean') next.dockPinned = flatPatch.alwaysOnTop;
    else if (typeof flatPatch.dockPinned === 'boolean') next.alwaysOnTop = flatPatch.dockPinned;
    this.db.prepare(`INSERT INTO companion_settings (id, settings_json, updated_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`)
      .run(JSON.stringify(next), new Date().toISOString());
    return next;
  }
}


