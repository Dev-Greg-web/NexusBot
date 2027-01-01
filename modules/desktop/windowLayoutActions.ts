import { createRequire } from 'node:module';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  offlineCloudUnavailable,
  offlineEmergencyStop,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';
import {
  findMatchingWindow,
  isWin32DirectAvailable,
  listVisibleWindowsFast,
} from './windowsDirectControl.ts';

const require = createRequire(import.meta.url);

const SW_MINIMIZE = 6;
const SW_MAXIMIZE = 3;
const SW_RESTORE = 9;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_SHOWWINDOW = 0x0040;
const SPI_GETWORKAREA = 0x0030;
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;

export type WindowLayoutOp =
  | 'focus' | 'minimize' | 'maximize' | 'restore'
  | 'snap_left' | 'snap_right' | 'snap_top' | 'snap_bottom'
  | 'quad_tl' | 'quad_tr' | 'quad_bl' | 'quad_br'
  | 'center' | 'move_monitor' | 'pin_top' | 'unpin_top'
  | 'minimize_others' | 'show_desktop' | 'switch_last' | 'list_windows';

export type VirtualDesktopOp =
  | 'desktop_new' | 'desktop_next' | 'desktop_prev' | 'desktop_close' | 'desktop_task_view';

interface Rect { x: number; y: number; w: number; h: number }

interface KoffiLayoutApi {
  GetForegroundWindow: () => unknown;
  ShowWindow: (hwnd: unknown, cmd: number) => boolean;
  SetForegroundWindow: (hwnd: unknown) => boolean;
  MoveWindow: (hwnd: unknown, x: number, y: number, w: number, h: number, repaint: boolean) => boolean;
  SetWindowPos: (hwnd: unknown, after: number, x: number, y: number, cx: number, cy: number, flags: number) => boolean;
  SystemParametersInfoW: (uiAction: number, uiParam: number, pvParam: Buffer, fWinIni: number) => boolean;
  keybd_event: (vk: number, scan: number, flags: number, extra: number) => void;
}

let apiCache: KoffiLayoutApi | null = null;

function getApi(): KoffiLayoutApi | null {
  if (!isWin32DirectAvailable()) return null;
  if (apiCache) return apiCache;
  const koffi = require('koffi');
  const lib = koffi.load('user32.dll');
  apiCache = {
    GetForegroundWindow: lib.func('void * __stdcall GetForegroundWindow()'),
    ShowWindow: lib.func('bool __stdcall ShowWindow(void *hwnd, int nCmdShow)'),
    SetForegroundWindow: lib.func('bool __stdcall SetForegroundWindow(void *hwnd)'),
    MoveWindow: lib.func('bool __stdcall MoveWindow(void *hwnd, int X, int Y, int nWidth, int nHeight, bool bRepaint)'),
    SetWindowPos: lib.func('bool __stdcall SetWindowPos(void *hwnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)'),
    SystemParametersInfoW: lib.func('bool __stdcall SystemParametersInfoW(uint32_t uiAction, uint32_t uiParam, uint8_t *pvParam, uint32_t fWinIni)'),
    keybd_event: lib.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)'),
  };
  return apiCache;
}

function guardLocal(action: string, started: number): OfflineActionResult | null {
  if (!isWin32DirectAvailable()) return offlineCloudUnavailable(action, performance.now() - started);
  try {
    killSwitch.assertAuthorized();
  } catch {
    return offlineEmergencyStop(action, performance.now() - started);
  }
  return null;
}

function sendChord(api: KoffiLayoutApi, vks: number[]): void {
  const KEYEVENTF_KEYUP = 0x0002;
  for (const vk of vks) api.keybd_event(vk, 0, 0, 0);
  for (let i = vks.length - 1; i >= 0; i--) api.keybd_event(vks[i], 0, KEYEVENTF_KEYUP, 0);
}

