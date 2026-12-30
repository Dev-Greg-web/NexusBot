'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_LOG_BYTES = 256 * 1024;
const RESIZE_DEBOUNCE_MS = 120;

const EVENTS = Object.freeze({
  SKYDIVE_OPEN_REQUESTED: 'SKYDIVE_OPEN_REQUESTED',
  SKYDIVE_READY: 'SKYDIVE_READY',
  SKYDIVE_CLOSE_REQUESTED: 'SKYDIVE_CLOSE_REQUESTED',
  SKYDIVE_CLOSED: 'SKYDIVE_CLOSED',
  DOCK_RESTORE_STARTED: 'DOCK_RESTORE_STARTED',
  DOCK_RESTORE_COMPLETED: 'DOCK_RESTORE_COMPLETED',
  DOCK_RESTORE_FAILED: 'DOCK_RESTORE_FAILED',
  DOCK_RENDERER_SNAPSHOT: 'DOCK_RENDERER_SNAPSHOT',
  DOCK_WINDOW_EVENT: 'DOCK_WINDOW_EVENT',
});

function safeCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function captureWindowMetrics(win, screen) {
  if (!win) return { exists: false, isDestroyed: true };
  const destroyed = safeCall(() => Boolean(win.isDestroyed()), true);
  if (destroyed) return { exists: true, isDestroyed: true };

  const bounds = safeCall(() => win.getBounds(), null);
  const contentBounds = safeCall(() => win.getContentBounds(), null);
  const display = bounds && screen
    ? safeCall(() => screen.getDisplayMatching(bounds), null)
    : null;
  const webContents = safeCall(() => win.webContents, null);

  return {
    exists: true,
    isDestroyed: false,
    bounds,
    contentBounds,
    workArea: display ? display.workArea ?? null : null,
    scaleFactor: display ? display.scaleFactor ?? null : null,
    isVisible: safeCall(() => win.isVisible(), null),
    isMinimized: safeCall(() => win.isMinimized(), null),
    opacity: safeCall(() => win.getOpacity(), null),
    zoomFactor: webContents ? safeCall(() => webContents.getZoomFactor(), null) : null,
  };
}

function detectAnomalies(renderer, baseline) {
  const warnings = [];
  if (!renderer || typeof renderer !== 'object') return warnings;

  const vw = Number(renderer.viewportWidth);
  const vh = Number(renderer.viewportHeight);
  const cw = Number(renderer.clientWidth);
  const ch = Number(renderer.clientHeight);
  const sw = Number(renderer.scrollWidth);
  const sh = Number(renderer.scrollHeight);

  if (Number.isFinite(sw) && Number.isFinite(cw) && sw > cw + 1) {
    warnings.push({ code: 'HORIZONTAL_OVERFLOW', detail: `scrollWidth(${sw}) > clientWidth(${cw})` });
  }
  if (Number.isFinite(sh) && Number.isFinite(ch) && sh > ch + 1) {
    warnings.push({ code: 'VERTICAL_OVERFLOW', detail: `scrollHeight(${sh}) > clientHeight(${ch})` });
  }

  const rect = renderer.rect;
  if (rect && Number.isFinite(vw) && Number.isFinite(vh)) {
    if (rect.right > vw + 1 || rect.bottom > vh + 1 || rect.left < -1 || rect.top < -1) {
      warnings.push({
        code: 'OUTSIDE_VIEWPORT',
        detail: `rect(${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}) vs viewport(${vw}x${vh})`,
      });
    }
  }

  if (baseline?.bounds && renderer.windowBounds) {
    const b0 = baseline.bounds;
    const b1 = renderer.windowBounds;
    if (b0.width !== b1.width || b0.height !== b1.height) {
      warnings.push({
        code: 'BOUNDS_CHANGED_FROM_BASELINE',
        detail: `${b0.width}x${b0.height} -> ${b1.width}x${b1.height}`,
      });
    }
  }

  return warnings;
}

function createDockDiagnostics({ app, screen, enabled, logPath } = {}) {
  const isEnabled = typeof enabled === 'boolean'
    ? enabled
    : process.env.NEXUS_DOCK_DIAG === '1';

  const resolvedLogPath = logPath || (
    app && typeof app.getPath === 'function'
      ? path.join(app.getPath('userData'), 'logs', 'dock-diagnostics.jsonl')
      : path.join(process.cwd(), 'data', 'logs', 'dock-diagnostics.jsonl')
  );

  let cycleSeq = 0;
  let activeCycleId = null;
  let baseline = null;
  const debounceTimers = new Map();

  function rotateIfNeeded() {
    safeCall(() => {
      if (!fs.existsSync(resolvedLogPath)) return;
      const stat = fs.statSync(resolvedLogPath);
      if (stat.size >= MAX_LOG_BYTES) {
        const prev = `${resolvedLogPath}.prev`;
        if (fs.existsSync(prev)) fs.unlinkSync(prev);
        fs.renameSync(resolvedLogPath, prev);
      }
    });
  }

  function writeEntry(entry) {
    if (!isEnabled) return null;
    try {
      fs.mkdirSync(path.dirname(resolvedLogPath), { recursive: true });
      rotateIfNeeded();
      fs.appendFileSync(resolvedLogPath, `${JSON.stringify(entry)}\n`, 'utf8');
      return entry;
    } catch {
      return null;
    }
  }

  function startCycle() {
    cycleSeq += 1;
    activeCycleId = `skydive-${cycleSeq}-${Date.now()}`;
    return activeCycleId;
  }

  function getCycleId() {
    return activeCycleId;
  }

  function log(event, { source = 'main', detail = '', win = null, renderer = null, cycleId = activeCycleId } = {}) {
    if (!isEnabled) return null;
    const winMetrics = win ? captureWindowMetrics(win, screen) : null;
    const anomalies = renderer
      ? detectAnomalies({ ...renderer, windowBounds: winMetrics?.bounds ?? null }, baseline)
      : [];
    const entry = {
      ts: new Date().toISOString(),
      cycleId: cycleId || null,
      event,
      source,
      detail: String(detail || '').slice(0, 240),
      ...(winMetrics ? { window: winMetrics } : {}),
      ...(renderer ? { renderer } : {}),
      ...(anomalies.length > 0 ? { anomalies } : {}),
    };
    return writeEntry(entry);
  }

  function captureBaseline(win) {
    if (!isEnabled) return null;
    baseline = captureWindowMetrics(win, screen);
    return baseline;
  }

  function logWindowEventDebounced(eventName, win, source = 'dock') {
    if (!isEnabled) return;
    const key = `${source}:${eventName}`;
    const existing = debounceTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      debounceTimers.delete(key);
      log(EVENTS.DOCK_WINDOW_EVENT, { source, detail: eventName, win });
    }, RESIZE_DEBOUNCE_MS);
    debounceTimers.set(key, timer);
  }

  function dispose() {
    for (const timer of debounceTimers.values()) clearTimeout(timer);
    debounceTimers.clear();
  }

  return {
    EVENTS,
    isEnabled,
    logPath: resolvedLogPath,
    startCycle,
    getCycleId,
    captureBaseline,
    log,
    logWindowEventDebounced,
    dispose,
  };
}

module.exports = {
  EVENTS,
  captureWindowMetrics,
  detectAnomalies,
  createDockDiagnostics,
};
