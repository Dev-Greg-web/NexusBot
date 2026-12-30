import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { TaskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';
import { buildTargetAnnotation, isMutatingComputerTool, LiveToolBridge } from '../../modules/nexus-live/liveToolBridge.ts';
import { LiveVisionService, MIN_CONTINUOUS_INTERVAL_MS } from '../../modules/nexus-live/liveVisionService.ts';
import type { LiveAnnotation } from '../../modules/nexus-live/liveTypes.ts';

function okScreenshot(data: string): ComputerToolResult {
  return {
    ok: true,
    status: 'verified',
    toolName: 'computer_screenshot',
    source: 'desk_mcp',
    text: 'ok',
    images: [{ mimeType: 'image/jpeg', data }],
    verified: true,
    durationMs: 12,
  };
}

function okClick(toolName = 'computer_click'): ComputerToolResult {
  return { ok: true, status: 'verified', toolName, source: 'desk_mcp', text: 'clicked', verified: true, durationMs: 8 };
}

describe('LiveVisionService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('delta-throttles unchanged frames and increments framesSkippedUnchanged', async () => {
    const captureScreenshot = vi.fn()
      .mockResolvedValueOnce(okScreenshot('frame-A'))
      .mockResolvedValueOnce(okScreenshot('frame-A'))
      .mockResolvedValueOnce(okScreenshot('frame-B'));
    const frames: boolean[] = [];

    const service = new LiveVisionService({
      sessionId: 's1',
      mode: 'on_demand',
      onFrame: (r) => frames.push(r.skipped),
      deps: {
        captureScreenshot,
        getActiveWindow: () => 'VS Code',
        isEmergencyStopped: () => false,
        registerKillHook: () => () => {},
      },
    });
    service.start();

    const r1 = await service.captureNow();
    const r2 = await service.captureNow();
    const r3 = await service.captureNow();

    expect(r1.skipped).toBe(false);
    expect(r2.skipped).toBe(true);
    expect(r2.reason).toBe('unchanged');
    expect(r3.skipped).toBe(false);
    expect(frames).toEqual([false, true, false]);
    expect(service.getMetrics().framesCaptured).toBe(2);
    expect(service.getMetrics().framesSkippedUnchanged).toBe(1);
    service.stop();
  });

  it('enforces privacy pause (clears cached frame & halts capture)', async () => {
    const captureScreenshot = vi.fn().mockResolvedValue(okScreenshot('secret-frame'));
    const service = new LiveVisionService({
      sessionId: 's2',
      mode: 'on_demand',
      deps: {
        captureScreenshot,
        getActiveWindow: () => 'Notepad',
        isEmergencyStopped: () => false,
        registerKillHook: () => () => {},
      },
    });
    service.start();
    await service.captureNow();
    expect(service.getCachedFrame()).not.toBeNull();

    service.setPrivacyPaused(true);
    expect(service.getStatus()).toBe('privacy_paused');
    expect(service.getCachedFrame()).toBeNull();

    const pausedRes = await service.captureNow();
    expect(pausedRes.skipped).toBe(true);
    expect(pausedRes.reason).toBe('privacy_paused');
    expect(captureScreenshot).toHaveBeenCalledTimes(1);
    service.stop();
  });

  it('skips sensitive excluded windows (case-insensitive substring match)', async () => {
    const captureScreenshot = vi.fn().mockResolvedValue(okScreenshot('bank-frame'));
    let activeWin = 'My KeePass Vault';
    const service = new LiveVisionService({
      sessionId: 's3',
      mode: 'on_demand',
      excludedWindowPatterns: ['keepass', 'bank'],
      deps: {
        captureScreenshot,
        getActiveWindow: () => activeWin,
        isEmergencyStopped: () => false,
        registerKillHook: () => () => {},
      },
    });
    service.start();

    const r1 = await service.captureNow();
    expect(r1.skipped).toBe(true);
    expect(r1.reason).toBe('excluded_window');
    expect(captureScreenshot).not.toHaveBeenCalled();

    activeWin = 'Online Banking Portal';
    const r2 = await service.captureNow();
    expect(r2.skipped).toBe(true);
    expect(r2.reason).toBe('excluded_window');
    expect(captureScreenshot).not.toHaveBeenCalled();

    activeWin = 'Calculator';
    const r3 = await service.captureNow();
    expect(r3.skipped).toBe(false);
    expect(captureScreenshot).toHaveBeenCalledTimes(1);
    service.stop();
  });

  it('clamps continuous interval to >=1500ms and stops timers on killSwitch', async () => {
    vi.useFakeTimers();
    let killHook: ((r: string) => void) | undefined;
    const captureScreenshot = vi.fn().mockResolvedValue(okScreenshot('tick-1'));
    const service = new LiveVisionService({
      sessionId: 's4',
      mode: 'continuous',
      continuousIntervalMs: 300,
      deps: {
        captureScreenshot,
        getActiveWindow: () => 'Terminal',
        isEmergencyStopped: () => false,
        registerKillHook: (hook) => { killHook = hook; return () => { killHook = undefined; }; },
      },
    });
    expect(service.getIntervalMs()).toBe(MIN_CONTINUOUS_INTERVAL_MS);

    service.start();
    await vi.advanceTimersByTimeAsync(1499);
    expect(captureScreenshot).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(10);
    expect(captureScreenshot).toHaveBeenCalledTimes(1);

    expect(killHook).toBeDefined();
    killHook!('Emergency Stop test');
    expect(service.getStatus()).toBe('off');
    await vi.advanceTimersByTimeAsync(5000);
    expect(captureScreenshot).toHaveBeenCalledTimes(1);
  });
});