function getWorkAreas(): Rect[] {
  const api = getApi();
  if (api) {
    try {
      const rectBuf = Buffer.alloc(16);
      if (api.SystemParametersInfoW(SPI_GETWORKAREA, 0, rectBuf, 0)) {
        const left = rectBuf.readInt32LE(0);
        const top = rectBuf.readInt32LE(4);
        const right = rectBuf.readInt32LE(8);
        const bottom = rectBuf.readInt32LE(12);
        const w = right - left;
        const h = bottom - top;
        if (w > 200 && h > 200) return [{ x: left, y: top, w, h }];
      }
    } catch { /* fallback below */ }
  }
  return [{ x: 0, y: 0, w: 1920, h: 1040 }];
}

function computeRect(op: WindowLayoutOp, wa: Rect): Rect | null {
  const hw = Math.floor(wa.w / 2);
  const hh = Math.floor(wa.h / 2);
  switch (op) {
    case 'snap_left': return { x: wa.x, y: wa.y, w: hw, h: wa.h };
    case 'snap_right': return { x: wa.x + hw, y: wa.y, w: wa.w - hw, h: wa.h };
    case 'snap_top': return { x: wa.x, y: wa.y, w: wa.w, h: hh };
    case 'snap_bottom': return { x: wa.x, y: wa.y + hh, w: wa.w, h: wa.h - hh };
    case 'quad_tl': return { x: wa.x, y: wa.y, w: hw, h: hh };
    case 'quad_tr': return { x: wa.x + hw, y: wa.y, w: wa.w - hw, h: hh };
    case 'quad_bl': return { x: wa.x, y: wa.y + hh, w: hw, h: wa.h - hh };
    case 'quad_br': return { x: wa.x + hw, y: wa.y + hh, w: wa.w - hw, h: wa.h - hh };
    case 'center': {
      const w = Math.floor(wa.w * 0.7);
      const h = Math.floor(wa.h * 0.78);
      return { x: wa.x + Math.floor((wa.w - w) / 2), y: wa.y + Math.floor((wa.h - h) / 2), w, h };
    }
    default: return null;
  }
}

