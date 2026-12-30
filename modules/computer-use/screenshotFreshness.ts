export const SCREENSHOT_MAX_AGE_MS = 15_000;
const MAX_FRESHNESS_RECORDS = 200;
const RECORD_RETENTION_MS = 5 * 60_000;

export interface ScreenshotFreshnessRecord {
  capturedAt: number;
  activeWindow: string | null;
  invalidated: boolean;
  invalidatedReason?: string;
}

export class ScreenshotFreshnessTracker {
  private readonly records = new Map<string, ScreenshotFreshnessRecord>();

  private prune(now = Date.now()): void {
    for (const [key, rec] of this.records) {
      if (rec.capturedAt > 0 && now - rec.capturedAt > RECORD_RETENTION_MS) {
        this.records.delete(key);
      }
    }
    while (this.records.size > MAX_FRESHNESS_RECORDS) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey === undefined) break;
      this.records.delete(oldestKey);
    }
  }

  recordCapture(taskId: string | undefined, activeWindow: string | null, now = Date.now()): void {
    const key = taskId ?? '__global__';
    this.records.delete(key);
    this.records.set(key, {
      capturedAt: now,
      activeWindow: activeWindow ? activeWindow.trim() : null,
      invalidated: false,
    });
    this.prune(now);
  }

  invalidate(taskId: string | undefined, reason: string): void {
    const key = taskId ?? '__global__';
    const existing = this.records.get(key);
    // Avoid creating phantom entries for tasks that never captured a screenshot;
    // check() already reports fresh=false when no record exists.
    if (!existing) return;
    existing.invalidated = true;
    existing.invalidatedReason = reason;
  }

  invalidateAll(reason: string): void {
    for (const rec of this.records.values()) {
      rec.invalidated = true;
      rec.invalidatedReason = reason;
    }
  }

  clearTask(taskId: string | undefined): void {
    this.records.delete(taskId ?? '__global__');
  }

  clearAll(): void {
    this.records.clear();
  }

  extendIfUnchanged(taskId: string | undefined, currentActiveWindow: string | null, now = Date.now()): boolean {
    const key = taskId ?? '__global__';
    const rec = this.records.get(key);
    if (!rec || rec.invalidated) return false;
    const normCurrent = currentActiveWindow?.trim().toLowerCase() ?? null;
    const normCaptured = rec.activeWindow?.trim().toLowerCase() ?? null;
    if (normCurrent && normCaptured && normCurrent !== normCaptured) return false;
    rec.capturedAt = now;
    return true;
  }

  size(): number {
    return this.records.size;
  }

  hasRecord(taskId: string | undefined): boolean {
    return this.records.has(taskId ?? '__global__');
  }

  check(
    taskId: string | undefined,
    currentActiveWindow: string | null,
    now = Date.now(),
    maxAgeMs = SCREENSHOT_MAX_AGE_MS,
  ): { fresh: boolean; reason?: string; ageMs?: number } {
    const key = taskId ?? '__global__';
    const rec = this.records.get(key);
    if (!rec) return { fresh: false, reason: 'No screenshot captured for this task.' };
    if (rec.invalidated) {
      return { fresh: false, reason: rec.invalidatedReason ?? 'Screenshot was invalidated.' };
    }
    const ageMs = now - rec.capturedAt;
    if (ageMs > maxAgeMs) {
      return { fresh: false, reason: `Screenshot is stale (${ageMs}ms old > ${maxAgeMs}ms).`, ageMs };
    }
    const normCurrent = currentActiveWindow?.trim().toLowerCase() ?? null;
    const normCaptured = rec.activeWindow?.trim().toLowerCase() ?? null;
    if (normCurrent && normCaptured && normCurrent !== normCaptured) {
      return {
        fresh: false,
        reason: `Active window changed from "${rec.activeWindow}" to "${currentActiveWindow}".`,
        ageMs,
      };
    }
    return { fresh: true, ageMs };
  }

  resetForTesting(): void {
    this.records.clear();
  }
}

export const screenshotFreshness = new ScreenshotFreshnessTracker();

const ALWAYS_COORDINATE_TOOLS = new Set(['computer_drag', 'computer_polyline']);
const XY_COORDINATE_TOOLS = new Set([
  'computer_click',
  'computer_move',
  'computer_mouse_move',
  'computer_mouse_button',
  'computer_scroll',
]);

export function isCoordinateSensitiveCall(toolName: string, args: Record<string, unknown>): boolean {
  if (ALWAYS_COORDINATE_TOOLS.has(toolName)) return true;
  if (XY_COORDINATE_TOOLS.has(toolName)) {
    return (
      typeof args.x === 'number'
      || typeof args.y === 'number'
      || typeof args.fromX === 'number'
      || typeof args.fromY === 'number'
      || typeof args.toX === 'number'
      || typeof args.toY === 'number'
    );
  }
  if (toolName === 'computer_batch' && Array.isArray(args.steps)) {
    return args.steps.some((rawStep) => {
      if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) return false;
      const step = rawStep as { tool?: unknown; args?: unknown };
      if (typeof step.tool !== 'string') return false;
      const stepArgs = step.args && typeof step.args === 'object' && !Array.isArray(step.args)
        ? (step.args as Record<string, unknown>)
        : {};
      return isCoordinateSensitiveCall(step.tool, stepArgs);
    });
  }
  return false;
}
