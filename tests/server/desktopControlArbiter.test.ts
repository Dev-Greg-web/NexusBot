import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import type { DesktopControlMode } from '../../shared/contracts/computerUseTypes.ts';
import { executeLocalFsTool } from '../../modules/computer-use/localFileService.ts';
import { executeLocalShellTool } from '../../modules/computer-use/localShellService.ts';

function makeMutableArbiter(initialMode: DesktopControlMode, sample?: (now?: number) => number | null) {
  let mode: DesktopControlMode = initialMode;
  const arbiter = new DesktopControlArbiter(sample, () => ({ desktopControlMode: mode, desktopIdleThresholdMs: 500 }));
  arbiter.handleDeskMcpConnected();
  return {
    arbiter,
    setMode(next: DesktopControlMode) {
      mode = next;
      arbiter.setMode(next);
    },
  };
}

function makeArbiter(mode: DesktopControlMode, sample: (now?: number) => number | null) {
  return makeMutableArbiter(mode, sample).arbiter;
}

function runApproved<T>(arbiter: DesktopControlArbiter, taskId: string, toolName: string, action: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  const executionId = `run-${taskId}`;
  const authorization = arbiter.authorize(taskId, executionId, toolName);
  return arbiter.run(taskId, toolName, signal, action, authorization, executionId);
}

