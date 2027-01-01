import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { normalizeAppKey } from './startupAppIndex.ts';
import { getProcessNameForHwnd, matchWindowFromList } from './win32ProcessHelper.ts';

export interface VisibleWindowInfo {
  hwnd: unknown;
  title: string;
  processName?: string;
}

export interface Win32ActionResult {
  ok: boolean;
  summary: string;
  title?: string;
  durationMs: number;
  error?: string;
  errorCode?: string;
}

const PROTECTED_PROCESS_KEYWORDS = [
  'explorer', 'csrss', 'winlogon', 'services', 'lsass', 'system',
  'electron', 'node', 'nexus', 'eksplorator plikow', 'program manager',
];

export function isProtectedProcessOrTitle(queryOrTitle: string): boolean {
  const norm = normalizeAppKey(queryOrTitle);
  if (!norm) return false;
  return PROTECTED_PROCESS_KEYWORDS.some((kw) => norm === kw || norm.startsWith(`${kw} `) || norm.endsWith(` ${kw}`));
}

export interface FolderStructureResult {
  ok: boolean;
  rootDir?: string;
  createdDirs: string[];
  summary: string;
  durationMs: number;
  error?: string;
}

interface KoffiUser32 {
  koffi: {
    proto: (def: string) => unknown;
    pointer: (t: unknown) => unknown;
    register: (cb: unknown, type: unknown) => unknown;
    unregister: (ptr: unknown) => void;
  };
  EnumWindows: (cb: unknown, lParam: number) => boolean;
  IsWindowVisible: (hwnd: unknown) => boolean;
  GetWindowTextLengthW: (hwnd: unknown) => number;
  GetWindowTextW: (hwnd: unknown, buf: Buffer, maxCount: number) => number;
  ShowWindow: (hwnd: unknown, cmdShow: number) => boolean;
  SetForegroundWindow: (hwnd: unknown) => boolean;
  PostMessageW: (hwnd: unknown, msg: number, wParam: number, lParam: number) => boolean;
  EnumWindowsProc: unknown;
}

const SW_MINIMIZE = 6;
const SW_RESTORE = 9;
const WM_CLOSE = 0x0010;

const require = createRequire(import.meta.url);
let user32Cache: KoffiUser32 | null = null;

export function isWin32DirectAvailable(): boolean {
  return process.platform === 'win32' && !getRuntimeConfig().isCloud;
}

function getUser32(): KoffiUser32 | null {
  if (!isWin32DirectAvailable()) return null;
  if (user32Cache) return user32Cache;
  const koffi = require('koffi');
  const lib = koffi.load('user32.dll');
  const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)');
  user32Cache = {
    koffi,
    EnumWindowsProc,
    EnumWindows: lib.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)'),
    IsWindowVisible: lib.func('bool __stdcall IsWindowVisible(void *hwnd)'),
    GetWindowTextLengthW: lib.func('int __stdcall GetWindowTextLengthW(void *hwnd)'),
    GetWindowTextW: lib.func('int __stdcall GetWindowTextW(void *hwnd, uint16_t *lpString, int nMaxCount)'),
    ShowWindow: lib.func('bool __stdcall ShowWindow(void *hwnd, int nCmdShow)'),
    SetForegroundWindow: lib.func('bool __stdcall SetForegroundWindow(void *hwnd)'),
    PostMessageW: lib.func('bool __stdcall PostMessageW(void *hwnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam)'),
  };
  return user32Cache;
}

function assertLocalWin32(): KoffiUser32 {
  if (!isWin32DirectAvailable()) {
    throw Object.assign(new Error('unavailable_in_cloud'), { code: 'unavailable_in_cloud' });
  }
  killSwitch.assertAuthorized();
  const u32 = getUser32();
  if (!u32) throw new Error('Nie udało się załadować user32.dll przez koffi.');
  return u32;
}

