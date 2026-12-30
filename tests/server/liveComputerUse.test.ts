import { describe, expect, it, vi, afterEach } from 'vitest';
import { LiveDesktopObserver, type DesktopSnapshotSample } from '../../modules/computer-use/liveDesktopObserver.ts';
import { verifyPostActionEffect } from '../../modules/computer-use/postActionVerifier.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';

describe('Stage 3: LiveDesktopObserver & PostActionVerifier', () => {
  afterEach(() => {
    screenshotFreshness.clearAll();
    vi.useRealTimers();
  });

  it('extends screenshot freshness when active window and screen hash stay unchanged', async () => {
    screenshotFreshness.recordCapture('task-live-1', 'Notepad', 1000);
    const sample = vi.fn<() => Promise<DesktopSnapshotSample | null>>().mockResolvedValue({
      activeWindow: 'Notepad',
      windowId: 'hwnd-1',
      pid: 100,
      screenHash: 'hash-abc',
      capturedAt: 10_000,
    });

    const obs = new LiveDesktopObserver({ taskId: 'task-live-1', sample });
    obs.start({ activeWindow: 'Notepad', windowId: 'hwnd-1', pid: 100, screenHash: 'hash-abc', capturedAt: 1000 });
    const delta = await obs.tick();
    obs.stop();

    expect(delta).toBeNull();
    expect(screenshotFreshness.check('task-live-1', 'Notepad', 20_000).fresh).toBe(true);
  });

  it('detects same-PID child dialog appearing during thinking wait', async () => {
    const onDelta = vi.fn();
    const obs = new LiveDesktopObserver({
      taskId: 'task-live-2',
      onDelta,
      sample: async () => ({
        activeWindow: 'Save As',
        windowId: 'hwnd-dialog',
        pid: 420,
        screenHash: 'hash-2',
        capturedAt: Date.now(),
      }),
    });

    obs.start({ activeWindow: 'Untitled - Notepad', windowId: 'hwnd-main', pid: 420, screenHash: 'hash-1', capturedAt: Date.now() });
    const delta = await obs.tick();
    obs.stop();

    expect(delta).not.toBeNull();
    expect(delta?.samePidDialogDetected).toBe(true);
    expect(onDelta).toHaveBeenCalledTimes(1);
    const pending = obs.consumePendingDelta();
    expect(pending?.samePidDialogDetected).toBe(true);
    expect(obs.consumePendingDelta()).toBeNull();
    expect(obs.formatDeltaForPrompt(pending!)).toContain('DESKTOP CHANGED DURING THINKING');
  });

  it('distinguishes real GUI effect from no-op click in verifyPostActionEffect', () => {
    const base: DesktopSnapshotSample = {
      activeWindow: 'Browser',
      windowId: 'hwnd-1',
      pid: 10,
      screenHash: 'hash-1',
      capturedAt: 1000,
    };

    const noOp = verifyPostActionEffect({ toolName: 'computer_click', before: base, after: { ...base, capturedAt: 1500 } });
    expect(noOp.effectDetected).toBe(false);
    expect(noOp.summary).toContain('No visible desktop change');

    const changed = verifyPostActionEffect({
      toolName: 'computer_click',
      before: base,
      after: { ...base, screenHash: 'hash-2', capturedAt: 1500 },
    });
    expect(changed.effectDetected).toBe(true);
    expect(changed.hashChanged).toBe(true);
  });
});
