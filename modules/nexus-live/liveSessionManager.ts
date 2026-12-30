import { randomUUID } from 'node:crypto';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import type { UsageMetadata } from '../../shared/providers/completion.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import { taskResourceCoordinator, type TaskResourceCoordinator } from '../tasks/taskResourceCoordinator.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import {
  DEFAULT_LIVE_CONFIG, sanitizeLiveConfigPatch, type LiveAnnotation,
  type LiveMetrics, type LiveSessionConfig, type LiveSessionSnapshot,
  type LiveSessionState, type LiveTranscriptEntry,
} from './liveTypes.ts';

const MAX_TRANSCRIPT_ENTRIES = 200;
const MAX_ANNOTATIONS = 24;
const emptyMetrics = (): LiveMetrics => ({
  lastModelProcessingMs: null, lastTotalWaitMs: null, lastTtsLatencyMs: null,
  droppedSilenceSegments: 0, framesCaptured: 0, framesSkippedUnchanged: 0,
  turnsCompleted: 0, bargeIns: 0,
});

export interface LiveSessionManagerDeps {
  usageRepo?: () => SqliteUsageRepository;
  resources?: TaskResourceCoordinator;
}

export class LiveSessionManager {
  private readonly usageRepoGetter: () => SqliteUsageRepository;
  private readonly resources: TaskResourceCoordinator;
  private readonly unsubKill: () => void;

  private sessionId: string | null = null;
  private state: LiveSessionState = 'IDLE';
  private config: LiveSessionConfig = { ...DEFAULT_LIVE_CONFIG };
  private activeProvider: ProviderId | 'local' | null = null;
  private activeModel: string | null = null;
  private estimatedSpendUsd = 0;
  private desktopConsentGranted = false;
  private desktopConsentGrantedAt: string | null = null;
  private voiceStatus: LiveSessionSnapshot['voiceStatus'] = 'idle';
  private visionStatus: LiveSessionSnapshot['visionStatus'] = 'off';
  private activeHandoffTaskId: string | null = null;
  private lastError: string | null = null;
  private lastWarning: string | null = null;
  private startedAt: string | null = null;
  private updatedAt = new Date().toISOString();
  private transcript: LiveTranscriptEntry[] = [];
  private annotations: LiveAnnotation[] = [];
  private metrics: LiveMetrics = emptyMetrics();
  private activeTurnController: AbortController | null = null;

  constructor(deps: LiveSessionManagerDeps = {}) {
    this.usageRepoGetter = deps.usageRepo ?? (() => new SqliteUsageRepository(getDatabase()));
    this.resources = deps.resources ?? taskResourceCoordinator;
    this.unsubKill = killSwitch.registerKillHook((reason) => this.handleEmergencyStop(reason));
  }

  private getLockId(): string { return `live:${this.sessionId ?? 'session'}`; }
  private touch(): void { this.updatedAt = new Date().toISOString(); }
  private computeVisionStatus(): LiveSessionSnapshot['visionStatus'] {
    if (this.config.visionPrivacyPaused) return 'privacy_paused';
    return this.config.visionMode === 'off' ? 'off' : 'ready';
  }

  private handleEmergencyStop(reason: string): void {
    this.abortActiveTurn(`emergency_stop:${reason}`);
    this.revokeDesktopConsent();
    if (this.sessionId && this.state !== 'ENDED' && this.state !== 'IDLE') this.state = 'PAUSED';
    this.voiceStatus = 'idle';
    this.lastWarning = `Emergency Stop: ${reason}`;
    this.touch();
  }

  startOrRestore(patch?: Partial<LiveSessionConfig>, options?: { retry?: boolean }): LiveSessionSnapshot {
    if (patch) this.config = { ...this.config, ...sanitizeLiveConfigPatch(patch) };
    if (this.state === 'ACTIVE' || this.state === 'CONNECTING') { this.touch(); return this.getSnapshot(); }
    if (this.state === 'ERROR') return options?.retry ? this.retry() : this.getSnapshot();
    if (this.state === 'PAUSED') {
      if (killSwitch.isStopped()) {
        this.lastWarning = 'Emergency Stop aktywny — sesja pozostaje wstrzymana.';
        this.touch();
        return this.getSnapshot();
      }
      this.state = 'ACTIVE';
      this.lastError = null;
      this.touch();
      return this.getSnapshot();
    }
    this.sessionId = `live-${randomUUID()}`;
    this.state = killSwitch.isStopped() ? 'PAUSED' : 'ACTIVE';
    this.startedAt = new Date().toISOString();
    this.estimatedSpendUsd = 0;
    this.desktopConsentGranted = false;
    this.desktopConsentGrantedAt = null;
    this.activeHandoffTaskId = null;
    this.lastError = null;
    this.lastWarning = killSwitch.isStopped() ? 'Emergency Stop aktywny — uruchomiono w trybie wstrzymanym.' : null;
    this.transcript = [];
    this.annotations = [];
    this.metrics = emptyMetrics();
    this.visionStatus = this.computeVisionStatus();
    this.voiceStatus = 'idle';
    this.touch();
    return this.getSnapshot();
  }