export function listVisibleWindowsFast(): { windows: VisibleWindowInfo[]; durationMs: number } {
  const started = performance.now();
  if (!isWin32DirectAvailable()) {
    return { windows: [], durationMs: Math.round(performance.now() - started) };
  }
  const u32 = getUser32();
  if (!u32) return { windows: [], durationMs: Math.round(performance.now() - started) };

  const windows: VisibleWindowInfo[] = [];
  const cb = u32.koffi.register((hwnd: unknown) => {
    try {
      if (!u32.IsWindowVisible(hwnd)) return true;
      const len = u32.GetWindowTextLengthW(hwnd);
      if (len <= 0 || len > 512) return true;
      const buf = Buffer.alloc((len + 2) * 2);
      const copied = u32.GetWindowTextW(hwnd, buf, len + 1);
      if (copied > 0) {
        const title = buf.subarray(0, copied * 2).toString('utf16le').trim();
        if (title) windows.push({ hwnd, title, processName: getProcessNameForHwnd(hwnd) });
      }
    } catch {
      // Skip unreadable window handle
    }
    return true;
  }, u32.koffi.pointer(u32.EnumWindowsProc));

  try {
    u32.EnumWindows(cb, 0);
  } finally {
    u32.koffi.unregister(cb);
  }
  return { windows, durationMs: Math.round(performance.now() - started) };
}

export function findMatchingWindow(query: string, excludeHwnd?: unknown): VisibleWindowInfo | null {
  const { windows } = listVisibleWindowsFast();
  return matchWindowFromList(windows, query, excludeHwnd);
}

