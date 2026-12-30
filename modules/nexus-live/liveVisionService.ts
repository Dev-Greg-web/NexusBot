import { computerUseService } from '../computer-use/computerUseService.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { LiveDesktopObserver, type DesktopChangeDelta, type DesktopSnapshotSample } from '../computer-use/liveDesktopObserver.ts';
import { computeScreenHash } from '../computer-use/postActionExecution.ts';
import { DEFAULT_LIVE_CONFIG, type LiveSessionConfig, type LiveVisionMode } from './liveTypes.ts';

export const MIN_CONTINUOUS_INTERVAL_MS = 1500;
export const MAX_CONTINUOUS_INTERVAL_MS = 30_000;

export type LiveVisionStatus = 'off' | 'ready' | 'capturing' | 'privacy_paused' | 'error';
export type LiveVisionSkipReason = 'off' | 'privacy_paused' | 'excluded_window' | 'unchanged' | 'emergency_stop' | 'busy' | 'capture_error' | 'no_image';

export interface LiveVisionCaptureResult {
  capturedAt: string; activeWindow: string | null; screenHash: string; skipped: boolean;
  reason?: LiveVisionSkipReason; mimeType?: string; dataBase64?: string; error?: string;
}

export interface LiveVisionCachedFrame {
  capturedAt: string; activeWindow: string | null; screenHash: string; mimeType: string; dataBase64: string;
}

export interface LiveVisionMetrics {
  framesCaptured: number; framesSkippedUnchanged: number;
  lastCapturedAt: string | null; lastActiveWindow: string | null; lastScreenHash: string | null;
}

export interface LiveVisionServiceDeps {
  captureScreenshot: (opts?: { taskId?: string; scale?: number; format?: 'png' | 'jpeg'; quality?: number }) => Promise<ComputerToolResult>;
  getActiveWindow: () => string | null;
  isEmergencyStopped: () => boolean;
  registerKillHook: (hook: (reason: string) => void) => () => void;
  hashFrame: (base64Data: string) => string;
  createObserver?: (opts: { taskId: string; pollIntervalMs: number; sample: () => Promise<DesktopSnapshotSample | null>; onDelta: (delta: DesktopChangeDelta) => void }) => LiveDesktopObserver;
}

export interface LiveVisionServiceOptions {
  sessionId: string; mode?: LiveVisionMode; continuousIntervalMs?: number;
  privacyPaused?: boolean; excludedWindowPatterns?: string[];
  onFrame?: (result: LiveVisionCaptureResult) => void;
  onStatusChange?: (status: LiveVisionStatus) => void;
  deps?: Partial<LiveVisionServiceDeps>;
}

const clampInterval = (ms?: number): number => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return DEFAULT_LIVE_CONFIG.continuousIntervalMs ?? 2500;
  return Math.max(MIN_CONTINUOUS_INTERVAL_MS, Math.min(MAX_CONTINUOUS_INTERVAL_MS, Math.round(ms)));
};

const normalizePatterns = (patterns?: string[]): string[] =>
  (patterns ?? DEFAULT_LIVE_CONFIG.excludedWindowPatterns ?? []).map((p) => p.trim().toLowerCase()).filter((p) => p.length > 0);

const defaultDeps: LiveVisionServiceDeps = {
  captureScreenshot: (opts) => computerUseService.captureScreenshot(opts),
  getActiveWindow: () => computerUseService.getStatus({ includeScreenshot: false }).activeWindow ?? null,
  isEmergencyStopped: () => killSwitch.isStopped(),
  registerKillHook: (hook) => killSwitch.registerKillHook(hook),
  hashFrame: (base64Data) => computeScreenHash(base64Data),
};

