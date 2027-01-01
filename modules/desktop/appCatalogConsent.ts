import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface AppCatalogSettings {
  consentGranted: boolean;
  disabledAppIds: string[];
  aliases: Record<string, string[]>;
  lastScannedAt: string | null;
}

export const DEFAULT_APP_CATALOG_SETTINGS: AppCatalogSettings = {
  consentGranted: false,
  disabledAppIds: [],
  aliases: {},
  lastScannedAt: null,
};

let settingsPathOverride: string | null = null;
let cachePathOverride: string | null = null;

export function setAppCatalogPathsForTests(settingsPath: string | null, cachePath: string | null): void {
  settingsPathOverride = settingsPath;
  cachePathOverride = cachePath;
}

export function getAppCatalogSettingsPath(): string {
  return settingsPathOverride ?? path.resolve(process.cwd(), 'data', 'app-catalog-settings.json');
}

export function getAppCatalogCachePath(): string {
  return cachePathOverride ?? path.resolve(process.cwd(), 'data', 'app-catalog-cache.json');
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

function normalizeAliases(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const id = key.trim();
    if (!id) continue;
    if (Array.isArray(val)) {
      const cleaned = val.map((v) => String(v).trim()).filter(Boolean);
      if (cleaned.length > 0) out[id] = [...new Set(cleaned)];
    } else if (typeof val === 'string' && val.trim()) {
      out[id] = [...new Set(val.split(',').map((s) => s.trim()).filter(Boolean))];
    }
  }
  return out;
}

export function loadAppCatalogSettings(): AppCatalogSettings {
  const filePath = getAppCatalogSettingsPath();
  if (!existsSync(filePath)) {
    return { consentGranted: false, disabledAppIds: [], aliases: {}, lastScannedAt: null };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AppCatalogSettings>;
    return {
      consentGranted: raw.consentGranted === true,
      disabledAppIds: Array.isArray(raw.disabledAppIds)
        ? [...new Set(raw.disabledAppIds.map((v) => String(v).trim()).filter(Boolean))]
        : [],
      aliases: normalizeAliases(raw.aliases),
      lastScannedAt: typeof raw.lastScannedAt === 'string' ? raw.lastScannedAt : null,
    };
  } catch {
    return { consentGranted: false, disabledAppIds: [], aliases: {}, lastScannedAt: null };
  }
}

export function saveAppCatalogSettings(next: AppCatalogSettings): AppCatalogSettings {
  const sanitized: AppCatalogSettings = {
    consentGranted: next.consentGranted === true,
    disabledAppIds: [...new Set((next.disabledAppIds ?? []).map((v) => String(v).trim()).filter(Boolean))],
    aliases: normalizeAliases(next.aliases),
    lastScannedAt: typeof next.lastScannedAt === 'string' ? next.lastScannedAt : null,
  };
  atomicWriteJson(getAppCatalogSettingsPath(), sanitized);
  return sanitized;
}

export function updateAppCatalogSettings(
  patch: Partial<AppCatalogSettings>,
): AppCatalogSettings {
  const current = loadAppCatalogSettings();
  return saveAppCatalogSettings({
    consentGranted: patch.consentGranted ?? current.consentGranted,
    disabledAppIds: patch.disabledAppIds ?? current.disabledAppIds,
    aliases: patch.aliases ?? current.aliases,
    lastScannedAt: patch.lastScannedAt !== undefined ? patch.lastScannedAt : current.lastScannedAt,
  });
}

export function setAppDisabled(appId: string, disabled: boolean): AppCatalogSettings {
  const current = loadAppCatalogSettings();
  const set = new Set(current.disabledAppIds);
  if (disabled) set.add(appId);
  else set.delete(appId);
  return saveAppCatalogSettings({ ...current, disabledAppIds: [...set] });
}

export function setAppAliases(appId: string, aliases: string[]): AppCatalogSettings {
  const current = loadAppCatalogSettings();
  const cleaned = [...new Set(aliases.map((a) => a.trim()).filter(Boolean))];
  const nextAliases = { ...current.aliases };
  if (cleaned.length > 0) nextAliases[appId] = cleaned;
  else delete nextAliases[appId];
  return saveAppCatalogSettings({ ...current, aliases: nextAliases });
}

export function writeAppCatalogCache(payload: unknown): void {
  atomicWriteJson(getAppCatalogCachePath(), payload);
}

export function readAppCatalogCache<T>(): T | null {
  const filePath = getAppCatalogCachePath();
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function revokeConsentAndClearCatalog(): AppCatalogSettings {
  const cachePath = getAppCatalogCachePath();
  if (existsSync(cachePath)) {
    try {
      rmSync(cachePath, { force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
  return saveAppCatalogSettings({
    consentGranted: false,
    disabledAppIds: [],
    aliases: {},
    lastScannedAt: null,
  });
}