  retry(patch?: Partial<LiveSessionConfig>): LiveSessionSnapshot {
    if (patch) this.config = { ...this.config, ...sanitizeLiveConfigPatch(patch) };
    if (!this.sessionId || this.state === 'IDLE' || this.state === 'ENDED') return this.startOrRestore();
    if (killSwitch.isStopped()) {
      this.state = 'PAUSED';
      this.lastWarning = 'Emergency Stop aktywny — nie można wznowić sesji.';
      this.touch();
      return this.getSnapshot();
    }
    this.abortActiveTurn('retry');
    this.state = 'ACTIVE';
    this.lastError = null;
    this.touch();
    return this.getSnapshot();
  }

  setState(next: LiveSessionState, error?: string): LiveSessionSnapshot {
    this.state = next;
    if (error !== undefined) this.lastError = error;
    this.touch();
    return this.getSnapshot();
  }

  pause(reason = 'paused_by_user'): LiveSessionSnapshot {
    this.abortActiveTurn(reason);
    this.revokeDesktopConsent();
    if (this.sessionId && this.state !== 'ENDED' && this.state !== 'IDLE') this.state = 'PAUSED';
    this.voiceStatus = 'idle';
    this.lastWarning = reason;
    this.touch();
    return this.getSnapshot();
  }

  stop(reason = 'stopped_by_user'): LiveSessionSnapshot {
    this.abortActiveTurn(reason);
    this.revokeDesktopConsent();
    this.state = 'ENDED';
    this.voiceStatus = 'idle';
    this.visionStatus = 'off';
    this.annotations = [];
    this.touch();
    return this.getSnapshot();
  }

  updateConfig(patch: Partial<LiveSessionConfig>): LiveSessionSnapshot {
    this.config = { ...this.config, ...sanitizeLiveConfigPatch(patch) };
    this.visionStatus = this.computeVisionStatus();
    this.touch();
    return this.getSnapshot();
  }

  setDesktopConsent(granted: boolean): { ok: boolean; snapshot: LiveSessionSnapshot; reason?: string } {
    if (!granted) { this.revokeDesktopConsent(); this.touch(); return { ok: true, snapshot: this.getSnapshot() }; }
    if (killSwitch.isStopped()) return { ok: false, snapshot: this.getSnapshot(), reason: 'Emergency Stop aktywny — zgoda na pulpit zablokowana.' };
    if (this.state !== 'ACTIVE') return { ok: false, snapshot: this.getSnapshot(), reason: 'Sesja Live nie jest aktywna.' };
    if (!this.resources.tryAcquire(this.getLockId(), ['desktop'])) {
      return { ok: false, snapshot: this.getSnapshot(), reason: 'Pulpit jest aktualnie zajęty przez zadanie Orchestratora.' };
    }
    this.desktopConsentGranted = true;
    this.desktopConsentGrantedAt = new Date().toISOString();
    this.touch();
    return { ok: true, snapshot: this.getSnapshot() };
  }

  revokeDesktopConsent(): void {
    this.desktopConsentGranted = false;
    this.desktopConsentGrantedAt = null;
    this.resources.release(this.getLockId());
  }

  releaseDesktopForHandoff(): boolean {
    const hadLock = this.desktopConsentGranted || this.resources.isResourceHeld('desktop');
    this.revokeDesktopConsent();
    this.touch();
    return hadLock;
  }

  setActiveHandoffTaskId(taskId: string | null): void { this.activeHandoffTaskId = taskId; this.touch(); }
  setActiveModel(provider: ProviderId | 'local' | null, model: string | null): void { this.activeProvider = provider; this.activeModel = model; this.touch(); }
  setVoiceStatus(status: LiveSessionSnapshot['voiceStatus']): void { this.voiceStatus = status; this.touch(); }