export class LiveVisionService {
  readonly sessionId: string;
  private mode: LiveVisionMode;
  private intervalMs: number;
  private privacyPaused: boolean;
  private excludedPatterns: string[];
  private active = false;
  private capturing = false;
  private status: LiveVisionStatus = 'off';
  private timer: ReturnType<typeof setInterval> | null = null;
  private observer: LiveDesktopObserver | null = null;
  private unregisterKillHook: (() => void) | null = null;
  private cachedFrame: LiveVisionCachedFrame | null = null;
  private lastHash: string | null = null;
  private lastActiveWindow: string | null = null;
  private lastCapturedAt: string | null = null;
  private framesCaptured = 0;
  private framesSkippedUnchanged = 0;
  private readonly onFrame?: (result: LiveVisionCaptureResult) => void;
  private readonly onStatusChange?: (status: LiveVisionStatus) => void;
  private readonly deps: LiveVisionServiceDeps;

  constructor(opts: LiveVisionServiceOptions) {
    this.sessionId = opts.sessionId;
    this.mode = opts.mode ?? 'on_demand';
    this.intervalMs = clampInterval(opts.continuousIntervalMs);
    this.privacyPaused = Boolean(opts.privacyPaused);
    this.excludedPatterns = normalizePatterns(opts.excludedWindowPatterns);
    this.onFrame = opts.onFrame;
    this.onStatusChange = opts.onStatusChange;
    this.deps = { ...defaultDeps, ...opts.deps };
    this.status = this.privacyPaused ? 'privacy_paused' : this.mode === 'off' ? 'off' : 'ready';
  }

  start(): void {
    if (this.active || this.deps.isEmergencyStopped()) return;
    this.active = true;
    this.unregisterKillHook = this.deps.registerKillHook(() => this.stop());
    this.setStatus(this.privacyPaused ? 'privacy_paused' : this.mode === 'off' ? 'off' : 'ready');
    this.reconfigureTimers();
  }

  stop(): void {
    this.active = false;
    this.clearTimers();
    this.unregisterKillHook?.();
    this.unregisterKillHook = null;
    this.setStatus('off');
  }

  updateConfig(patch: Partial<Pick<LiveSessionConfig, 'visionMode' | 'visionPrivacyPaused' | 'excludedWindowPatterns' | 'continuousIntervalMs'>>): void {
    if (patch.visionMode !== undefined) this.mode = patch.visionMode;
    if (patch.continuousIntervalMs !== undefined) this.intervalMs = clampInterval(patch.continuousIntervalMs);
    if (patch.excludedWindowPatterns !== undefined) this.excludedPatterns = normalizePatterns(patch.excludedWindowPatterns);
    if (patch.visionPrivacyPaused !== undefined) { this.setPrivacyPaused(patch.visionPrivacyPaused); return; }
    if (this.active) {
      this.setStatus(this.privacyPaused ? 'privacy_paused' : this.mode === 'off' ? 'off' : 'ready');
      this.reconfigureTimers();
    }
  }

  setPrivacyPaused(paused: boolean): void {
    this.privacyPaused = paused;
    if (paused) {
      this.cachedFrame = null;
      this.lastHash = null;
      this.clearTimers();
      this.setStatus('privacy_paused');
      return;
    }
    this.setStatus(this.mode === 'off' ? 'off' : 'ready');
    if (this.active) this.reconfigureTimers();
  }

  isPrivacyPaused(): boolean { return this.privacyPaused; }
  getMode(): LiveVisionMode { return this.mode; }
  getIntervalMs(): number { return this.intervalMs; }
  getStatus(): LiveVisionStatus { return this.status; }
  getCachedFrame(): LiveVisionCachedFrame | null { return this.cachedFrame; }
  getMetrics(): LiveVisionMetrics {
    return { framesCaptured: this.framesCaptured, framesSkippedUnchanged: this.framesSkippedUnchanged, lastCapturedAt: this.lastCapturedAt, lastActiveWindow: this.lastActiveWindow, lastScreenHash: this.lastHash };
  }

  isWindowExcluded(windowTitle: string | null): boolean {
    if (!windowTitle) return false;
    const lower = windowTitle.toLowerCase();
    return this.excludedPatterns.some((p) => lower.includes(p));
  }

