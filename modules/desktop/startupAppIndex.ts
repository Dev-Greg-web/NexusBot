import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export interface IndexedApp {
  name: string;
  normalized: string;
  target: string;
  source: 'alias' | 'start_menu';
}

interface KoffiShellBinding {
  ShellExecuteW: (
    hwnd: unknown,
    op: string | null,
    file: string,
    params: string | null,
    dir: string | null,
    showCmd: number,
  ) => number | bigint;
}

const require = createRequire(import.meta.url);

let cachedApps: IndexedApp[] = [];
let scanPromise: Promise<IndexedApp[]> | null = null;
let shellBinding: KoffiShellBinding | null = null;

export function normalizeAppKey(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/\.(lnk|exe|cmd|bat)$/i, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const BUILTIN_ALIASES: Array<{ names: string[]; display: string; target: string }> = [
  { names: ['davinci resolve', 'davinci', 'resolve'], display: 'DaVinci Resolve', target: 'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe' },
  { names: ['obsidian'], display: 'Obsidian', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'obsidian', 'Obsidian.exe') },
  { names: ['vs code', 'vscode', 'visual studio code', 'code'], display: 'VS Code', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe') },
  { names: ['antigravity'], display: 'Antigravity', target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity', 'Antigravity.exe') },
  { names: ['chrome', 'google chrome', 'przegladarka'], display: 'Google Chrome', target: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { names: ['notatnik', 'notepad'], display: 'Notatnik', target: 'notepad.exe' },
  { names: ['kalkulator', 'calc', 'calculator'], display: 'Kalkulator', target: 'calc.exe' },
  { names: ['eksplorator', 'explorer', 'pliki'], display: 'Eksplorator plików', target: 'explorer.exe' },
  { names: ['terminal', 'wt'], display: 'Windows Terminal', target: 'wt.exe' },
];

const BUILTIN_ALIAS_MAP = new Map<string, string>();
for (const entry of BUILTIN_ALIASES) {
  for (const name of entry.names) {
    BUILTIN_ALIAS_MAP.set(normalizeAppKey(name), entry.target);
  }
}

async function scanDirRecursive(dir: string, out: IndexedApp[], depth = 0): Promise<void> {
  if (depth > 4 || !existsSync(dir)) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await scanDirRecursive(fullPath, out, depth + 1);
      continue;
    }
    if (!/\.(lnk|exe)$/i.test(entry.name)) continue;
    const baseName = entry.name.replace(/\.(lnk|exe)$/i, '').trim();
    if (/uninstall|odinstaluj|help|readme|manual|update|updater/i.test(baseName)) continue;
    const normalized = normalizeAppKey(baseName);
    if (!normalized) continue;
    out.push({ name: baseName, normalized, target: fullPath, source: 'start_menu' });
  }
}

export function startStartupAppIndexScan(): void {
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) return;
  if (scanPromise) return;
  scanPromise = refreshStartupAppIndex().catch(() => []);
}

export async function refreshStartupAppIndex(): Promise<IndexedApp[]> {
  if (process.platform !== 'win32' || getRuntimeConfig().isCloud) {
    cachedApps = [];
    return cachedApps;
  }
  const found: IndexedApp[] = [];
  const seen = new Set<string>();

  for (const alias of BUILTIN_ALIASES) {
    const isSystemBin = !alias.target.includes('\\');
    if (isSystemBin || existsSync(alias.target)) {
      const normalized = normalizeAppKey(alias.display);
      seen.add(normalized);
      found.push({ name: alias.display, normalized, target: alias.target, source: 'alias' });
    }
  }

  const dirs = [
    path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const scanned: IndexedApp[] = [];
  for (const dir of dirs) {
    await scanDirRecursive(dir, scanned, 0);
  }
  for (const item of scanned) {
    if (seen.has(item.normalized)) continue;
    seen.add(item.normalized);
    found.push(item);
  }
  found.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  cachedApps = found;
  return cachedApps;
}

export function listIndexedApps(): IndexedApp[] {
  if (cachedApps.length === 0 && process.platform === 'win32' && !getRuntimeConfig().isCloud) {
    startStartupAppIndexScan();
    return BUILTIN_ALIASES.filter((a) => !a.target.includes('\\') || existsSync(a.target)).map((a) => ({
      name: a.display,
      normalized: normalizeAppKey(a.display),
      target: a.target,
      source: 'alias' as const,
    }));
  }
  return cachedApps;
}

export function findInstalledApp(query: string): IndexedApp | null {
  const norm = normalizeAppKey(query);
  if (!norm) return null;

  const aliasTarget = BUILTIN_ALIAS_MAP.get(norm);
  if (aliasTarget && (!aliasTarget.includes('\\') || existsSync(aliasTarget))) {
    return { name: query.trim(), normalized: norm, target: aliasTarget, source: 'alias' };
  }

  const apps = listIndexedApps();
  const exact = apps.find((a) => a.normalized === norm);
  if (exact) return exact;

  const startsWith = apps.find((a) => a.normalized.startsWith(norm) || norm.startsWith(a.normalized));
  if (startsWith) return startsWith;

  const contains = apps.find((a) => a.normalized.includes(norm));
  if (contains) return contains;

  for (const [aliasKey, target] of BUILTIN_ALIAS_MAP.entries()) {
    if ((norm.includes(aliasKey) || aliasKey.includes(norm)) && (!target.includes('\\') || existsSync(target))) {
      return { name: aliasKey, normalized: aliasKey, target, source: 'alias' };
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

export function launchAppFast(queryOrPath: string): { ok: boolean; target?: string; name?: string; summary: string; error?: string; durationMs: number } {
  const started = performance.now();
  if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
    return {
      ok: false,
      summary: 'Uruchamianie lokalnych aplikacji jest niedostępne w trybie chmurowym.',
      error: 'unavailable_in_cloud',
      durationMs: Math.round(performance.now() - started),
    };
  }
  killSwitch.assertAuthorized();

  const raw = queryOrPath.trim().replace(/^["']|["']$/g, '');
  if (!raw) {
    return { ok: false, summary: 'Nie podano nazwy ani ścieżki aplikacji.', error: 'empty_app', durationMs: Math.round(performance.now() - started) };
  }

  let target = raw;
  let displayName = path.basename(raw).replace(/\.(lnk|exe)$/i, '');
  if (!existsSync(raw)) {
    const match = findInstalledApp(raw);
    if (!match) {
      return {
        ok: false,
        summary: `Nie znalazłem aplikacji „${raw}” w indeksie Menu Start.`,
        error: 'app_not_found',
        durationMs: Math.round(performance.now() - started),
      };
    }
    target = match.target;
    displayName = match.name;
  }

  try {
    if (/\.lnk$/i.test(target)) {
      const binding = getShellBinding();
      if (binding) {
        const ret = Number(binding.ShellExecuteW(null, 'open', target, null, path.dirname(target), 1));
        if (ret > 32) {
          return {
            ok: true,
            target,
            name: displayName,
            summary: `Otwarto ${displayName}.`,
            durationMs: Math.round(performance.now() - started),
          };
        }
      }
      const child = spawn('cmd.exe', ['/d', '/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    } else {
      const child = spawn(target, [], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.unref();
    }
    return {
      ok: true,
      target,
      name: displayName,
      summary: `Otwarto ${displayName}.`,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    return {
      ok: false,
      target,
      name: displayName,
      summary: `Nie udało się uruchomić ${displayName}.`,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - started),
    };
  }
}

startStartupAppIndexScan();