  updateVoiceMetrics(patch: Partial<Pick<LiveMetrics, 'lastModelProcessingMs' | 'lastTotalWaitMs' | 'lastTtsLatencyMs' | 'droppedSilenceSegments'>>): void {
    if (patch.lastModelProcessingMs !== undefined && patch.lastModelProcessingMs !== null) this.metrics.lastModelProcessingMs = patch.lastModelProcessingMs;
    if (patch.lastTotalWaitMs !== undefined && patch.lastTotalWaitMs !== null) this.metrics.lastTotalWaitMs = patch.lastTotalWaitMs;
    if (patch.lastTtsLatencyMs !== undefined && patch.lastTtsLatencyMs !== null) this.metrics.lastTtsLatencyMs = patch.lastTtsLatencyMs;
    if (typeof patch.droppedSilenceSegments === 'number') this.metrics.droppedSilenceSegments = patch.droppedSilenceSegments;
    this.touch();
  }

  beginTurn(): { signal: AbortSignal; done: () => void } {
    this.abortActiveTurn('superseded_by_new_turn');
    const controller = new AbortController();
    this.activeTurnController = controller;
    return {
      signal: controller.signal,
      done: () => { if (this.activeTurnController === controller) this.activeTurnController = null; },
    };
  }

  abortActiveTurn(reason = 'aborted'): boolean {
    if (!this.activeTurnController) return false;
    const controller = this.activeTurnController;
    this.activeTurnController = null;
    if (!controller.signal.aborted) controller.abort(new Error(reason));
    return true;
  }

  bargeIn(reason = 'user_barge_in'): LiveSessionSnapshot {
    this.abortActiveTurn(reason);
    this.metrics.bargeIns += 1;
    this.voiceStatus = this.state === 'ACTIVE' ? 'listening' : 'idle';
    this.touch();
    return this.getSnapshot();
  }

  addTranscript(entry: Omit<LiveTranscriptEntry, 'id' | 'timestamp'>): LiveTranscriptEntry {
    const full: LiveTranscriptEntry = { ...entry, id: `tr-${randomUUID().slice(0, 8)}`, timestamp: Date.now() };
    this.transcript.push(full);
    if (this.transcript.length > MAX_TRANSCRIPT_ENTRIES) this.transcript.splice(0, this.transcript.length - MAX_TRANSCRIPT_ENTRIES);
    this.touch();
    return full;
  }

  getTranscript(limit = 50): LiveTranscriptEntry[] { return this.transcript.slice(-Math.max(1, Math.min(200, limit))); }
  getAnnotations(): LiveAnnotation[] { return [...this.annotations]; }
  clearAnnotations(): void { this.annotations = []; this.touch(); }

  addAnnotation(annotation: LiveAnnotation): LiveAnnotation {
    this.annotations.push(annotation);
    if (this.annotations.length > MAX_ANNOTATIONS) this.annotations.splice(0, this.annotations.length - MAX_ANNOTATIONS);
    this.touch();
    return annotation;
  }

  recordModelUsage(input: { provider: ProviderId; model: string; usage?: UsageMetadata; processingMs?: number }): number {
    this.activeProvider = input.provider;
    this.activeModel = input.model;
    this.metrics.turnsCompleted += 1;
    if (typeof input.processingMs === 'number' && Number.isFinite(input.processingMs)) {
      this.metrics.lastModelProcessingMs = Math.max(0, Math.round(input.processingMs));
    }
    try {
      const ledger = this.usageRepoGetter().recordUsage({
        provider: input.provider, model: input.model, agentId: this.config.agentId ?? 'live-session', usage: input.usage,
      });
      if (ledger && typeof ledger.estimatedCostUsd === 'number' && ledger.estimatedCostUsd > 0) {
        this.estimatedSpendUsd = Number((this.estimatedSpendUsd + ledger.estimatedCostUsd).toFixed(8));
      }
    } catch { /* Usage ledger write should not crash an active live turn */ }
    this.touch();
    return this.estimatedSpendUsd;
  }

  getSnapshot(): LiveSessionSnapshot {
    return {
      sessionId: this.sessionId, activeMode: 'LIVE', state: this.state, config: { ...this.config },
      activeProvider: this.activeProvider, activeModel: this.activeModel, estimatedSpendUsd: this.estimatedSpendUsd,
      desktopConsentGranted: this.desktopConsentGranted, desktopConsentGrantedAt: this.desktopConsentGrantedAt,
      voiceStatus: this.voiceStatus, visionStatus: this.visionStatus, activeHandoffTaskId: this.activeHandoffTaskId,
      lastError: this.lastError, lastWarning: this.lastWarning, startedAt: this.startedAt, updatedAt: this.updatedAt,
      transcriptCount: this.transcript.length, metrics: { ...this.metrics },
    };
  }

  dispose(): void {
    this.abortActiveTurn('disposed');
    this.revokeDesktopConsent();
    this.unsubKill();
  }
}

export const liveSessionManager = new LiveSessionManager();