  async captureNow(reason = 'manual'): Promise<LiveVisionCaptureResult> {
    const now = new Date().toISOString();
    if (this.deps.isEmergencyStopped()) { this.stop(); return this.skip(now, this.deps.getActiveWindow(), 'emergency_stop'); }
    if (this.privacyPaused) return this.skip(now, null, 'privacy_paused');
    if (this.mode === 'off' && reason !== 'manual') return this.skip(now, null, 'off');
    if (this.capturing) return this.skip(now, this.lastActiveWindow, 'busy');
    const preWindow = this.deps.getActiveWindow();
    if (this.isWindowExcluded(preWindow)) return this.skip(now, preWindow, 'excluded_window');

    this.capturing = true;
    this.setStatus('capturing');
    try {
      const res = await this.deps.captureScreenshot({ taskId: `live:${this.sessionId}`, scale: 0.75, format: 'jpeg', quality: 72 });
      if (this.deps.isEmergencyStopped()) { this.stop(); return this.skip(now, null, 'emergency_stop'); }
      if (this.privacyPaused) return this.skip(now, null, 'privacy_paused');
      const postWindow = this.deps.getActiveWindow() ?? preWindow;
      if (this.isWindowExcluded(postWindow)) return this.skip(now, postWindow, 'excluded_window');
      if (!res.ok) {
        this.setStatus('error');
        return { capturedAt: now, activeWindow: postWindow, screenHash: this.lastHash ?? '', skipped: true, reason: 'capture_error', error: res.error };
      }
      const img = res.images?.[0];
      if (!img?.data) return this.skip(now, postWindow, 'no_image');
      const hash = this.deps.hashFrame(img.data);
      if (this.lastHash && hash === this.lastHash) {
        this.framesSkippedUnchanged += 1;
        this.setStatus('ready');
        const skipped: LiveVisionCaptureResult = { capturedAt: now, activeWindow: postWindow, screenHash: hash, skipped: true, reason: 'unchanged' };
        this.onFrame?.(skipped);
        return skipped;
      }
      this.lastHash = hash; this.lastActiveWindow = postWindow; this.lastCapturedAt = now; this.framesCaptured += 1;
      this.cachedFrame = { capturedAt: now, activeWindow: postWindow, screenHash: hash, mimeType: img.mimeType, dataBase64: img.data };
      this.setStatus('ready');
      const result: LiveVisionCaptureResult = { capturedAt: now, activeWindow: postWindow, screenHash: hash, skipped: false, mimeType: img.mimeType, dataBase64: img.data };
      this.onFrame?.(result);
      return result;
    } finally { this.capturing = false; }
  }

  private reconfigureTimers(): void {
    this.clearTimers();
    if (!this.active || this.privacyPaused || this.mode === 'off' || this.deps.isEmergencyStopped()) return;
    if (this.mode === 'continuous') {
      this.timer = setInterval(() => void this.captureNow('continuous'), this.intervalMs);
      this.timer.unref?.();
    } else if (this.mode === 'event_driven') {
      const factory = this.deps.createObserver ?? ((o) => new LiveDesktopObserver(o));
      this.observer = factory({
        taskId: `live:${this.sessionId}`, pollIntervalMs: this.intervalMs,
        sample: async () => ({ activeWindow: this.deps.getActiveWindow(), screenHash: this.lastHash, capturedAt: Date.now() }),
        onDelta: () => void this.captureNow('event_driven'),
      });
      this.observer.start();
    }
  }

  private clearTimers(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.observer) { this.observer.stop(); this.observer = null; }
  }
  private skip(capturedAt: string, activeWindow: string | null, reason: LiveVisionSkipReason): LiveVisionCaptureResult {
    return { capturedAt, activeWindow, screenHash: this.lastHash ?? '', skipped: true, reason };
  }
  private setStatus(next: LiveVisionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }
}