describe('LiveToolBridge', () => {
  it('blocks mutating GUI calls without consent', async () => {
    const executeTool = vi.fn().mockResolvedValue(okClick());
    const coord = new TaskResourceCoordinator();
    const bridge = new LiveToolBridge({
      sessionId: 'b1',
      hasConsent: () => false,
      deps: {
        executeTool,
        resourceCoordinator: coord,
        controlArbiter: { releaseTaskLease: () => true, release: () => {} },
        killSwitch: { isStopped: () => false, getState: () => ({ stopped: false, reason: null, stoppedAt: null, epoch: 0, queuedCount: 0 }), registerKillHook: () => () => {} },
      },
    });

    const res = await bridge.execute({ toolName: 'computer_click', args: { x: 100, y: 200 } });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('CONSENT_REQUIRED');
    expect(executeTool).not.toHaveBeenCalled();
    expect(coord.isResourceHeld('desktop')).toBe(false);
    bridge.dispose();
  });

  it('refuses mutating GUI calls with DESKTOP_BUSY_NORMAL_MODE when Normal Computer Use holds desktop', async () => {
    const executeTool = vi.fn().mockResolvedValue(okClick());
    const coord = new TaskResourceCoordinator();
    expect(coord.tryAcquire('normal-task-1', ['desktop'])).toBe(true);

    const bridge = new LiveToolBridge({
      sessionId: 'b2',
      hasConsent: () => true,
      deps: {
        executeTool,
        resourceCoordinator: coord,
        controlArbiter: { releaseTaskLease: () => true, release: () => {} },
        killSwitch: { isStopped: () => false, getState: () => ({ stopped: false, reason: null, stoppedAt: null, epoch: 0, queuedCount: 0 }), registerKillHook: () => () => {} },
      },
    });

    const res = await bridge.execute({ toolName: 'computer_click', args: { x: 50, y: 60 } });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('DESKTOP_BUSY_NORMAL_MODE');
    expect(executeTool).not.toHaveBeenCalled();
    expect(bridge.isDesktopLockHeld()).toBe(false);
    coord.release('normal-task-1');
    bridge.dispose();
  });

  it('acquires desktop lock, emits annotation, supports releaseAfter and killSwitch', async () => {
    const annotations: LiveAnnotation[] = [];
    let cleared = 0;
    let killHook: ((r: string) => void) | undefined;
    const coord = new TaskResourceCoordinator();
    const executeTool = vi.fn().mockResolvedValue(okClick());
    const releaseTaskLease = vi.fn().mockReturnValue(true);

    const bridge = new LiveToolBridge({
      sessionId: 'b3',
      hasConsent: () => true,
      onAnnotate: (a) => annotations.push(a),
      onClearAnnotations: () => { cleared += 1; },
      deps: {
        executeTool,
        resourceCoordinator: coord,
        controlArbiter: { releaseTaskLease, release: () => {} },
        killSwitch: { isStopped: () => false, getState: () => ({ stopped: false, reason: null, stoppedAt: null, epoch: 0, queuedCount: 0 }), registerKillHook: (hook) => { killHook = hook; return () => { killHook = undefined; }; } },
      },
    });

    const res = await bridge.execute({ toolName: 'computer_click', args: { x: 320, y: 240 } });
    expect(res.ok).toBe(true);
    expect(res.desktopLockHeld).toBe(true);
    expect(coord.isResourceHeld('desktop')).toBe(true);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toMatchObject({ kind: 'pulse', x: 320, y: 240 });

    expect(killHook).toBeDefined();
    killHook!('Global stop');
    expect(bridge.isDesktopLockHeld()).toBe(false);
    expect(coord.isResourceHeld('desktop')).toBe(false);
    expect(releaseTaskLease).toHaveBeenCalledWith('live:b3', expect.stringContaining('Emergency Stop'));
    expect(cleared).toBeGreaterThanOrEqual(1);
    bridge.dispose();
  });

  it('distinguishes read-only vs mutating tools and supports box/arrow annotations and AbortSignal', async () => {
    expect(isMutatingComputerTool('computer_screenshot')).toBe(false);
    expect(isMutatingComputerTool('computer_click')).toBe(true);
    expect(buildTargetAnnotation('computer_drag', { x: 10, y: 20, toX: 100, toY: 120 })?.kind).toBe('arrow');
    expect(buildTargetAnnotation('computer_region', { x: 10, y: 20, width: 50, height: 60 })?.kind).toBe('box');

    const ctrl = new AbortController();
    ctrl.abort();
    const executeTool = vi.fn().mockResolvedValue(okClick());
    const bridge = new LiveToolBridge({
      sessionId: 'b4',
      hasConsent: () => true,
      deps: {
        executeTool,
        resourceCoordinator: new TaskResourceCoordinator(),
        controlArbiter: { releaseTaskLease: () => true, release: () => {} },
        killSwitch: { isStopped: () => false, getState: () => ({ stopped: false, reason: null, stoppedAt: null, epoch: 0, queuedCount: 0 }), registerKillHook: () => () => {} },
      },
    });
    const res = await bridge.execute({ toolName: 'computer_click', args: { x: 1, y: 2 }, signal: ctrl.signal });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('ABORTED');
    expect(executeTool).not.toHaveBeenCalled();
    bridge.dispose();
  });
});
