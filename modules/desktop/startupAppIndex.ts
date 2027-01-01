import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  loadAppCatalogSettings,
  readAppCatalogCache,
  revokeConsentAndClearCatalog,
  updateAppCatalogSettings,
  writeAppCatalogCache,
} from './appCatalogConsent.ts';
import {
  makeAppId,
  normalizeAppKey,
  performFullWindowsAppScan,
  type AppSource,
  type CatalogAppRecord,
  type ScanCountsBySource,
} from './appCatalogScanner.ts';

export { normalizeAppKey, type AppSource, type CatalogAppRecord, type ScanCountsBySource };

export interface IndexedApp extends CatalogAppRecord {
  enabled: boolean;
  customAliases: string[];
}

interface CatalogCachePayload {
  scannedAt: string;
  apps: CatalogAppRecord[];
  countsBySource: ScanCountsBySource;
}

export const APP_ACTION_TEMPLATE_COUNT = 8; // open, open_new, close, restart, check_running, focus, minimize, maximize
export const FIXED_OFFLINE_COMMAND_COUNT = 112; // Cat 2-10: windows, desktops, system, settings, status, files, browser, media, clipboard, utility, nexus

export function computeOfflineCommandCount(activeAppCount: number): number {
  return Math.max(0, activeAppCount) * APP_ACTION_TEMPLATE_COUNT + FIXED_OFFLINE_COMMAND_COUNT;
}

interface KoffiShellBinding {
  ShellExecuteW: (
    hwnd: unknown, op: string | null, file: string,
    params: string | null, dir: string | null, showCmd: number,
  ) => number | bigint;
}

const require = createRequire(import.meta.url);
let cachedApps: CatalogAppRecord[] = [];
let cachedCounts: ScanCountsBySource = { alias: 0, start_menu: 0, desktop: 0, registry: 0, uwp: 0 };
let cacheLoaded = false;
let shellBinding: KoffiShellBinding | null = null;

const BUILTIN_ALIASES: Array<{ names: string[]; display: string; target: string }> = [
  { names: ['davinci resolve', 'davinci', 'resolve'], display: 'DaVinci Resolve', target: 'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe' },
  { names: ['obsidian', 'obsidiana'], display: 'Obsidian', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'obsidian', 'Obsidian.exe') },
  { names: ['discord', 'discorda'], display: 'Discord', target: path.join(process.env.LOCALAPPDATA || '', 'Discord', 'Update.exe') },
  { names: ['vs code', 'vscode', 'visual studio code', 'code', 'vsc'], display: 'VS Code', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe') },
  { names: ['antigravity'], display: 'Antigravity', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity', 'Antigravity.exe') },
  { names: ['chrome', 'google chrome', 'przegladarka', 'przegladarke'], display: 'Google Chrome', target: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { names: ['notatnik', 'notatnika', 'notepad'], display: 'Notatnik', target: 'notepad.exe' },
  { names: ['kalkulator', 'calc', 'calculator'], display: 'Kalkulator', target: 'calc.exe' },
  { names: ['eksplorator', 'explorer', 'pliki'], display: 'Eksplorator plików', target: 'explorer.exe' },
  { names: ['terminal', 'wt'], display: 'Windows Terminal', target: 'wt.exe' },
];

const BUILTIN_ALIAS_MAP = new Map<string, { display: string; target: string }>();
for (const entry of BUILTIN_ALIASES) {
  for (const name of entry.names) {
    BUILTIN_ALIAS_MAP.set(normalizeAppKey(name), { display: entry.display, target: entry.target });
  }
}

function getBuiltinAliasRecords(): CatalogAppRecord[] {
  return BUILTIN_ALIASES
    .filter((a) => !a.target.includes('\\') || existsSync(a.target))
    .map((a) => {
      const normalized = normalizeAppKey(a.display);
      return {
        id: makeAppId('alias', normalized),
        name: a.display,
        normalized,
        target: a.target,
        source: 'alias' as const,
        launchKind: a.target.includes('\\') ? 'path' as const : 'shell' as const,
      };
    });
}

function ensureCacheLoaded(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  const settings = loadAppCatalogSettings();
  if (!settings.consentGranted) {
    cachedApps = [];
    return;
  }
  const cache = readAppCatalogCache<CatalogCachePayload>();
  if (cache && Array.isArray(cache.apps)) {
    cachedApps = cache.apps;
    if (cache.countsBySource) cachedCounts = cache.countsBySource;
  }
}

export function resetStartupAppCacheForTests(): void {
  cachedApps = [];
  cachedCounts = { alias: 0, start_menu: 0, desktop: 0, registry: 0, uwp: 0 };
  cacheLoaded = false;
}

export function clearCatalogMemoryAndConsent() {
  resetStartupAppCacheForTests();
  return revokeConsentAndClearCatalog();
}

export function startStartupAppIndexScan(): void {
  // Zero full scan without explicit user consent. Load cache into RAM if already granted.
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) return;
  ensureCacheLoaded();
}

export async function refreshStartupAppIndex(options?: { grantConsent?: boolean }): Promise<IndexedApp[]> {
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) {
    throw Object.assign(new Error('unavailable_in_cloud'), { code: 'unavailable_in_cloud' });
  }
  const settings = options?.grantConsent
    ? updateAppCatalogSettings({ consentGranted: true })
    : loadAppCatalogSettings();
  if (!settings.consentGranted) {
    throw Object.assign(new Error('CONSENT_REQUIRED'), { code: 'CONSENT_REQUIRED' });
  }

  const { apps, countsBySource } = await performFullWindowsAppScan(getBuiltinAliasRecords());
  const scannedAt = new Date().toISOString();
  writeAppCatalogCache({ scannedAt, apps, countsBySource } satisfies CatalogCachePayload);
  updateAppCatalogSettings({ lastScannedAt: scannedAt });

  cachedApps = apps;
  cachedCounts = countsBySource;
  cacheLoaded = true;
  return listIndexedApps();
}

