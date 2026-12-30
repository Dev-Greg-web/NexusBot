import { killSwitch } from '../../shared/security/killSwitch.ts';
import { screenshotFreshness } from './screenshotFreshness.ts';

export interface DesktopSnapshotSample {
  activeWindow: string | null;
  windowId?: string | null;
  pid?: number | null;
  screenHash?: string | null;
  capturedAt: number;
}

export interface DesktopChangeDelta {
  taskId: string;
  windowChanged: boolean;
  samePidDialogDetected: boolean;
  hashChanged: boolean;
  previousWindow: string | null;
  currentWindow: string | null;
  detectedAt: number;
  summary: string;
}

export interface LiveDesktopObserverOptions {
  taskId: string;
  pollIntervalMs?: number;
  sample: () => Promise<DesktopSnapshotSample | null>;
  onDelta?: (delta: DesktopChangeDelta) => void;
}

export class LiveDesktopObserver {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private polling = false;
  private lastSample: DesktopSnapshotSample | null = null;
  private pendingDelta: DesktopChangeDelta | null = null;
  private readonly opts: LiveDesktopObserverOptions;

  constructor(opts: LiveDesktopObserverOptions) {
    this.opts = opts;
  }

  start(initial?: DesktopSnapshotSample | null): void {
    if (this.running || killSwitch.isStopped()) return;
    this.running = true;
    if (initial) this.lastSample = initial;
    const interval = Math.max(500, Math.min(5_000, this.opts.pollIntervalMs ?? 1_500));
    this.timer = setInterval(() => {
      void this.tick();
    }, interval);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  recordActionBaseline(sample: DesktopSnapshotSample | null): void {
    if (sample) this.lastSample = sample;
    this.pendingDelta = null;
  }

  consumePendingDelta(): DesktopChangeDelta | null {
    const d = this.pendingDelta;
    this.pendingDelta = null;
    return d;
  }

  formatDeltaForPrompt(delta: DesktopChangeDelta): string {
    return `[DESKTOP CHANGED DURING THINKING] ${delta.summary} Previous window: "${delta.previousWindow ?? 'unknown'}", current window: "${delta.currentWindow ?? 'unknown'}". Verify current state before clicking old coordinates.`;
  }

  async tick(): Promise<DesktopChangeDelta | null> {
    if (!this.running || this.polling) return null;
    if (killSwitch.isStopped()) {
      this.stop();
      return null;
    }
    this.polling = true;
    try {
      const next = await this.opts.sample();
      if (!next || !this.running) return null;

      if (!this.lastSample) {
        this.lastSample = next;
        return null;
      }

      const prevWin = this.lastSample.activeWindow?.trim() ?? null;
      const nextWin = next.activeWindow?.trim() ?? null;
      const windowChanged = prevWin !== nextWin
        || (Boolean(this.lastSample.windowId && next.windowId) && this.lastSample.windowId !== next.windowId);
      const samePidDialogDetected = windowChanged
        && Boolean(this.lastSample.pid && next.pid && this.lastSample.pid === next.pid)
        && Boolean(next.windowId && this.lastSample.windowId && next.windowId !== this.lastSample.windowId);
      const hashChanged = Boolean(this.lastSample.screenHash && next.screenHash && this.lastSample.screenHash !== next.screenHash);

      if (!windowChanged && !hashChanged) {
        screenshotFreshness.extendIfUnchanged(this.opts.taskId, nextWin, next.capturedAt);
        this.lastSample = next;
        return null;
      }

      const parts: string[] = [];
      if (samePidDialogDetected) {
        parts.push('A new child dialog/modal from the same application appeared.');
      } else if (windowChanged) {
        parts.push('Active window changed.');
      }
      if (hashChanged) {
        parts.push('Screen content changed.');
      }

      const delta: DesktopChangeDelta = {
        taskId: this.opts.taskId,
        windowChanged,
        samePidDialogDetected,
        hashChanged,
        previousWindow: prevWin,
        currentWindow: nextWin,
        detectedAt: next.capturedAt,
        summary: parts.join(' '),
      };
      this.lastSample = next;
      this.pendingDelta = delta;
      this.opts.onDelta?.(delta);
      return delta;
    } catch {
      return null;
    } finally {
      this.polling = false;
    }
  }
}
