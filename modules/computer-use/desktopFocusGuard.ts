import type { McpToolCallOutput } from './deskMcpClient.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { screenshotFreshness } from './screenshotFreshness.ts';

type Invoke = (name: string, args: Record<string, unknown>, timeoutMs: number, signal: AbortSignal) => Promise<McpToolCallOutput>;

export interface ParsedWindowInfo {
  title: string;
  id: string | null;
  pid: number | null;
  process: string | null;
}

export function parseWindowInfo(text: string): ParsedWindowInfo | null {
  try {
    const value = JSON.parse(text) as {
      title?: unknown;
      windowId?: unknown;
      id?: unknown;
      handle?: unknown;
      hwnd?: unknown;
      pid?: unknown;
      process?: unknown;
    };
    const rawId = value.windowId ?? value.id ?? value.handle ?? value.hwnd;
    const id = typeof rawId === 'string' || (typeof rawId === 'number' && Number.isFinite(rawId) && rawId !== 0)
      ? String(rawId)
      : null;
    const pid = typeof value.pid === 'number' && Number.isFinite(value.pid) && value.pid > 0
      ? Math.trunc(value.pid)
      : null;
    const proc = typeof value.process === 'string' && value.process.trim() ? value.process.trim() : null;
    const rawTitle = typeof value.title === 'string' ? value.title.trim() : '';
    const title = rawTitle || proc || (pid ? `PID ${pid}` : '');
    if (!title) return null;
    return { title, id, pid, process: proc };
  } catch {
    return null;
  }
}

function parseLaunchedPid(text: string): number | null {
  try {
    const value = JSON.parse(text) as { pid?: unknown };
    return typeof value.pid === 'number' && Number.isFinite(value.pid) && value.pid > 0
      ? Math.trunc(value.pid)
      : null;
  } catch {
    return null;
  }
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function observeAfterLaunch(params: {
  taskId: string;
  launchedPid: number | null;
  preLaunch: ParsedWindowInfo | null;
  signal: AbortSignal;
  invoke: Invoke;
}): Promise<void> {
  const { taskId, launchedPid, preLaunch, signal, invoke } = params;
  const maxPolls = 6;
  const pollDelayMs = 250;
  let lastObserved: ParsedWindowInfo | null = null;

  for (let i = 0; i < maxPolls; i++) {
    if (signal.aborted) return;
    const active = await invoke('computer_active_window', {}, 8000, signal).catch(() => null);
    const parsed = active && !active.isError ? parseWindowInfo(active.text) : null;
    if (parsed) {
      lastObserved = parsed;
      const matchesPid = launchedPid !== null && parsed.pid === launchedPid;
      const changedWindow = Boolean(
        preLaunch && (
          (preLaunch.id && parsed.id && preLaunch.id !== parsed.id) ||
          (!preLaunch.id && preLaunch.title !== parsed.title)
        ),
      );
      if (matchesPid || changedWindow || !preLaunch) {
        desktopControlArbiter.observeWindow(taskId, parsed.title, parsed.id, parsed.pid, parsed.process);
        return;
      }
    }
    if (i < maxPolls - 1) await waitAbortable(pollDelayMs, signal);
  }

  if (lastObserved) {
    desktopControlArbiter.observeWindow(
      taskId,
      lastObserved.title,
      lastObserved.id,
      lastObserved.pid,
      lastObserved.process,
    );
  }
}

export async function invokeWithFocusGuard(params: {
  name: string;
  args: Record<string, unknown>;
  timeoutMs: number;
  signal: AbortSignal;
  taskId: string;
  mutating: boolean;
  hasActiveWindowTool: boolean;
  invoke: Invoke;
}): Promise<McpToolCallOutput> {
  const { name, args, timeoutMs, signal, taskId, mutating, hasActiveWindowTool, invoke } = params;
  const focusChanging = name === 'computer_launch' || name === 'computer_focus';
  let preLaunch: ParsedWindowInfo | null = null;

  if (mutating && !focusChanging) {
    if (!hasActiveWindowTool) throw new Error('Focus guard unavailable: computer_active_window was not discovered.');
    const active = await invoke('computer_active_window', {}, 8000, signal);
    const parsed = parseWindowInfo(active.text);
    if (active.isError || !parsed || !desktopControlArbiter.verifyWindow(taskId, parsed.title, parsed.id, parsed.pid)) {
      screenshotFreshness.invalidate(taskId, 'Active window changed (FOCUS_CHANGED).');
      throw new Error('FOCUS_CHANGED: active window does not match the task context; GUI action blocked. Observe the task window before retrying.');
    }
  } else if (name === 'computer_launch' && hasActiveWindowTool) {
    const before = await invoke('computer_active_window', {}, 8000, signal).catch(() => null);
    preLaunch = before && !before.isError ? parseWindowInfo(before.text) : null;
  }

  const output = await invoke(name, args, timeoutMs, signal);
  if (!output.isError && (name === 'computer_active_window' || focusChanging) && hasActiveWindowTool) {
    if (name === 'computer_launch') {
      await observeAfterLaunch({
        taskId,
        launchedPid: parseLaunchedPid(output.text),
        preLaunch,
        signal,
        invoke,
      });
      return output;
    }
    if (name === 'computer_focus') {
      const fromFocus = parseWindowInfo(output.text);
      const active = await invoke('computer_active_window', {}, 8000, signal).catch(() => null);
      const fromActive = active && !active.isError ? parseWindowInfo(active.text) : null;
      if (fromFocus && fromActive) {
        const idMatches = Boolean(fromFocus.id && fromActive.id && fromFocus.id === fromActive.id);
        const pidMatches = Boolean(fromFocus.pid && fromActive.pid && fromFocus.pid === fromActive.pid);
        const titleMatches = fromActive.title.toLowerCase().includes(fromFocus.title.toLowerCase())
          || fromFocus.title.toLowerCase().includes(fromActive.title.toLowerCase());
        if (!idMatches && !pidMatches && !titleMatches) {
          screenshotFreshness.invalidate(taskId, 'Focus switch did not activate target window.');
          throw new Error(`FOCUS_NOT_ACQUIRED: requested "${fromFocus.title}" but foreground window remained "${fromActive.title}".`);
        }
      }
      const merged = fromActive ?? fromFocus;
      if (merged) {
        screenshotFreshness.invalidate(taskId, `Window focus switched to "${merged.title}".`);
        desktopControlArbiter.observeWindow(
          taskId,
          merged.title,
          merged.id ?? fromFocus?.id ?? null,
          merged.pid ?? fromFocus?.pid ?? null,
          merged.process ?? fromFocus?.process ?? null,
        );
      }
      return output;
    }
    const parsed = parseWindowInfo(output.text);
    if (parsed) {
      const expected = desktopControlArbiter.hasExpectedWindow(taskId);
      if (expected && !desktopControlArbiter.verifyWindow(taskId, parsed.title, parsed.id, parsed.pid)) {
        screenshotFreshness.invalidate(taskId, 'Active window changed (FOCUS_CHANGED).');
        throw new Error('FOCUS_CHANGED: active window does not match the saved task window; GUI action blocked until the task window is observed again.');
      }
      if (!expected) {
        desktopControlArbiter.observeWindow(taskId, parsed.title, parsed.id, parsed.pid, parsed.process);
      }
    }
  }
  return output;
}