export function getCatalogStats(): {
  consentGranted: boolean;
  lastScannedAt: string | null;
  totalApps: number;
  activeApps: number;
  offlineCommandsCount: number;
  countsBySource: ScanCountsBySource;
} {
  ensureCacheLoaded();
  const settings = loadAppCatalogSettings();
  const apps = listIndexedApps();
  const activeApps = apps.filter((a) => a.enabled).length;
  return {
    consentGranted: settings.consentGranted,
    lastScannedAt: settings.lastScannedAt,
    totalApps: apps.length,
    activeApps,
    offlineCommandsCount: computeOfflineCommandCount(activeApps),
    countsBySource: cachedCounts,
  };
}

export function listIndexedApps(): IndexedApp[] {
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) return [];
  ensureCacheLoaded();
  const settings = loadAppCatalogSettings();
  const disabled = new Set(settings.disabledAppIds);
  const base = cachedApps.length > 0 ? cachedApps : getBuiltinAliasRecords();
  return base.map((a) => ({
    ...a,
    enabled: !disabled.has(a.id),
    customAliases: settings.aliases[a.id] ?? [],
  }));
}

export function findInstalledApp(query: string): IndexedApp | null {
  const norm = normalizeAppKey(query);
  if (!norm) return null;

  const apps = listIndexedApps();
  // 1. Custom user aliases (respects disabled flag)
  const byAlias = apps.find((a) => a.enabled && a.customAliases.some((al) => normalizeAppKey(al) === norm));
  if (byAlias) return byAlias;

  // 2. Builtin alias map
  const aliasEntry = BUILTIN_ALIAS_MAP.get(norm);
  if (aliasEntry && (!aliasEntry.target.includes('\\') || existsSync(aliasEntry.target))) {
    const id = makeAppId('alias', normalizeAppKey(aliasEntry.display));
    const existing = apps.find((a) => a.id === id);
    if (existing && !existing.enabled) return null;
    return existing ?? { id, name: aliasEntry.display, normalized: normalizeAppKey(aliasEntry.display), target: aliasEntry.target, source: 'alias', launchKind: aliasEntry.target.includes('\\') ? 'path' : 'shell', enabled: true, customAliases: [] };
  }

  const enabledApps = apps.filter((a) => a.enabled);
  const exact = enabledApps.find((a) => a.normalized === norm);
  if (exact) return exact;
  const startsWith = enabledApps.find((a) => a.normalized.startsWith(norm) || norm.startsWith(a.normalized));
  if (startsWith) return startsWith;
  const contains = enabledApps.find((a) => a.normalized.includes(norm));
  if (contains) return contains;

  for (const [aliasKey, entry] of BUILTIN_ALIAS_MAP.entries()) {
    if ((norm.includes(aliasKey) || aliasKey.includes(norm)) && (!entry.target.includes('\\') || existsSync(entry.target))) {
      const id = makeAppId('alias', normalizeAppKey(entry.display));
      const existing = apps.find((a) => a.id === id);
      if (existing && !existing.enabled) continue;
      return existing ?? { id, name: entry.display, normalized: normalizeAppKey(entry.display), target: entry.target, source: 'alias', launchKind: entry.target.includes('\\') ? 'path' : 'shell', enabled: true, customAliases: [] };
    }
  }
  return null;
}

