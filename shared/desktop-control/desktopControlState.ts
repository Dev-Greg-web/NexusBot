import { randomUUID } from 'node:crypto';
import type { DesktopActivitySource, DesktopControlOwner } from '../contracts/computerUseTypes.ts';
import { windowMatches, type ExpectedWindow } from './desktopControlAuth.ts';
import type { DesktopControlAuthorization, DesktopControlSnapshot } from './desktopControlArbiterTypes.ts';

export interface LeaseState {
  id: string;
  taskId: string;
  scope: 'single' | 'task';
  grantedAt: number;
  expiresAt: number;
  maxExpiresAt: number;
}

export class DesktopLeaseTimerController {
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private taskHeartbeatTimer: ReturnType<typeof setInterval> | null = null;

  clear(): void {
    if (this.expiryTimer) { clearTimeout(this.expiryTimer); this.expiryTimer = null; }
    if (this.taskHeartbeatTimer) { clearInterval(this.taskHeartbeatTimer); this.taskHeartbeatTimer = null; }
  }

  scheduleExpiry(lease: LeaseState | null, onExpire: (leaseId: string, taskId: string) => void): void {
    if (this.expiryTimer) { clearTimeout(this.expiryTimer); this.expiryTimer = null; }
    if (!lease) return;
    const { id, taskId, expiresAt } = lease;
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      onExpire(id, taskId);
    }, Math.max(1, expiresAt - Date.now()));
    this.expiryTimer.unref?.();
  }

  startHeartbeat(heartbeatMs: number, tick: () => boolean): void {
    if (this.taskHeartbeatTimer) clearInterval(this.taskHeartbeatTimer);
    this.taskHeartbeatTimer = setInterval(() => {
      if (!tick() && this.taskHeartbeatTimer) {
        clearInterval(this.taskHeartbeatTimer);
        this.taskHeartbeatTimer = null;
      }
    }, heartbeatMs);
    this.taskHeartbeatTimer.unref?.();
  }
}

export function createNextLease(params: {
  old: LeaseState | null;
  taskId: string;
  now: number;
  leaseMs: number;
  taskMaxDurationMs: number;
  authorization?: DesktopControlAuthorization;
}): LeaseState {
  const { old, taskId, now, leaseMs, taskMaxDurationMs, authorization } = params;
  const reuse = Boolean(old && old.taskId === taskId && old.expiresAt > now);
  const scope: 'single' | 'task' = reuse ? old!.scope : authorization?.scope === 'task' ? 'task' : 'single';
  const maxExpiresAt = reuse ? old!.maxExpiresAt : now + (scope === 'task' ? taskMaxDurationMs : leaseMs);
  return {
    id: reuse ? old!.id : randomUUID(),
    taskId,
    scope,
    grantedAt: reuse ? old!.grantedAt : now,
    expiresAt: Math.min(maxExpiresAt, now + leaseMs),
    maxExpiresAt,
  };
}

export class DesktopWindowFocusTracker {
  expectedWindow: ExpectedWindow | null = null;
  requiresFocusValidation = false;

  clear(clearWindowForTaskId?: string, preserveWindow = false): void {
    if (!preserveWindow && (clearWindowForTaskId === undefined || this.expectedWindow?.taskId === clearWindowForTaskId)) {
      this.expectedWindow = null;
    }
  }

  observe(taskId: string, title: string, id?: string | null, pid?: number | null, proc?: string | null): void {
    if (title.trim()) {
      this.expectedWindow = { taskId, title: title.trim(), id: id ?? null, pid: pid ?? null, process: proc ?? null };
      this.requiresFocusValidation = false;
    }
  }

  hasExpected(taskId: string): boolean { return this.expectedWindow?.taskId === taskId; }

  verify(taskId: string, title: string, id?: string | null, pid?: number | null): { ok: boolean; reason?: string; externalChange: boolean } {
    const expected = this.expectedWindow;
    if (!expected || expected.taskId !== taskId) {
      this.observe(taskId, title, id, pid);
      return { ok: false, externalChange: false, reason: 'No task window was observed before the first mutating action. Re-observe before retrying.' };
    }
    if (windowMatches(expected, title, id, pid)) {
      this.requiresFocusValidation = false;
      return { ok: true, externalChange: false };
    }
    this.requiresFocusValidation = true;
    return {
      ok: false,
      externalChange: true,
      reason: `FOCUS_CHANGED: active window changed from "${expected.title}" to "${title}". Return to the task window and validate focus before resuming.`,
    };
  }
}

export function buildDesktopControlSnapshot(state: {
  owner: DesktopControlOwner;
  lease: LeaseState | null;
  reason: string | null;
  activeSequenceId: string | null;
  yielded: boolean;
  expectedWindow: string | null;
  lastActivitySource: DesktopActivitySource;
  lastActivityAt: number | null;
  lastHeartbeatAt: number | null;
  deskMcpConnected: boolean;
  inFlightMayContinue: boolean;
}): DesktopControlSnapshot {
  return {
    owner: state.owner,
    taskId: state.lease?.taskId ?? null,
    leaseId: state.lease?.id ?? null,
    scope: state.lease?.scope,
    grantedAt: state.lease?.grantedAt ?? null,
    expiresAt: state.lease?.expiresAt ?? null,
    reason: state.reason,
    activeSequenceId: state.activeSequenceId,
    yielded: state.yielded,
    expectedWindow: state.expectedWindow,
    lastActivitySource: state.lastActivitySource,
    lastActivityAt: state.lastActivityAt,
    lastHeartbeatAt: state.lastHeartbeatAt,
    deskMcpConnected: state.deskMcpConnected,
    inFlightMayContinue: state.inFlightMayContinue,
  };
}

export async function waitInterruptible(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new Error('GUI lease wait cancelled.');
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new Error('GUI lease wait cancelled.')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function validateFocusBeforeAcquire(params: {
  toolName: string;
  taskId: string;
  observeTools: Set<string>;
  focusChangingTools: Set<string>;
  focus: DesktopWindowFocusTracker;
}): { ok: boolean; error?: string } {
  if (params.observeTools.has(params.toolName) || params.focusChangingTools.has(params.toolName)) {
    return { ok: true };
  }
  if (params.focus.requiresFocusValidation || (params.focus.expectedWindow && params.focus.expectedWindow.taskId !== params.taskId)) {
    return { ok: false, error: 'RESUME_REQUIRES_FOCUS_VALIDATION: observe and validate the active task window first.' };
  }
  return { ok: true };
}