export function executeWindowLayoutAction(op: WindowLayoutOp, targetQuery?: string): OfflineActionResult {
  const started = performance.now();
  const action = `window:${op}${targetQuery ? `:${targetQuery}` : ''}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;

  const api = getApi();
  if (!api) return offlineError(action, 'ACTION_FAILED', 'nie udało się załadować user32.dll', performance.now() - started);

  if (op === 'list_windows') {
    const { windows } = listVisibleWindowsFast();
    const titles = windows.map((w) => w.title).slice(0, 12);
    return offlineFact(
      action,
      titles.length > 0 ? `Otwarte okna (${windows.length}): ${titles.join(', ')}.` : 'Brak widocznych okien.',
      performance.now() - started,
      { windows: windows.map((w) => w.title) },
    );
  }
  if (op === 'show_desktop') {
    sendChord(api, [0x5b, 0x44]); // Win+D
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'switch_last') {
    sendChord(api, [0x12, 0x09]); // Alt+Tab
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'minimize_others') {
    const fg = api.GetForegroundWindow();
    const { windows } = listVisibleWindowsFast();
    for (const win of windows) {
      if (win.hwnd !== fg) api.ShowWindow(win.hwnd, SW_MINIMIZE);
    }
    return offlineOk(action, performance.now() - started);
  }

  let hwnd: unknown = null;
  if (targetQuery?.trim()) {
    const found = findMatchingWindow(targetQuery.trim());
    if (!found) {
      return offlineError(action, 'WINDOW_NOT_FOUND', `nie znalazłem okna „${targetQuery.trim()}”`, performance.now() - started, true);
    }
    hwnd = found.hwnd;
  } else {
    hwnd = api.GetForegroundWindow();
  }
  if (!hwnd) {
    return offlineError(action, 'WINDOW_NOT_FOUND', 'brak aktywnego okna', performance.now() - started, true);
  }

  if (op === 'focus') {
    api.ShowWindow(hwnd, SW_RESTORE);
    api.SetForegroundWindow(hwnd);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'minimize') {
    api.ShowWindow(hwnd, SW_MINIMIZE);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'maximize') {
    api.ShowWindow(hwnd, SW_MAXIMIZE);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'restore') {
    api.ShowWindow(hwnd, SW_RESTORE);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'pin_top') {
    api.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'unpin_top') {
    api.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    return offlineOk(action, performance.now() - started);
  }
  if (op === 'move_monitor') {
    api.ShowWindow(hwnd, SW_RESTORE);
    api.SetForegroundWindow(hwnd);
    sendChord(api, [0x5b, 0x10, 0x27]); // Win+Shift+Right
    return offlineOk(action, performance.now() - started);
  }

  const areas = getWorkAreas();
  const rect = computeRect(op, areas[0]);
  if (!rect) return offlineError(action, 'ACTION_FAILED', `nieobsługiwana operacja okna: ${op}`, performance.now() - started);
  api.ShowWindow(hwnd, SW_RESTORE);
  api.MoveWindow(hwnd, rect.x, rect.y, rect.w, rect.h, true);
  api.SetForegroundWindow(hwnd);
  return offlineOk(action, performance.now() - started);
}

export function splitWindowPair(leftQuery: string, rightQuery: string): OfflineActionResult {
  const started = performance.now();
  const action = `window:split_pair:${leftQuery}|${rightQuery}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;

  const left = findMatchingWindow(leftQuery);
  if (!left) {
    return offlineError(action, 'WINDOW_NOT_FOUND', `nie znalazłem okna „${leftQuery}”`, performance.now() - started, true);
  }
  const right = findMatchingWindow(rightQuery, left.hwnd);
  if (!right) {
    return offlineError(action, 'WINDOW_NOT_FOUND', `nie znalazłem drugiego okna „${rightQuery}”`, performance.now() - started, true);
  }
  const api = getApi();
  if (!api) return offlineError(action, 'ACTION_FAILED', 'nie udało się załadować user32.dll', performance.now() - started);

  const wa = getWorkAreas()[0];
  const half = Math.floor(wa.w / 2);
  api.ShowWindow(left.hwnd, SW_RESTORE);
  api.ShowWindow(right.hwnd, SW_RESTORE);
  api.SetWindowPos(left.hwnd, 0, wa.x, wa.y, half, wa.h, SWP_NOZORDER | SWP_SHOWWINDOW);
  api.MoveWindow(left.hwnd, wa.x, wa.y, half, wa.h, true);
  api.SetWindowPos(right.hwnd, 0, wa.x + half, wa.y, wa.w - half, wa.h, SWP_NOZORDER | SWP_SHOWWINDOW);
  api.MoveWindow(right.hwnd, wa.x + half, wa.y, wa.w - half, wa.h, true);
  api.SetForegroundWindow(left.hwnd);
  api.SetForegroundWindow(right.hwnd);
  return offlineOk(action, performance.now() - started);
}

export function executeVirtualDesktopAction(op: VirtualDesktopOp): OfflineActionResult {
  const started = performance.now();
  const action = `desktop:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;

  const api = getApi();
  if (!api) return offlineError(action, 'ACTION_FAILED', 'nie udało się załadować user32.dll', performance.now() - started);

  switch (op) {
    case 'desktop_new': sendChord(api, [0x5b, 0x11, 0x44]); break; // Win+Ctrl+D
    case 'desktop_next': sendChord(api, [0x5b, 0x11, 0x27]); break; // Win+Ctrl+Right
    case 'desktop_prev': sendChord(api, [0x5b, 0x11, 0x25]); break; // Win+Ctrl+Left
    case 'desktop_close': sendChord(api, [0x5b, 0x11, 0x73]); break; // Win+Ctrl+F4
    case 'desktop_task_view': sendChord(api, [0x5b, 0x09]); break; // Win+Tab
  }
  return offlineOk(action, performance.now() - started);
}
