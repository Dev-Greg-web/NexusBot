import { spawn } from 'node:child_process';
import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import path from 'node:path';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export interface UniversalInputResult {
  ok: boolean;
  verified: boolean;
  details?: Record<string, unknown>;
  error?: string;
}

const HELPER_PATH = path.resolve(process.cwd(), 'scripts', 'windows_input_helper.py');
const MAX_DURATION_MS = 10_000;
const MIN_DURATION_MS = 50;
const MAX_REL_DELTA = 4_000;

export function validateInputLimits(payload: {
  action: 'key_hold' | 'mouse_move_relative' | 'mouse_drag';
  key?: string;
  durationMs?: number;
  dx?: number;
  dy?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
}): { ok: true } | { ok: false; error: string } {
  if (payload.durationMs !== undefined) {
    if (!Number.isFinite(payload.durationMs) || payload.durationMs < MIN_DURATION_MS || payload.durationMs > MAX_DURATION_MS) {
      return { ok: false, error: `durationMs must be between ${MIN_DURATION_MS} and ${MAX_DURATION_MS}.` };
    }
  }
  if (payload.action === 'key_hold' && (!payload.key || !payload.key.trim())) {
    return { ok: false, error: 'key is required for input_key_hold.' };
  }
  if (payload.action === 'mouse_move_relative') {
    const dx = payload.dx ?? 0;
    const dy = payload.dy ?? 0;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > MAX_REL_DELTA || Math.abs(dy) > MAX_REL_DELTA) {
      return { ok: false, error: `|dx| and |dy| must be <= ${MAX_REL_DELTA}.` };
    }
  }
  if (payload.action === 'mouse_drag') {
    const coords = [payload.fromX, payload.fromY, payload.toX, payload.toY];
    if (coords.some((c) => typeof c !== 'number' || !Number.isFinite(c))) {
      return { ok: false, error: 'fromX, fromY, toX, toY must be finite numbers.' };
    }
  }
  return { ok: true };
}

function runPythonInputHelper(command: Record<string, unknown>, signal?: AbortSignal, timeoutMs = 12_000): Promise<UniversalInputResult> {
  return new Promise((resolve) => {
    try {
      killSwitch.assertAuthorized();
    } catch (err) {
      resolve({ ok: false, verified: false, error: err instanceof Error ? err.message : 'Emergency Stop active.' });
      return;
    }

    const pythonCmd = resolvePythonBin();
    const child = spawn(pythonCmd, [HELPER_PATH, JSON.stringify(command)], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (res: UniversalInputResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      combined.removeEventListener('abort', onAbort);
      resolve(res);
    };

    const combined = killSwitch.combineSignal(signal);
    const onAbort = () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      try { child.stdin.end(); } catch { /* ignore */ }
      finish({ ok: false, verified: false, error: killSwitch.isStopped() ? 'Emergency Stop activated.' : 'Input action aborted.' });
    };

    if (combined.aborted) {
      onAbort();
      return;
    }
    combined.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      finish({ ok: false, verified: false, error: `Input helper timed out after ${timeoutMs} ms.` });
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => finish({ ok: false, verified: false, error: err.message }));
    child.on('close', () => {
      const trimmed = stdout.trim();
      if (!trimmed) {
        finish({ ok: false, verified: false, error: stderr.trim() || 'Empty response from input helper.' });
        return;
      }
      try {
        const parsed = JSON.parse(trimmed) as { ok?: boolean; verified?: boolean; error?: string };
        finish({
          ok: Boolean(parsed.ok),
          verified: Boolean(parsed.verified ?? parsed.ok),
          details: parsed as Record<string, unknown>,
          error: parsed.error,
        });
      } catch {
        finish({ ok: false, verified: false, error: `Invalid JSON from input helper: ${trimmed.slice(0, 120)}` });
      }
    });
  });
}

export async function inputKeyHold(opts: { key: string; durationMs?: number; signal?: AbortSignal }): Promise<UniversalInputResult> {
  killSwitch.assertAuthorized();
  const durationMs = opts.durationMs ?? 500;
  const check = validateInputLimits({ action: 'key_hold', key: opts.key, durationMs });
  if (!check.ok) return { ok: false, verified: false, error: check.error };
  return runPythonInputHelper({ action: 'key_hold', key: opts.key, duration_ms: durationMs }, opts.signal, durationMs + 3000);
}

