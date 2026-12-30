import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopControlArbiter, type DesktopControlTiming } from '../../shared/desktop-control/desktopControlArbiter.ts';
import type { DesktopControlMode } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

function makeArbiter(initialMode: DesktopControlMode = 'ai_control', timing?: DesktopControlTiming) {
  let mode = initialMode;
  const arbiter = new DesktopControlArbiter(undefined, () => ({ desktopControlMode: mode, desktopIdleThresholdMs: 500 }), timing);
  arbiter.handleDeskMcpConnected();
  return {
    arbiter,
    setMode(next: DesktopControlMode) { mode = next; arbiter.setMode(next); },
  };
}

function runApproved<T>(arbiter: DesktopControlArbiter, taskId: string, toolName: string, action: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  const executionId = `run-${taskId}`;
  return arbiter.run(taskId, toolName, signal, action, arbiter.authorize(taskId, executionId, toolName), executionId);
}

describe('DesktopControlArbiter hardening', () => {
  afterEach(() => { vi.useRealTimers(); killSwitch.release(); });

  it('does not infer consent from injected events and keeps an approved operation bounded', async () => {
    const { arbiter } = makeArbiter('cooperative');
    await runApproved(arbiter, 'task-1', 'computer_click', async () => {
      arbiter.reportActivity({ source: 'nexus_automation', kind: 'mouse_click', injected: true, taskId: 'task-1' });
      return 'clicked';
    });
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null, lastActivitySource: 'nexus_automation' });
    await expect(arbiter.run('task-1', 'computer_type', undefined, async () => 'bad')).rejects.toThrow('GUI_PERMISSION_REQUIRED');
  });

  it('treats a verified human reclaim as USER control and ignores injected human events', async () => {
    const { arbiter } = makeArbiter('cooperative');
    await runApproved(arbiter, 'task-1', 'computer_click', async () => 'ok');
    arbiter.reportActivity({ source: 'human_input', kind: 'mouse_move', injected: true });
    expect(arbiter.snapshot().owner).toBe('IDLE');
    arbiter.reclaimByUser('keyboard reclaim');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'USER', leaseId: null, yielded: true });
    await expect(runApproved(arbiter, 'task-1', 'computer_type', async () => 'bad')).rejects.toThrow('RESUME_REQUIRES_FOCUS_VALIDATION');
  });

  it('pauses on external process activity without claiming false user takeover', async () => {
    const { arbiter } = makeArbiter('cooperative');
    await runApproved(arbiter, 'task-1', 'computer_click', async () => 'ok');
    arbiter.reportActivity({ source: 'external_process', kind: 'window_focus', detail: 'OS updater popup' });
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null, lastActivitySource: 'external_process' });
    expect(arbiter.snapshot().reason).not.toContain('USER_TAKEOVER');
  });

  it('serializes separately approved tasks and returns the desktop to IDLE after both actions', async () => {
    const { arbiter } = makeArbiter('ai_control');
    let active = 0;
    let maxActive = 0;
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const first = runApproved(arbiter, 'task-a', 'computer_click', async () => {
      active += 1; maxActive = Math.max(maxActive, active);
      await firstDone;
      active -= 1;
      return 'first-ok';
    });
    await vi.waitFor(() => expect(arbiter.snapshot().owner).toBe('AI'));
    const second = runApproved(arbiter, 'task-b', 'computer_click', async () => {
      active += 1; maxActive = Math.max(maxActive, active);
      active -= 1;
      return 'second-ok';
    });
    releaseFirst();
    await expect(first).resolves.toBe('first-ok');
    await expect(second).resolves.toBe('second-ok');
    expect(maxActive).toBe(1);
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null });
  });

  it('requires observation and focus checks after desk-mcp reconnect', async () => {
    const { arbiter } = makeArbiter('cooperative');
    await runApproved(arbiter, 'task-1', 'computer_click', async () => 'ok');
    arbiter.handleDeskMcpDisconnect('stdio pipe closed');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'PAUSED', leaseId: null, deskMcpConnected: false, yielded: true });
    await expect(arbiter.run('task-1', 'computer_screenshot', undefined, async () => 'fail')).rejects.toThrow('DESK_MCP_DISCONNECTED');
    arbiter.handleDeskMcpConnected();
    await expect(runApproved(arbiter, 'task-1', 'computer_click', async () => 'bad')).rejects.toThrow('RESUME_REQUIRES_FOCUS_VALIDATION');
    await arbiter.run('task-1', 'computer_screenshot', undefined, async () => 'screen');
    arbiter.observeWindow('task-1', 'Notepad', 'w1');
    expect(arbiter.verifyWindow('task-1', 'Notepad', 'w1')).toBe(true);
    await expect(runApproved(arbiter, 'task-1', 'computer_click', async () => 'ok')).resolves.toBe('ok');
  });

  it('renews only an in-flight lease and releases it after the approved action settles', async () => {
    vi.useFakeTimers();
    const { arbiter } = makeArbiter('ai_control', { leaseMs: 120, heartbeatMs: 40 });
    const runPromise = runApproved(arbiter, 'task-1', 'computer_click', async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return 'done';
    });
    await vi.advanceTimersByTimeAsync(10);
    const initialSnap = arbiter.snapshot();
    expect(initialSnap.leaseId).not.toBeNull();
    expect(arbiter.heartbeat('task-1', 'stale-lease-id')).toBe(false);
    await vi.advanceTimersByTimeAsync(210);
    await expect(runPromise).resolves.toBe('done');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null });
    expect(arbiter.snapshot().lastHeartbeatAt).toBeGreaterThan(initialSnap.grantedAt ?? 0);
  });

  it('enforces Emergency Stop and cannot restart an observation or action', async () => {
    const { arbiter } = makeArbiter('ai_control');
    await runApproved(arbiter, 'task-1', 'computer_click', async () => 'ok');
    arbiter.emergencyStop();
    await expect(arbiter.run('task-1', 'computer_screenshot', undefined, async () => 'bad')).rejects.toThrow('EMERGENCY_STOP_ACTIVE');
    await expect(runApproved(arbiter, 'task-1', 'computer_click', async () => 'bad')).rejects.toThrow('EMERGENCY_STOP_ACTIVE');
    expect(arbiter.reportActivity({ source: 'human_input', kind: 'mouse_click' }).owner).toBe('STOPPED');
    expect(arbiter.recoverAfterError('try recover').owner).toBe('STOPPED');
  });

  it('releases leases after errors and preserves USER ownership', async () => {
    const { arbiter, setMode } = makeArbiter('cooperative');
    await expect(runApproved(arbiter, 'task-1', 'computer_click', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null });
    expect(arbiter.recoverAfterError('reset after error')).toMatchObject({ owner: 'PAUSED', leaseId: null, yielded: true });
    setMode('user_control');
    await expect(runApproved(arbiter, 'task-1', 'computer_click', async () => 'bad')).rejects.toThrow('USER_CONTROL_ACTIVE');
    expect(arbiter.snapshot().owner).toBe('USER');
  });
});