export function focusWindowFast(query: string): Win32ActionResult {
  const started = performance.now();
  try {
    const u32 = assertLocalWin32();
    const target = findMatchingWindow(query);
    if (!target) {
      return { ok: false, summary: `Błąd: nie znalazłem otwartego okna „${query}”.`, error: 'WINDOW_NOT_FOUND', errorCode: 'WINDOW_NOT_FOUND', durationMs: Math.round(performance.now() - started) };
    }
    u32.ShowWindow(target.hwnd, SW_RESTORE);
    u32.SetForegroundWindow(target.hwnd);
    return { ok: true, title: target.title, summary: 'Gotowe.', durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    return { ok: false, summary: code === 'unavailable_in_cloud' ? 'Błąd: sterowanie oknami niedostępne w trybie chmurowym.' : `Błąd: nie udało się przełączyć na ${query}.`, error: code ?? String(err), errorCode: code === 'unavailable_in_cloud' ? 'CLOUD_UNAVAILABLE' : 'ACTION_FAILED', durationMs: Math.round(performance.now() - started) };
  }
}

export function minimizeWindowFast(query: string): Win32ActionResult {
  const started = performance.now();
  try {
    const u32 = assertLocalWin32();
    const target = findMatchingWindow(query);
    if (!target) {
      return { ok: false, summary: `Błąd: nie znalazłem otwartego okna „${query}”.`, error: 'WINDOW_NOT_FOUND', errorCode: 'WINDOW_NOT_FOUND', durationMs: Math.round(performance.now() - started) };
    }
    u32.ShowWindow(target.hwnd, SW_MINIMIZE);
    return { ok: true, title: target.title, summary: 'Gotowe.', durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    return { ok: false, summary: code === 'unavailable_in_cloud' ? 'Błąd: minimalizacja okien niedostępna w trybie chmurowym.' : `Błąd: nie udało się zminimalizować ${query}.`, error: code ?? String(err), errorCode: code === 'unavailable_in_cloud' ? 'CLOUD_UNAVAILABLE' : 'ACTION_FAILED', durationMs: Math.round(performance.now() - started) };
  }
}

export function closeWindowGracefullyFast(query: string): Win32ActionResult {
  const started = performance.now();
  if (isProtectedProcessOrTitle(query)) {
    return { ok: false, summary: `Błąd: proces „${query}” jest chroniony i nie może zostać zamknięty.`, error: 'PROTECTED_PROCESS', errorCode: 'PROTECTED_PROCESS', durationMs: Math.round(performance.now() - started) };
  }
  try {
    const u32 = assertLocalWin32();
    const target = findMatchingWindow(query);
    if (!target) {
      return { ok: false, summary: `Błąd: nie znalazłem otwartego okna „${query}”.`, error: 'WINDOW_NOT_FOUND', errorCode: 'WINDOW_NOT_FOUND', durationMs: Math.round(performance.now() - started) };
    }
    if (isProtectedProcessOrTitle(target.title)) {
      return { ok: false, title: target.title, summary: `Błąd: okno „${target.title}” należy do chronionego procesu.`, error: 'PROTECTED_PROCESS', errorCode: 'PROTECTED_PROCESS', durationMs: Math.round(performance.now() - started) };
    }
    u32.PostMessageW(target.hwnd, WM_CLOSE, 0, 0);
    return { ok: true, title: target.title, summary: 'Gotowe.', durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    return { ok: false, summary: code === 'unavailable_in_cloud' ? 'Błąd: zamykanie okien niedostępne w trybie chmurowym.' : `Błąd: nie udało się zamknąć ${query}.`, error: code ?? String(err), errorCode: code === 'unavailable_in_cloud' ? 'CLOUD_UNAVAILABLE' : 'ACTION_FAILED', durationMs: Math.round(performance.now() - started) };
  }
}

function expandDateTemplate(name: string, now = new Date()): string {
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return name.replace(/\{\{\s*YYYY-MM-DD\s*\}\}/gi, `${yyyy}-${mm}-${dd}`);
}

function sanitizeSegment(seg: string): string {
  return seg.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.+$/g, '').trim();
}

export function createFolderStructureFast(
  baseDir: string,
  subfolders: string[],
  templateFolderName?: string,
  overrideApprovedDirs?: string[],
): FolderStructureResult {
  const started = performance.now();
  if (getRuntimeConfig().isCloud) {
    return {
      ok: false,
      createdDirs: [],
      summary: 'Tworzenie lokalnych folderów jest niedostępne w trybie chmurowym.',
      error: 'unavailable_in_cloud',
      durationMs: Math.round(performance.now() - started),
    };
  }
  killSwitch.assertAuthorized();

  try {
    const settings = computerUseService.getSettings();
    const approved = overrideApprovedDirs ?? settings.approvedDirs;
    const allowAllUserDirs = overrideApprovedDirs ? false : settings.allowAllUserDirs;
    const safeBase = validateApprovedPath(baseDir.trim(), approved, { allowAllUserDirs });

    const rootName = templateFolderName?.trim()
      ? sanitizeSegment(expandDateTemplate(templateFolderName.trim()))
      : '';
    const rootDir = rootName ? path.join(safeBase, rootName) : safeBase;
    const safeRoot = validateApprovedPath(rootDir, approved, { allowAllUserDirs });

    mkdirSync(safeRoot, { recursive: true });
    const createdDirs: string[] = [safeRoot];

    for (const sub of subfolders) {
      const cleaned = sub
        .split(/[\\/]+/)
        .map((part) => sanitizeSegment(expandDateTemplate(part)))
        .filter((part) => part && part !== '.' && part !== '..');
      if (cleaned.length === 0) continue;
      const targetDir = path.join(safeRoot, ...cleaned);
      const safeTarget = validateApprovedPath(targetDir, approved, { allowAllUserDirs });
      mkdirSync(safeTarget, { recursive: true });
      createdDirs.push(safeTarget);
    }

    return {
      ok: true,
      rootDir: safeRoot,
      createdDirs,
      summary: `Utworzono ${createdDirs.length - (rootName ? 0 : 1)} folderów w ${path.basename(safeRoot)}.`,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    return {
      ok: false,
      createdDirs: [],
      summary: `Nie udało się utworzyć folderów: ${err instanceof Error ? err.message : String(err)}`,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - started),
    };
  }
}
