import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  EVENTS,
  captureWindowMetrics,
  detectAnomalies,
  createDockDiagnostics,
} = require('../../apps/desktop/dockDiagnostics.cjs');

const tempDirs: string[] = [];

function makeTempLogPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-dock-diag-'));
  tempDirs.push(dir);
  return path.join(dir, 'dock-diagnostics.jsonl');
}

function makeFakeWin(bounds = { x: 100, y: 10, width: 220, height: 44 }, destroyed = false) {
  return {
    isDestroyed: () => destroyed,
    getBounds: () => {
      if (destroyed) throw new Error('Window destroyed');
      return bounds;
    },
    getContentBounds: () => bounds,
    isVisible: () => true,
    isMinimized: () => false,
    getOpacity: () => 1,
    webContents: { getZoomFactor: () => 1 },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('dockDiagnostics', () => {
  it('logs a full open -> close -> restore cycle with correlated cycleId', () => {
    const logPath = makeTempLogPath();
    const diag = createDockDiagnostics({ enabled: true, logPath });
    const win = makeFakeWin();

    diag.captureBaseline(win);
    const cycleId = diag.startCycle();
    diag.log(EVENTS.SKYDIVE_OPEN_REQUESTED, { source: 'dock', win });
    diag.log(EVENTS.SKYDIVE_READY, { source: 'skydive' });
    diag.log(EVENTS.SKYDIVE_CLOSE_REQUESTED, { source: 'skydive' });
    diag.log(EVENTS.SKYDIVE_CLOSED, { source: 'skydive' });
    diag.log(EVENTS.DOCK_RESTORE_STARTED, { source: 'dock', win });
    diag.log(EVENTS.DOCK_RESTORE_COMPLETED, { source: 'dock', win });
    diag.dispose();

    const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(6);
    expect(lines.every((l) => l.cycleId === cycleId)).toBe(true);
    expect(lines.map((l) => l.event)).toEqual([
      EVENTS.SKYDIVE_OPEN_REQUESTED,
      EVENTS.SKYDIVE_READY,
      EVENTS.SKYDIVE_CLOSE_REQUESTED,
      EVENTS.SKYDIVE_CLOSED,
      EVENTS.DOCK_RESTORE_STARTED,
      EVENTS.DOCK_RESTORE_COMPLETED,
    ]);
  });

  it('safely handles destroyed windows without throwing', () => {
    const win = makeFakeWin({ x: 0, y: 0, width: 10, height: 10 }, true);
    const metrics = captureWindowMetrics(win, null);
    expect(metrics).toEqual({ exists: true, isDestroyed: true });
  });

  it('detects overflow, out-of-viewport, and bounds changes', () => {
    const warnings = detectAnomalies(
      {
        viewportWidth: 220,
        viewportHeight: 44,
        clientWidth: 220,
        clientHeight: 44,
        scrollWidth: 244,
        scrollHeight: 60,
        rect: { left: -4, top: 0, right: 240, bottom: 56 },
        windowBounds: { width: 200, height: 40 },
      },
      { bounds: { width: 220, height: 44 } },
    );
    const codes = warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain('HORIZONTAL_OVERFLOW');
    expect(codes).toContain('VERTICAL_OVERFLOW');
    expect(codes).toContain('OUTSIDE_VIEWPORT');
    expect(codes).toContain('BOUNDS_CHANGED_FROM_BASELINE');
  });

  it('is a no-op when disabled and tolerates invalid log paths', () => {
    const logPath = makeTempLogPath();
    const disabled = createDockDiagnostics({ enabled: false, logPath });
    expect(disabled.log(EVENTS.SKYDIVE_CLOSED)).toBeNull();
    expect(fs.existsSync(logPath)).toBe(false);

    const broken = createDockDiagnostics({ enabled: true, logPath: 'Z:\\__missing__\\diag.jsonl' });
    expect(() => broken.log(EVENTS.SKYDIVE_CLOSED)).not.toThrow();
    broken.dispose();
  });

  it('handles missing geometry and repeated close events safely', () => {
    const logPath = makeTempLogPath();
    const diag = createDockDiagnostics({ enabled: true, logPath });
    expect(detectAnomalies(null, null)).toEqual([]);
    diag.startCycle();
    expect(diag.log(EVENTS.SKYDIVE_CLOSED, { source: 'skydive' })).not.toBeNull();
    expect(diag.log(EVENTS.SKYDIVE_CLOSED, { source: 'skydive' })).not.toBeNull();
    diag.dispose();
  });
});
