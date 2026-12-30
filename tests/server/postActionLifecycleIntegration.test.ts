import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { operationLifecycle } from '../../modules/computer-use/operationLifecycle.ts';
import {
  clearDesktopSnapshot,
  computeScreenHash,
  reconcileUnknownOnObservation,
  verifyAndConfirmOperation,
} from '../../modules/computer-use/postActionExecution.ts';
import { DeskMcpManager, type DeskMcpClientLike } from '../../modules/computer-use/deskMcpManager.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

describe('Phase 0.2: operationLifecycle UNKNOWN resolution, pruning & observe serialization', () => {
  beforeEach(() => {
    operationLifecycle.resetForTesting();
    killSwitch.release();
    desktopControlArbiter.resetAfterEmergencyStop();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    killSwitch.release();
    operationLifecycle.resetForTesting();
    clearDesktopSnapshot('task-post-1');
    clearDesktopSnapshot('task-post-2');
  });

  it('transitions mutating UNKNOWN -> SUCCEEDED when post-action effect is verified', () => {
    const op = operationLifecycle.create({
      taskId: 'task-post-1',
      toolName: 'computer_click',
      args: { x: 100, y: 200 },
      mutating: true,
    });
    operationLifecycle.markValidated(op.operationId);
    operationLifecycle.markDispatched(op.operationId);
    operationLifecycle.markRunning(op.operationId);
    operationLifecycle.markSucceeded(op.operationId, { verified: false, evidence: 'awaiting verification' });

    expect(operationLifecycle.hasUncertainTaskOperation('task-post-1')).toBe(true);

    const res = verifyAndConfirmOperation({
      toolName: 'computer_click',
      taskId: 'task-post-1',
      operationId: op.operationId,
      outputText: 'clicked',
      isError: false,
      before: { activeWindow: 'App', windowId: 'h1', pid: 1, screenHash: 'aaa', capturedAt: 1 },
      after: { activeWindow: 'Dialog', windowId: 'h2', pid: 1, screenHash: 'aaa', capturedAt: 2 },
      args: { x: 100, y: 200 },
    });

    expect(res.verified).toBe(true);
    expect(res.operationState).toBe('SUCCEEDED');
    expect(operationLifecycle.hasUncertainTaskOperation('task-post-1')).toBe(false);
    expect(operationLifecycle.get(op.operationId)?.state).toBe('SUCCEEDED');
  });

  it('keeps no-op mutating action UNKNOWN, blocks blind retry, then resolves on later observation delta', () => {
    const op = operationLifecycle.create({
      taskId: 'task-post-2',
      toolName: 'computer_click',
      args: { x: 10, y: 10 },
      mutating: true,
    });
    operationLifecycle.markValidated(op.operationId);
    operationLifecycle.markDispatched(op.operationId);
    operationLifecycle.markRunning(op.operationId);
    operationLifecycle.markSucceeded(op.operationId, { verified: false });

    const before = { activeWindow: 'App', windowId: 'h1', pid: 1, screenHash: computeScreenHash('frame1'), capturedAt: 1 };
    const noOp = verifyAndConfirmOperation({
      toolName: 'computer_click',
      taskId: 'task-post-2',
      operationId: op.operationId,
      outputText: 'clicked',
      isError: false,
      before,
      after: { ...before, capturedAt: 2 },
      args: { x: 10, y: 10 },
    });

    expect(noOp.verified).toBe(false);
    expect(noOp.operationState).toBe('UNKNOWN');
    expect(noOp.warning).toContain('No visible desktop change');

    const dup = operationLifecycle.create({
      taskId: 'task-post-2',
      toolName: 'computer_click',
      args: { x: 10, y: 10 },
      mutating: true,
    });
    expect(() => operationLifecycle.markValidated(dup.operationId)).toThrow('UNKNOWN_OUTCOME_RETRY_BLOCKED');

    const resolved = reconcileUnknownOnObservation(
      'task-post-2',
      { ...before, screenHash: computeScreenHash('frame2'), capturedAt: 3 },
      before,
    );
    expect(resolved).toBe(1);
    expect(operationLifecycle.hasUncertainTaskOperation('task-post-2')).toBe(false);
  });

  it('prunes terminal task records and caps memory footprint', () => {
    for (let i = 0; i < 10; i += 1) {
      const op = operationLifecycle.create({
        taskId: 'prune-task',
        toolName: 'computer_active_window',
        args: { i },
        mutating: false,
      });
      operationLifecycle.markValidated(op.operationId);
      operationLifecycle.markDispatched(op.operationId);
      operationLifecycle.markRunning(op.operationId);
      operationLifecycle.markSucceeded(op.operationId, { verified: true });
    }
    expect(operationLifecycle.pruneTask('prune-task')).toBe(10);
    expect(operationLifecycle.size()).toBe(0);
  });

  it('routes non-mutating observe tools beyond the original 4 through desktopControlArbiter', async () => {
    let connected = false;
    const mockClient: DeskMcpClientLike = {
      setOnClose: () => {},
      isConnected: () => connected,
      connect: async () => { connected = true; },
      disconnect: async () => { connected = false; },
      listTools: async () => [
        { name: 'computer_ocr', description: 'ocr', inputSchema: { type: 'object' } },
      ],
      callTool: async () => ({ isError: false, text: '{"text":"ok"}', images: [], raw: {} }),
    };
    const mgr = new DeskMcpManager({ client: mockClient, isInstalledFn: () => true, autoReconnect: false });
    await mgr.start();

    const runSpy = vi.spyOn(desktopControlArbiter, 'run');
    const out = await mgr.callTool('computer_ocr', { region: '0,0,100,100' }, { taskId: 'obs-1' });
    expect(out.isError).toBe(false);
    expect(out.operationId).toBeTruthy();
    expect(out.operationState).toBe('SUCCEEDED');
    expect(runSpy).toHaveBeenCalledWith('obs-1', 'computer_ocr', expect.anything(), expect.any(Function));
  });
});
