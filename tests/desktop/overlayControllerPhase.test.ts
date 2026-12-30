import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createOverlayController } = require('../../apps/desktop/overlayController.cjs') as {
  createOverlayController: (opts: unknown) => {
    ensureWindow(): unknown;
    handleProgressEvent(evt: { type: string; payload?: Record<string, unknown> }): void;
    destroy(): void;
  };
};
const { createHumanActivityMonitor } = require('../../apps/desktop/humanActivityMonitor.cjs') as {
  createHumanActivityMonitor: (opts: unknown) => {
    sync(): void;
    stop(): void;
    setAiMouseActive(active: boolean): void;
  };
};

describe('Phase 0.5: Electron overlay phase/auth wiring & fast aiMouseActive guard', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('maps task.phase, task.progress stages, browser.auth_required and browser.auth_resumed to overlay:progress phases', () => {
    const sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    class FakeWindow {
      webContents = {
        isLoading: () => false,
        once: () => {},
        send: (channel: string, payload: Record<string, unknown>) => sent.push({ channel, payload }),
        setWindowOpenHandler: () => {},
        on: () => {},
      };
      setIgnoreMouseEvents() {}
      setAlwaysOnTop() {}
      setVisibleOnAllWorkspaces() {}
      setBounds() {}
      isDestroyed() { return false; }
      isVisible() { return true; }
      showInactive() {}
      hide() {}
      destroy() {}
      loadFile() { return Promise.resolve(); }
    }
    const screen = {
      getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 720 } }),
    };

    const ctrl = createOverlayController({
      BrowserWindow: FakeWindow,
      screen,
      getSettings: () => ({ overlayEnabled: true }),
      getDesktopControl: () => ({ lease: { owner: 'AI' } }),
    });
    ctrl.ensureWindow();

    ctrl.handleProgressEvent({ type: 'task.phase', payload: { phase: 'VERIFYING' } });
    ctrl.handleProgressEvent({ type: 'task.progress', payload: { stage: 'planning_next_step', summary: 'Plan' } });
    ctrl.handleProgressEvent({ type: 'browser.auth_required', payload: { reason: 'Zaloguj się w oknie' } });
    ctrl.handleProgressEvent({ type: 'browser.auth_resumed', payload: {} });

    const phases = sent.filter((m) => m.channel === 'overlay:progress').map((m) => m.payload.phase);
    expect(phases).toEqual(['VERIFYING', 'ANALYZING', 'WAITING_HUMAN', 'EXECUTING']);
    ctrl.destroy();
  });

  it('suppresses false-positive human takeover when setAiMouseActive(true) is set before cursor movement', async () => {
    vi.useFakeTimers();
    let cursor = { x: 0, y: 0 };
    const onHumanActivity = vi.fn();
    const monitor = createHumanActivityMonitor({
      screen: { getCursorScreenPoint: () => cursor },
      getDesktopControl: () => ({ lease: { owner: 'AI', leaseId: 'L1', aiMouseActive: false } }),
      onHumanActivity,
      pollMs: 20,
    });

    monitor.setAiMouseActive(true);
    monitor.sync();
    cursor = { x: 100, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    cursor = { x: 200, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    cursor = { x: 300, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    expect(onHumanActivity).not.toHaveBeenCalled();

    // Release override and pass grace window -> real human movement triggers takeover
    monitor.setAiMouseActive(false);
    await vi.advanceTimersByTimeAsync(450);
    cursor = { x: 400, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    cursor = { x: 500, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    cursor = { x: 600, y: 0 };
    await vi.advanceTimersByTimeAsync(25);
    expect(onHumanActivity).toHaveBeenCalledTimes(1);
    monitor.stop();
  });
});
