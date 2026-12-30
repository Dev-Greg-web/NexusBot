import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeWithFocusGuard, parseWindowInfo } from '../../modules/computer-use/desktopFocusGuard.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { createLoopRepeatGuard } from '../../modules/computer-use/loopRepeatGuard.ts';
import { OperationLifecycleTracker } from '../../modules/computer-use/operationLifecycle.ts';
import type { McpToolCallOutput } from '../../modules/computer-use/deskMcpClient.ts';

const out = (text: string): McpToolCallOutput => ({ isError: false, text, images: [], raw: {} });

describe('Focus Guard real desk-mcp payloads & launch/focus/type flow', () => {
  afterEach(() => {
    vi.useRealTimers();
    desktopControlArbiter.resetAfterEmergencyStop();
  });

  it('parses desk-mcp handle, hwnd, pid, and process fields', () => {
    expect(parseWindowInfo(JSON.stringify({ pid: 4321, process: 'Notepad', title: 'Untitled - Notepad', handle: 98765 }))).toEqual({
      title: 'Untitled - Notepad',
      id: '98765',
      pid: 4321,
      process: 'Notepad',
    });
    expect(parseWindowInfo(JSON.stringify({ ok: true, title: 'Save As', hwnd: 112233, process: 'Notepad' }))).toEqual({
      title: 'Save As',
      id: '112233',
      pid: null,
      process: 'Notepad',
    });
  });

  it('waits for launched app window after computer_launch before recording expected window', async () => {
    const taskId = `launch-flow-${Date.now()}`;
    const signal = new AbortController().signal;
    let polls = 0;
    const invoke = async (name: string) => {
      if (name === 'computer_active_window') {
        polls += 1;
        if (polls <= 2) return out(JSON.stringify({ pid: 100, process: 'chrome', title: 'NEXUS', handle: 111 }));
        return out(JSON.stringify({ pid: 200, process: 'Notepad', title: 'Untitled - Notepad', handle: 222 }));
      }
      if (name === 'computer_launch') return out(JSON.stringify({ ok: true, pid: 200 }));
      return out('ok');
    };

    const launchRes = await invokeWithFocusGuard({
      name: 'computer_launch',
      args: { path: 'notepad.exe' },
      timeoutMs: 5000,
      signal,
      taskId,
      mutating: true,
      hasActiveWindowTool: true,
      invoke,
    });
    expect(launchRes.isError).toBe(false);
    expect(desktopControlArbiter.snapshot().expectedWindow).toBe('Untitled - Notepad');
    expect(desktopControlArbiter.verifyWindow(taskId, '*Untitled - Notepad', '222', 200)).toBe(true);
    expect(desktopControlArbiter.verifyWindow(taskId, 'Save As', '333', 200)).toBe(true);
    expect(desktopControlArbiter.verifyWindow(taskId, 'Other App', '999', 999)).toBe(false);
  });

  it('supports computer_launch -> computer_focus -> computer_type with dirty title change', async () => {
    const taskId = `full-chain-${Date.now()}`;
    const signal = new AbortController().signal;
    let stage = 'browser';
    const invoke = async (name: string) => {
      if (name === 'computer_launch') { stage = 'notepad'; return out(JSON.stringify({ ok: true, pid: 555 })); }
      if (name === 'computer_focus') { stage = 'notepad'; return out(JSON.stringify({ ok: true, title: 'Untitled - Notepad', hwnd: 777, process: 'Notepad', verified: true })); }
      if (name === 'computer_active_window') {
        if (stage === 'browser') return out(JSON.stringify({ pid: 100, process: 'chrome', title: 'NEXUS', handle: 101 }));
        if (stage === 'notepad_dirty') return out(JSON.stringify({ pid: 555, process: 'Notepad', title: '*Untitled - Notepad', handle: 777 }));
        return out(JSON.stringify({ pid: 555, process: 'Notepad', title: 'Untitled - Notepad', handle: 777 }));
      }
      if (name === 'computer_type') { stage = 'notepad_dirty'; return out('typed'); }
      return out('ok');
    };

    await invokeWithFocusGuard({ name: 'computer_launch', args: { path: 'notepad.exe' }, timeoutMs: 5000, signal, taskId, mutating: true, hasActiveWindowTool: true, invoke });
    await invokeWithFocusGuard({ name: 'computer_focus', args: { title: 'Notepad' }, timeoutMs: 5000, signal, taskId, mutating: true, hasActiveWindowTool: true, invoke });
    const type1 = await invokeWithFocusGuard({ name: 'computer_type', args: { text: 'NEXUS' }, timeoutMs: 5000, signal, taskId, mutating: true, hasActiveWindowTool: true, invoke });
    const type2 = await invokeWithFocusGuard({ name: 'computer_type', args: { text: ' TEST' }, timeoutMs: 5000, signal, taskId, mutating: true, hasActiveWindowTool: true, invoke });
    expect(type1.text).toBe('typed');
    expect(type2.text).toBe('typed');
  });
});

describe('LoopRepeatGuard & OperationLifecycle retry safety', () => {
  it('blocks blind retry of preflight-blocked computer_type, allows retry after computer_focus succeeds', () => {
    const guard = createLoopRepeatGuard();
    guard.beginBatch();
    expect(guard.canExecute('computer_type', 'computer_type:abc', false)).toBe(true);
    guard.recordAttempt('computer_type', 'computer_type:abc');
    guard.recordResult('computer_type', 'computer_type:abc', false, true, { preflightBlocked: true });

    // Blind consecutive retry without state change is rejected
    guard.beginBatch();
    expect(guard.canExecute('computer_type', 'computer_type:abc', false)).toBe(false);

    // After computer_focus succeeds, preflight-blocked computer_type may run again
    guard.recordAttempt('computer_focus', 'computer_focus:notepad');
    guard.recordResult('computer_focus', 'computer_focus:notepad', true, true);
    guard.beginBatch();
    expect(guard.canExecute('computer_type', 'computer_type:abc', false)).toBe(true);
  });

  it('allows repeated computer_key across distinct execution turns while blocking same-turn duplicates and UNKNOWN retries', () => {
    const tracker = new OperationLifecycleTracker();
    const op1 = tracker.create({ taskId: 't1', executionId: 't1:turn-0', toolName: 'computer_key', args: { key: 'Return' }, mutating: true });
    tracker.markValidated(op1.operationId);
    tracker.markDispatched(op1.operationId);
    tracker.markRunning(op1.operationId);
    tracker.markSucceeded(op1.operationId, { verified: true, evidence: 'ok' });

    // Same executionId duplicate is blocked
    const dup = tracker.create({ taskId: 't1', executionId: 't1:turn-0', toolName: 'computer_key', args: { key: 'Return' }, mutating: true });
    expect(() => tracker.markValidated(dup.operationId)).toThrow('DUPLICATE_DISPATCH');

    // New turn executionId is allowed
    const nextTurn = tracker.create({ taskId: 't1', executionId: 't1:turn-2', toolName: 'computer_key', args: { key: 'Return' }, mutating: true });
    expect(tracker.markValidated(nextTurn.operationId).state).toBe('VALIDATED');

    // UNKNOWN outcome still blocks retry even in a new turn
    tracker.markDispatched(nextTurn.operationId);
    tracker.markUnknown(nextTurn.operationId, 'pipe lost');
    const afterUnknown = tracker.create({ taskId: 't1', executionId: 't1:turn-3', toolName: 'computer_key', args: { key: 'Return' }, mutating: true });
    expect(() => tracker.markValidated(afterUnknown.operationId)).toThrow('UNKNOWN_OUTCOME_RETRY_BLOCKED');
  });
});
