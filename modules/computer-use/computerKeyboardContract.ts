/**
 * Strict keyboard, text-input, and batch contract aligned with desk-mcp worker.ps1.
 * Prevents modifier-only chords like "win", normalizes safe modifier aliases,
 * protects multi-line / long text from zero-delay SendInput(KEYEVENTF_UNICODE) bursts,
 * and validates nested computer_key / computer_type steps inside computer_batch.
 */

const MODIFIER_ALIASES = new Map<string, string>([
  ['ctrl', 'ctrl'],
  ['control', 'ctrl'],
  ['shift', 'shift'],
  ['alt', 'alt'],
  ['win', 'win'],
  ['lwin', 'win'],
  ['meta', 'win'],
  ['super', 'win'],
  ['cmd', 'win'],
  ['command', 'win'],
  ['windows', 'win'],
]);

const VALID_MAIN_KEYS = new Set([
  'return',
  'enter',
  'esc',
  'escape',
  'tab',
  'backspace',
  'delete',
  'del',
  'insert',
  'space',
  'home',
  'end',
  'pageup',
  'pgup',
  'pagedown',
  'pgdn',
  'up',
  'down',
  'left',
  'right',
  'apps',
  'capslock',
  'printscreen',
  'scrolllock',
  'pause',
  'numlock',
]);

const LONG_TEXT_PASTE_THRESHOLD = 24;
const DEFAULT_UNICODE_DELAY_MS = 12;

export function isValidMainKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (VALID_MAIN_KEYS.has(lower)) return true;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return true;
  if (/^[a-z0-9]$/.test(lower)) return true;
  return false;
}

export type NormalizeResult =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; error: string };

export function normalizeComputerKeyArgs(args: Record<string, unknown>): NormalizeResult {
  const rawKeys = args.keys;
  if (typeof rawKeys !== 'string' || !rawKeys.trim()) {
    return {
      ok: false,
      error: 'INVALID_KEY_ARGUMENT: "keys" must be a non-empty string (e.g. "ctrl+s", "alt+tab", "enter").',
    };
  }

  const trimmed = rawKeys.trim();
  const segments = trimmed.split('+');
  if (segments.some((seg) => !seg.trim())) {
    return {
      ok: false,
      error: `INVALID_KEY_ARGUMENT: malformed key combination "${trimmed}" (empty key segment).`,
    };
  }

  const mods: string[] = [];
  const mains: string[] = [];
  for (const seg of segments) {
    const token = seg.trim().toLowerCase();
    const modAlias = MODIFIER_ALIASES.get(token);
    if (modAlias) {
      if (!mods.includes(modAlias)) mods.push(modAlias);
      continue;
    }
    if (!isValidMainKey(token)) {
      return {
        ok: false,
        error: `INVALID_KEY_ARGUMENT: unsupported key "${seg.trim()}" in "${trimmed}". Supported: ctrl, shift, alt, win, enter/return, esc/escape, tab, backspace, delete, insert, space, home, end, pageup, pagedown, up/down/left/right, f1-f24, a-z, 0-9.`,
      };
    }
    mains.push(token);
  }

  if (mains.length === 0) {
    return {
      ok: false,
      error: `INVALID_KEY_ARGUMENT: desk-mcp computer_key requires a main key alongside modifiers (received "${trimmed}"). Use a chord like "win+r", "ctrl+s", "alt+tab", or "enter"; use computer_launch instead of standalone "win".`,
    };
  }

  if (mains.length > 1) {
    return {
      ok: false,
      error: `INVALID_KEY_ARGUMENT: multiple main keys (${mains.join(', ')}) in "${trimmed}". Send sequential key calls instead.`,
    };
  }

  return {
    ok: true,
    args: { ...args, keys: [...mods, mains[0]].join('+') },
  };
}

export function normalizeComputerTypeArgs(args: Record<string, unknown>): NormalizeResult {
  if (typeof args.text !== 'string') {
    return { ok: false, error: 'INVALID_TYPE_ARGUMENT: "text" must be a string.' };
  }

  const next: Record<string, unknown> = { ...args };
  const text = args.text;
  const hasNewline = /[\r\n]/.test(text);
  const explicitMode = args.inputMode === 'paste' || args.inputMode === 'unicode' ? args.inputMode : undefined;

  if ((hasNewline || text.length > LONG_TEXT_PASTE_THRESHOLD) && explicitMode !== 'unicode') {
    next.inputMode = 'paste';
    next.text = text.replace(/\r\n|\r|\n/g, '\r\n');
    return { ok: true, args: next };
  }

  if (explicitMode === 'unicode' || explicitMode === undefined) {
    const delay = typeof args.delayMs === 'number' && Number.isFinite(args.delayMs) ? Math.round(args.delayMs) : 0;
    if (delay <= 0) next.delayMs = DEFAULT_UNICODE_DELAY_MS;
    if (!explicitMode) next.inputMode = 'unicode';
  }

  return { ok: true, args: next };
}

export function normalizeComputerBatchArgs(args: Record<string, unknown>): NormalizeResult {
  if (!Array.isArray(args.steps)) return { ok: true, args };

  const normalizedSteps: unknown[] = [];
  for (let i = 0; i < args.steps.length; i++) {
    const step = args.steps[i];
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      normalizedSteps.push(step);
      continue;
    }
    const stepObj = step as Record<string, unknown>;
    const tool = typeof stepObj.tool === 'string' ? stepObj.tool : '';
    const stepArgs = stepObj.args && typeof stepObj.args === 'object' && !Array.isArray(stepObj.args)
      ? (stepObj.args as Record<string, unknown>)
      : {};

    if (tool === 'computer_key') {
      const res = normalizeComputerKeyArgs(stepArgs);
      if (!res.ok) return { ok: false, error: `Batch step ${i} (computer_key): ${res.error}` };
      normalizedSteps.push({ ...stepObj, args: res.args });
      continue;
    }
    if (tool === 'computer_type') {
      const res = normalizeComputerTypeArgs(stepArgs);
      if (!res.ok) return { ok: false, error: `Batch step ${i} (computer_type): ${res.error}` };
      normalizedSteps.push({ ...stepObj, args: res.args });
      continue;
    }
    normalizedSteps.push(step);
  }

  return { ok: true, args: { ...args, steps: normalizedSteps } };
}
