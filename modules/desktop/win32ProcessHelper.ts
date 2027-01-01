import { createRequire } from 'node:module';
import path from 'node:path';
import { normalizeAppKey } from './startupAppIndex.ts';

export interface ProcessLookupApi {
  GetWindowThreadProcessId: (hwnd: unknown, pidBuf: Uint32Array) => number;
  OpenProcess: (access: number, inherit: boolean, pid: number) => unknown;
  QueryFullProcessImageNameW: (hProc: unknown, flags: number, buf: Buffer, sizeBuf: Uint32Array) => boolean;
  CloseHandle: (handle: unknown) => boolean;
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const require = createRequire(import.meta.url);
let procApiCache: ProcessLookupApi | null = null;

export function getProcessLookupApi(): ProcessLookupApi | null {
  if (process.platform !== 'win32') return null;
  if (procApiCache) return procApiCache;
  try {
    const koffi = require('koffi');
    const u32 = koffi.load('user32.dll');
    const k32 = koffi.load('kernel32.dll');
    procApiCache = {
      GetWindowThreadProcessId: u32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, uint32_t *lpdwProcessId)'),
      OpenProcess: k32.func('void * __stdcall OpenProcess(uint32_t dwDesiredAccess, bool bInheritHandle, uint32_t dwProcessId)'),
      QueryFullProcessImageNameW: k32.func('bool __stdcall QueryFullProcessImageNameW(void *hProcess, uint32_t dwFlags, uint16_t *lpExeName, uint32_t *lpdwSize)'),
      CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
    };
    return procApiCache;
  } catch {
    return null;
  }
}

export function getProcessNameForHwnd(hwnd: unknown): string | undefined {
  const api = getProcessLookupApi();
  if (!api) return undefined;
  const pidBuf = new Uint32Array(1);
  try {
    api.GetWindowThreadProcessId(hwnd, pidBuf);
    const pid = pidBuf[0];
    if (!pid) return undefined;
    const hProc = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (!hProc) return undefined;
    try {
      const charCap = 512;
      const nameBuf = Buffer.alloc(charCap * 2);
      const sizeBuf = new Uint32Array([charCap]);
      const ok = api.QueryFullProcessImageNameW(hProc, 0, nameBuf, sizeBuf);
      if (!ok || sizeBuf[0] === 0) return undefined;
      const fullPath = nameBuf.subarray(0, sizeBuf[0] * 2).toString('utf16le');
      return path.basename(fullPath).toLowerCase();
    } finally {
      api.CloseHandle(hProc);
    }
  } catch {
    return undefined;
  }
}

const APP_PROCESS_ALIASES: Record<string, string[]> = {
  'vs code': ['code.exe', 'code'],
  vscode: ['code.exe', 'code'],
  code: ['code.exe', 'code'],
  chrome: ['chrome.exe', 'chrome'],
  przegladarka: ['chrome.exe', 'msedge.exe', 'firefox.exe'],
  obsidian: ['obsidian.exe', 'obsidian'],
  notatnik: ['notepad.exe', 'notepad'],
  notepad: ['notepad.exe', 'notepad'],
  kalkulator: ['calculatorapp.exe', 'calc.exe'],
  calc: ['calculatorapp.exe', 'calc.exe'],
  resolve: ['resolve.exe', 'resolve'],
  davinci: ['resolve.exe', 'resolve'],
  'davinci resolve': ['resolve.exe', 'resolve'],
  discord: ['discord.exe', 'discord'],
  spotify: ['spotify.exe', 'spotify'],
};

const APP_TITLE_ALIASES: Record<string, string[]> = {
  'vs code': ['visual studio code', 'vscode'],
  vscode: ['visual studio code'],
  code: ['visual studio code'],
  chrome: ['google chrome'],
  przegladarka: ['google chrome', 'microsoft edge', 'firefox'],
  notatnik: ['notepad', 'notatnik'],
  kalkulator: ['calculator', 'kalkulator'],
  resolve: ['davinci resolve'],
  davinci: ['davinci resolve'],
};

export interface WindowCandidate {
  hwnd: unknown;
  title: string;
  processName?: string;
}

export function hwndEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  try {
    const koffi = require('koffi') as { address?: (ptr: unknown) => bigint | number };
    if (typeof koffi.address === 'function') {
      return koffi.address(a) === koffi.address(b);
    }
  } catch {
    // Fallback for non-pointer test mocks
  }
  return false;
}

export function matchWindowFromList<T extends WindowCandidate>(
  windows: T[],
  query: string,
  excludeHwnd?: unknown,
): T | null {
  const norm = normalizeAppKey(query);
  if (!norm) return null;
  const pool = excludeHwnd !== undefined
    ? windows.filter((w) => !hwndEquals(w.hwnd, excludeHwnd))
    : windows;

  // 1. Najpierw dopasowanie po processName (np. obsidian.exe, chrome.exe, code.exe, resolve.exe)
  const procCandidates = [norm, `${norm}.exe`, ...(APP_PROCESS_ALIASES[norm] ?? [])];
  for (const cand of procCandidates) {
    const cleanCand = cand.toLowerCase();
    const stem = cleanCand.replace(/\.exe$/, '');
    const hit = pool.find((w) => {
      const pn = w.processName?.toLowerCase();
      if (!pn) return false;
      return pn === cleanCand || pn === `${stem}.exe` || pn.replace(/\.exe$/, '') === stem;
    });
    if (hit) return hit;
  }

  // 2. Fallback: dopasowanie po tytule okna
  const titleCandidates = [norm, ...(APP_TITLE_ALIASES[norm] ?? [])];
  for (const cand of titleCandidates) {
    const exact = pool.find((w) => normalizeAppKey(w.title) === cand);
    if (exact) return exact;
  }
  for (const cand of titleCandidates) {
    const match = pool.find((w) => normalizeAppKey(w.title).includes(cand));
    if (match) return match;
  }
  return null;
}