describe('Cooperative Desktop Control arbitration', () => {
  afterEach(() => vi.useRealTimers());

  it('does not take control on start or dispatch a GUI action without explicit one-use consent', async () => {
    const arbiter = makeArbiter('cooperative', () => Date.now());
    let dispatches = 0;
    await expect(arbiter.run('task-a', 'computer_click', undefined, async () => { dispatches += 1; return 'bad'; })).rejects.toThrow('GUI_PERMISSION_REQUIRED');
    expect(dispatches).toBe(0);
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null });
  });

  it('lets passive desktop observations run without a lease', async () => {
    const arbiter = makeArbiter('cooperative', () => Date.now());
    await expect(arbiter.run('task-a', 'computer_screenshot', undefined, async () => 'screen')).resolves.toBe('screen');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null });
  });

  it('requires a one-use authorization bound to the task, run, and exact operation before dispatch', async () => {
    const arbiter = makeArbiter('cooperative', () => Date.now());
    let dispatches = 0;
    const action = async () => { dispatches += 1; return 'clicked'; };
    const wrongTask = arbiter.authorize('task-b', 'run-a', 'computer_click');
    await expect(arbiter.run('task-a', 'computer_click', undefined, action, wrongTask, 'run-a')).rejects.toThrow('GUI_PERMISSION_INVALID');
    const wrongRun = arbiter.authorize('task-a', 'run-b', 'computer_click');
    await expect(arbiter.run('task-a', 'computer_click', undefined, action, wrongRun, 'run-a')).rejects.toThrow('GUI_PERMISSION_INVALID');
    const wrongOperation = arbiter.authorize('task-a', 'run-a', 'computer_type');
    await expect(arbiter.run('task-a', 'computer_click', undefined, action, wrongOperation, 'run-a')).rejects.toThrow('GUI_PERMISSION_INVALID');
    expect(dispatches).toBe(0);
    const authorization = arbiter.authorize('task-a', 'run-a', 'computer_click');
    await expect(arbiter.run('task-a', 'computer_click', undefined, action, authorization, 'run-a')).resolves.toBe('clicked');
    expect(dispatches).toBe(1);
    await expect(arbiter.run('task-a', 'computer_click', undefined, action, authorization, 'run-a')).rejects.toThrow('GUI_PERMISSION_INVALID');
  });

  it('serializes separately approved actions and releases the lease after each action', async () => {
    const arbiter = makeArbiter('ai_control', () => Date.now());
    let active = 0;
    let maxActive = 0;
    const action = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return 'ok';
    };
    await Promise.all([
      runApproved(arbiter, 'task-a', 'computer_click', action),
      runApproved(arbiter, 'task-a', 'computer_key', action),
    ]);
    expect(maxActive).toBe(1);
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', taskId: null, leaseId: null });
  });

  it('does not treat an input timestamp as approval or human takeover', async () => {
    let inputAt = Date.now() - 3000;
    const arbiter = makeArbiter('cooperative', () => (inputAt += 500));
    await arbiter.run('task-a', 'computer_screenshot', undefined, async () => 'screen');
    await expect(arbiter.run('task-a', 'computer_click', undefined, async () => 'bad')).rejects.toThrow('GUI_PERMISSION_REQUIRED');
    await expect(runApproved(arbiter, 'task-a', 'computer_click', async () => 'clicked')).resolves.toBe('clicked');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'IDLE', leaseId: null, yielded: false });
  });

  it('invalidates GUI permission in User Control while leaving background Filesystem/Shell work unblocked', async () => {
    const { arbiter, setMode } = makeMutableArbiter('cooperative');
    setMode('user_control');
    await expect(runApproved(arbiter, 'task-a', 'computer_click', async () => 'bad')).rejects.toThrow('USER_CONTROL_ACTIVE');
    expect(arbiter.snapshot('user_control')).toMatchObject({ owner: 'USER', leaseId: null, yielded: true });

    const fsRes = executeLocalFsTool('fs_list_dir', { path: process.cwd() }, [process.cwd()]);
    expect(fsRes.ok).toBe(true);
    const shellRes = await executeLocalShellTool('shell_exec', { command: 'Write-Output nexus-ok' }, { approvedDirs: [process.cwd()] });
    expect(shellRes.ok).toBe(true);
  });

  it('reclaim aborts an active action and prevents the next action without new approval', async () => {
    const arbiter = makeArbiter('cooperative', () => Date.now());
    let dispatches = 0;
    const first = arbiter.run('task-a', 'computer_click', undefined, async (signal) => {
      dispatches += 1;
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      throw signal.reason;
    }, arbiter.authorize('task-a', 'run-a', 'computer_click'), 'run-a');
    await vi.waitFor(() => expect(arbiter.snapshot().owner).toBe('AI'));
    const reclaimed = arbiter.reclaimByUser();
    expect(reclaimed.inFlightMayContinue).toBe(false);
    await expect(first).rejects.toThrow('USER_RECLAIMED_CONTROL');
    await expect(arbiter.run('task-a', 'computer_click', undefined, async () => { dispatches += 1; return 'bad'; })).rejects.toThrow('GUI_PERMISSION_REQUIRED');
    expect(dispatches).toBe(1);
    expect(arbiter.snapshot()).toMatchObject({ owner: 'USER', leaseId: null, yielded: true });
  });

  it('requires fresh observation and focus validation after User Control before a newly approved action', async () => {
    const { arbiter, setMode } = makeMutableArbiter('cooperative');
    await runApproved(arbiter, 'task-a', 'computer_click', async () => 'ok');
    setMode('user_control');
    setMode('cooperative');
    expect(arbiter.snapshot()).toMatchObject({ owner: 'PAUSED', leaseId: null, yielded: true });
    await expect(runApproved(arbiter, 'task-a', 'computer_click', async () => 'bad')).rejects.toThrow('RESUME_REQUIRES_FOCUS_VALIDATION');

    await arbiter.run('task-a', 'computer_screenshot', undefined, async () => 'fresh screen');
    await expect(runApproved(arbiter, 'task-a', 'computer_click', async () => 'bad')).rejects.toThrow('RESUME_REQUIRES_FOCUS_VALIDATION');
    arbiter.observeWindow('task-a', 'PowerPoint', 'win-1');
    expect(arbiter.verifyWindow('task-a', 'PowerPoint', 'win-1')).toBe(true);
    await expect(runApproved(arbiter, 'task-a', 'computer_click', async () => 'ok')).resolves.toBe('ok');
    expect(arbiter.snapshot().owner).toBe('IDLE');
  });

  it('invalidates authorization and lease on Emergency Stop', async () => {
    const arbiter = makeArbiter('ai_control', () => Date.now());
    await runApproved(arbiter, 'task-a', 'computer_click', async () => 'ok');
    const staleAuthorization = arbiter.authorize('task-a', 'run-task-a', 'computer_click');
    arbiter.emergencyStop();
    expect(arbiter.snapshot()).toMatchObject({ owner: 'STOPPED', leaseId: null, yielded: true });
    await expect(arbiter.run('task-a', 'computer_click', undefined, async () => 'bad', staleAuthorization)).rejects.toThrow('EMERGENCY_STOP_ACTIVE');
  });

  it('blocks a changed active window and requires a task window to be observed first', async () => {
    const arbiter = makeArbiter('ai_control', () => Date.now());
    expect(arbiter.verifyWindow('task-a', 'PowerPoint', 'window-1')).toBe(false);
    expect(arbiter.snapshot()).toMatchObject({ owner: 'PAUSED', expectedWindow: 'PowerPoint', yielded: true });
    arbiter.observeWindow('task-a', 'PowerPoint', 'window-1');
    expect(arbiter.verifyWindow('task-a', 'PowerPoint', 'window-1')).toBe(true);
    expect(arbiter.verifyWindow('task-a', 'Browser', 'window-2')).toBe(false);
    expect(arbiter.snapshot().reason).toMatch(/FOCUS_CHANGED: active window changed/);
  });
});
