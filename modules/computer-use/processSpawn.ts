import { spawn, type ChildProcess } from 'node:child_process';

export interface DetachedSpawnResult {
  ok: boolean;
  pid?: number;
  error?: string;
}

/**
 * Spawns a detached process with a mandatory `'error'` event listener so
 * ENOENT/EACCES never trigger an unhandled `'error'` exception and crash Node.
 */
export function spawnDetachedSafe(
  command: string,
  args: string[],
  opts?: { windowsHide?: boolean },
): DetachedSpawnResult {
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: opts?.windowsHide ?? true,
    });
    child.on('error', (err) => {
      console.warn('[process-spawn] Detached spawn error:', { command, message: err.message });
    });
    child.unref();
    return { ok: true, pid: child.pid };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Opens an http/https URL in the user's default browser without passing the URL
 * through `cmd.exe /c start` (avoiding `&`/`|` command-separator hazards).
 */
export function openUrlSafely(rawUrl: string): DetachedSpawnResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid URL: ${rawUrl}` };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: `Blocked URL scheme: ${parsed.protocol}` };
  }
  const safeHref = parsed.href;
  if (process.platform === 'win32') {
    return spawnDetachedSafe('rundll32.exe', ['url.dll,FileProtocolHandler', safeHref], { windowsHide: true });
  }
  if (process.platform === 'darwin') {
    return spawnDetachedSafe('open', [safeHref]);
  }
  return spawnDetachedSafe('xdg-open', [safeHref]);
}

/**
 * Terminates a child process and its descendants safely. Always attaches an
 * `'error'` listener to `taskkill` so missing/failed `taskkill` never crashes
 * the server.
 */
export function killProcessTreeSafe(child: ChildProcess): void {
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {
        try { child.kill('SIGKILL'); } catch { /* already exited */ }
      });
      killer.unref();
    } catch {
      try { child.kill('SIGKILL'); } catch { /* already exited */ }
    }
    return;
  }
  try { child.kill('SIGKILL'); } catch { /* already exited */ }
}