export async function inputMouseMoveRelative(opts: { dx: number; dy: number; steps?: number; durationMs?: number; signal?: AbortSignal }): Promise<UniversalInputResult> {
  killSwitch.assertAuthorized();
  const durationMs = opts.durationMs ?? 240;
  const check = validateInputLimits({ action: 'mouse_move_relative', dx: opts.dx, dy: opts.dy, durationMs });
  if (!check.ok) return { ok: false, verified: false, error: check.error };
  return runPythonInputHelper(
    { action: 'mouse_move_relative', dx: opts.dx, dy: opts.dy, steps: opts.steps ?? 12, duration_ms: durationMs },
    opts.signal,
    durationMs + 3000,
  );
}

export async function inputMouseDrag(opts: {
  fromX: number; fromY: number; toX: number; toY: number; button?: 'left' | 'right' | 'middle'; steps?: number; durationMs?: number; signal?: AbortSignal;
}): Promise<UniversalInputResult> {
  killSwitch.assertAuthorized();
  const durationMs = opts.durationMs ?? 350;
  const check = validateInputLimits({ action: 'mouse_drag', fromX: opts.fromX, fromY: opts.fromY, toX: opts.toX, toY: opts.toY, durationMs });
  if (!check.ok) return { ok: false, verified: false, error: check.error };
  return runPythonInputHelper(
    {
      action: 'mouse_drag', from_x: opts.fromX, from_y: opts.fromY, to_x: opts.toX, to_y: opts.toY,
      button: opts.button ?? 'left', steps: opts.steps ?? 12, duration_ms: durationMs,
    },
    opts.signal,
    durationMs + 3000,
  );
}

export const UNIVERSAL_INPUT_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'input_key_hold',
    description: 'Przytrzymuje klawisz sprzętowym skankodem Win32 (działa w grach 3D/DirectX/Minecraft).',
    source: 'local_fs', requiredPermission: 'computer.keyboard', mutating: true, sensitive: false,
    inputSchema: { type: 'object', required: ['key'], properties: { key: { type: 'string' }, durationMs: { type: 'number' } } },
  },
  {
    name: 'input_mouse_move_relative',
    description: 'Wysyła płynną serię relatywnych delt ruchu myszy (do kamer 3D i canvasów).',
    source: 'local_fs', requiredPermission: 'computer.mouse', mutating: true, sensitive: false,
    inputSchema: { type: 'object', required: ['dx', 'dy'], properties: { dx: { type: 'number' }, dy: { type: 'number' }, steps: { type: 'number' }, durationMs: { type: 'number' } } },
  },
  {
    name: 'input_mouse_drag',
    description: 'Przeciąga kursor płynnie z (fromX, fromY) do (toX, toY) z gwarantowanym zwolnieniem przycisku.',
    source: 'local_fs', requiredPermission: 'computer.mouse', mutating: true, sensitive: false,
    inputSchema: {
      type: 'object', required: ['fromX', 'fromY', 'toX', 'toY'],
      properties: { fromX: { type: 'number' }, fromY: { type: 'number' }, toX: { type: 'number' }, toY: { type: 'number' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, steps: { type: 'number' }, durationMs: { type: 'number' } },
    },
  },
];

export async function executeUniversalInputTool(toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ComputerToolResult> {
  const started = Date.now();
  const res = toolName === 'input_key_hold'
    ? await inputKeyHold({ key: String(args.key ?? ''), durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined, signal })
    : toolName === 'input_mouse_move_relative'
      ? await inputMouseMoveRelative({ dx: Number(args.dx ?? 0), dy: Number(args.dy ?? 0), steps: typeof args.steps === 'number' ? args.steps : undefined, durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined, signal })
      : await inputMouseDrag({
          fromX: Number(args.fromX ?? 0), fromY: Number(args.fromY ?? 0),
          toX: Number(args.toX ?? 0), toY: Number(args.toY ?? 0),
          button: (args.button as 'left' | 'right' | 'middle') ?? 'left',
          steps: typeof args.steps === 'number' ? args.steps : undefined,
          durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined,
          signal,
        });
  return {
    toolName, source: 'local_fs', ok: res.ok, status: res.ok ? 'verified' : 'error',
    text: JSON.stringify(res.details ?? res), error: res.ok ? undefined : res.error,
    verified: res.verified, durationMs: Date.now() - started,
  };
}
