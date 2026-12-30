import { describe, expect, it } from 'vitest';
import { invokeWithFocusGuard } from '../../modules/computer-use/desktopFocusGuard.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import type { McpToolCallOutput } from '../../modules/computer-use/deskMcpClient.ts';

const output = (text: string): McpToolCallOutput => ({ isError: false, text, images: [], raw: {} });

describe('desk-mcp active-window guard', () => {
  it('checks the observed task window before dispatching a mutating action', async () => {
    const taskId = `focus-ok-${Date.now()}`;
    desktopControlArbiter.observeWindow(taskId, 'PowerPoint', 'win-1');
    const calls: string[] = [];
    const result = await invokeWithFocusGuard({
      name: 'computer_click', args: { x: 10, y: 20 }, timeoutMs: 1000, signal: new AbortController().signal,
      taskId, mutating: true, hasActiveWindowTool: true,
      invoke: async (name) => { calls.push(name); return name === 'computer_active_window' ? output('{"title":"PowerPoint","windowId":"win-1"}') : output('clicked'); },
    });
    expect(result.text).toBe('clicked');
    expect(calls).toEqual(['computer_active_window', 'computer_click']);
  });

  it('blocks dispatch when the foreground window changed', async () => {
    const taskId = `focus-changed-${Date.now()}`;
    desktopControlArbiter.observeWindow(taskId, 'PowerPoint', 'win-1');
    const calls: string[] = [];
    await expect(invokeWithFocusGuard({
      name: 'computer_type', args: { text: 'not sent' }, timeoutMs: 1000, signal: new AbortController().signal,
      taskId, mutating: true, hasActiveWindowTool: true,
      invoke: async (name) => { calls.push(name); return output('{"title":"Browser","windowId":"win-2"}'); },
    })).rejects.toThrow('FOCUS_CHANGED');
    expect(calls).toEqual(['computer_active_window']);
  });

  it('uses a read-only preflight observation as the focus context for the approved action', async () => {
    const taskId = `focus-preflight-${Date.now()}`;
    const signal = new AbortController().signal;
    const calls: string[] = [];
    const observed = await invokeWithFocusGuard({
      name: 'computer_active_window', args: {}, timeoutMs: 1000, signal, taskId,
      mutating: false, hasActiveWindowTool: true,
      invoke: async (name) => { calls.push(name); return output('{"title":"Notepad","windowId":"notepad-1"}'); },
    });
    expect(observed.isError).toBe(false);

    const action = await invokeWithFocusGuard({
      name: 'computer_type', args: { text: 'approved text' }, timeoutMs: 1000, signal, taskId,
      mutating: true, hasActiveWindowTool: true,
      invoke: async (name) => { calls.push(name); return name === 'computer_active_window'
        ? output('{"title":"Notepad","windowId":"notepad-1"}')
        : output('typed'); },
    });
    expect(action.text).toBe('typed');
    expect(calls).toEqual(['computer_active_window', 'computer_active_window', 'computer_type']);
  });

  it('records an explicitly approved focus transition as the new guarded task window', async () => {
    const taskId = `focus-approved-transition-${Date.now()}`;
    desktopControlArbiter.observeWindow(taskId, 'Notepad', 'notepad-1');
    const calls: string[] = [];
    const result = await invokeWithFocusGuard({
      name: 'computer_focus', args: { windowId: 'browser-1' }, timeoutMs: 1000,
      signal: new AbortController().signal, taskId, mutating: true, hasActiveWindowTool: true,
      invoke: async (name) => {
        calls.push(name);
        return name === 'computer_active_window'
          ? output('{"title":"Browser","windowId":"browser-1"}')
          : output('focused');
      },
    });
    expect(result.text).toBe('focused');
    expect(calls).toEqual(['computer_focus', 'computer_active_window']);
    expect(desktopControlArbiter.snapshot().expectedWindow).toBe('Browser');
  });

  it('does not replace the saved task window when an AI observation sees another app', async () => {
    const taskId = `focus-observe-${Date.now()}`;
    desktopControlArbiter.observeWindow(taskId, 'PowerPoint', 'win-1');
    const signal = new AbortController().signal;
    await expect(invokeWithFocusGuard({
      name: 'computer_active_window', args: {}, timeoutMs: 1000, signal, taskId,
      mutating: false, hasActiveWindowTool: true,
      invoke: async () => output('{"title":"Racing Game","windowId":"win-2"}'),
    })).rejects.toThrow('FOCUS_CHANGED');
    expect(desktopControlArbiter.snapshot()).toMatchObject({ owner: 'PAUSED', yielded: true, expectedWindow: 'PowerPoint' });

    await expect(invokeWithFocusGuard({
      name: 'computer_active_window', args: {}, timeoutMs: 1000, signal, taskId,
      mutating: false, hasActiveWindowTool: true,
      invoke: async () => output('{"title":"PowerPoint","windowId":"win-1"}'),
    })).resolves.toMatchObject({ text: '{"title":"PowerPoint","windowId":"win-1"}' });
  });
});