function getShellBinding(): KoffiShellBinding | null {
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) return null;
  if (shellBinding) return shellBinding;
  try {
    const koffi = require('koffi');
    const shell32 = koffi.load('shell32.dll');
    shellBinding = {
      ShellExecuteW: shell32.func('intptr_t __stdcall ShellExecuteW(void *hwnd, str16 op, str16 file, str16 params, str16 dir, int showCmd)'),
    };
    return shellBinding;
  } catch {
    return null;
  }
}

export function launchAppFast(queryOrPath: string): {
  ok: boolean; target?: string; name?: string; summary: string; error?: string; durationMs: number;
} {
  const started = performance.now();
  if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
    return { ok: false, summary: 'Błąd: uruchamianie aplikacji niedostępne w trybie chmurowym.', error: 'unavailable_in_cloud', durationMs: Math.round(performance.now() - started) };
  }
  killSwitch.assertAuthorized();

  const raw = queryOrPath.trim().replace(/^["']|["']$/g, '');
  if (!raw) {
    return { ok: false, summary: 'Błąd: nie podano nazwy aplikacji.', error: 'APP_NOT_FOUND', durationMs: Math.round(performance.now() - started) };
  }

  let target = raw;
  let displayName = path.basename(raw).replace(/\.(lnk|exe)$/i, '');
  let launchKind: CatalogAppRecord['launchKind'] = 'path';

  if (!existsSync(raw) && !raw.startsWith('shell:AppsFolder\\')) {
    const match = findInstalledApp(raw);
    if (!match) {
      return { ok: false, summary: `Błąd: nie znalazłem aplikacji „${raw}”.`, error: 'APP_NOT_FOUND', durationMs: Math.round(performance.now() - started) };
    }
    target = match.target;
    displayName = match.name;
    launchKind = match.launchKind;
  } else if (raw.startsWith('shell:AppsFolder\\')) {
    launchKind = 'uwp';
  }

  try {
    if (launchKind === 'uwp' || target.startsWith('shell:AppsFolder\\')) {
      const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.unref();
    } else if (/\.lnk$/i.test(target)) {
      const binding = getShellBinding();
      if (binding) {
        const ret = Number(binding.ShellExecuteW(null, 'open', target, null, path.dirname(target), 1));
        if (ret > 32) return { ok: true, target, name: displayName, summary: 'Gotowe.', durationMs: Math.round(performance.now() - started) };
      }
      const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.unref();
    } else {
      const child = spawn(target, [], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.unref();
    }
    return { ok: true, target, name: displayName, summary: 'Gotowe.', durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      ok: false, target, name: displayName,
      summary: `Błąd: nie udało się uruchomić ${displayName}.`,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - started),
    };
  }
}

startStartupAppIndexScan();
