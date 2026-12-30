import { spawn } from 'node:child_process';
import { killProcessTreeSafe } from '../../modules/computer-use/processSpawn.ts';
import { buildSanitizedProcessEnv } from '../security/processEnv.ts';
import { killSwitch } from '../security/killSwitch.ts';

export interface AsyncExecResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

export function runProcessAsync(
  command: string,
  args: string[],
  opts: {
    cwd?: string;
    timeoutMs?: number;
    maxOutputBytes?: number;
    extraEnv?: Record<string, string>;
    signal?: AbortSignal;
    windowsHide?: boolean;
  } = {},
): Promise<AsyncExecResult> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const maxOutput = opts.maxOutputBytes ?? 16 * 1024 * 1024;
  const combinedSignal = killSwitch.combineSignal(opts.signal);
  if (killSwitch.isStopped() || combinedSignal.aborted) {
    return Promise.resolve({
      ok: false,
      code: null,
      stdout: '',
      stderr: killSwitch.isStopped() ? 'Emergency Stop active.' : 'Process aborted before start.',
      timedOut: false,
      aborted: true,
    });
  }
  return new Promise<AsyncExecResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: buildSanitizedProcessEnv(opts.extraEnv),
      windowsHide: opts.windowsHide ?? true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const finish = (code: number | null, errText?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      combinedSignal.removeEventListener('abort', onAbort);
      resolve({
        ok: !timedOut && !aborted && code === 0,
        code,
        stdout: stdout.trim(),
        stderr: errText ? `${stderr}\n${errText}`.trim() : stderr.trim(),
        timedOut,
        aborted,
      });
    };
    const onAbort = () => {
      aborted = true;
      killProcessTreeSafe(child);
      finish(null, 'Terminated by abort/Emergency Stop.');
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTreeSafe(child);
      finish(null, `Timed out after ${timeoutMs}ms.`);
    }, timeoutMs);
    timer.unref?.();
    combinedSignal.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (c: Buffer) => {
      if (stdout.length < maxOutput) stdout += c.toString('utf8');
    });
    child.stderr?.on('data', (c: Buffer) => {
      if (stderr.length < maxOutput) stderr += c.toString('utf8');
    });
    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => finish(code));
  });
}
