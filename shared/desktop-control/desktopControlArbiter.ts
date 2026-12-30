import { randomUUID } from 'node:crypto';
import { getDatabase } from '../database/db/connection.ts';
import { ComputerUseRepository } from '../../modules/computer-use/computerUseRepo.ts';
import type { ComputerUseSettings, DesktopActivityEvent, DesktopActivitySource, DesktopControlMode, DesktopControlOwner } from '../contracts/computerUseTypes.ts';
import { killSwitch } from '../security/killSwitch.ts';
import { DesktopAuthorizationStore } from './desktopControlAuth.ts';
import {
  buildDesktopControlSnapshot,
  createNextLease,
  DesktopLeaseTimerController,
  DesktopWindowFocusTracker,
  validateFocusBeforeAcquire,
  waitInterruptible,
  type LeaseState,
} from './desktopControlState.ts';
import { DEFAULT_HEARTBEAT_MS, DEFAULT_LEASE_MS, DEFAULT_TASK_CONTROL_MAX_MS, FOCUS_CHANGING_TOOLS, OBSERVE_TOOLS } from './desktopControlArbiterTypes.ts';
import type { DesktopControlAuthorization, DesktopControlSnapshot, DesktopControlTiming } from './desktopControlArbiterTypes.ts';
export type { DesktopControlAuthorization, DesktopControlSnapshot, DesktopControlTiming } from './desktopControlArbiterTypes.ts';

export class DesktopControlArbiter {
  private lease: LeaseState | null = null;
  private owner: DesktopControlOwner = 'IDLE';
  private reason: string | null = null;
  private activeSequenceId: string | null = null;
  private yielded = false;
  private readonly focus = new DesktopWindowFocusTracker();
  private readonly timers = new DesktopLeaseTimerController();
  private lastActivitySource: DesktopActivitySource = 'idle';
  private lastActivityAt: number | null = null;
  private lastHeartbeatAt: number | null = null;
  private deskMcpConnected = false;
  private tail: Promise<void> = Promise.resolve();
  private activeActionControllers = new Set<AbortController>();
  private readonly authStore = new DesktopAuthorizationStore();
  private acceptedOperations = new Set<string>();
  private controlGeneration = 0;
  private lastHumanInputAt: number | null = null;
  private listeners = new Set<(snapshot: DesktopControlSnapshot) => void>();
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly taskMaxDurationMs: number;

  constructor(
    _legacySampleInputAt?: (now?: number) => number | null,
    private readonly readSettings: () => Pick<ComputerUseSettings, 'desktopControlMode' | 'desktopIdleThresholdMs'> = () => new ComputerUseRepository(getDatabase()).getSettings(),
    timing?: DesktopControlTiming,
  ) {
    this.leaseMs = Math.max(20, timing?.leaseMs ?? DEFAULT_LEASE_MS);
    this.heartbeatMs = Math.max(10, Math.min(timing?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS, Math.floor(this.leaseMs / 2)));
    this.taskMaxDurationMs = Math.max(this.leaseMs, timing?.taskMaxDurationMs ?? DEFAULT_TASK_CONTROL_MAX_MS);
  }

  subscribe(listener: (snapshot: DesktopControlSnapshot) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify(): void { const snap = this.snapshot(); for (const listener of this.listeners) { try { listener(snap); } catch { /* ignore */ } } }
  getGeneration(): number { return this.controlGeneration; }
  recordHumanInput(at = Date.now()): void { this.lastHumanInputAt = at; }
  getCooperativeIdleWaitMs(now = Date.now()): number {
    const settings = this.readSettings();
    if (settings.desktopControlMode !== 'cooperative' || !this.lastHumanInputAt) return 0;
    const remaining = settings.desktopIdleThresholdMs - (now - this.lastHumanInputAt);
    return remaining > 0 ? remaining : 0;
  }
  revokeTaskAuthorizations(taskId: string): void { this.authStore.revokeTask(taskId); }
  authorize(taskId: string, executionId: string, operationScope: string): DesktopControlAuthorization { return this.authStore.authorize(taskId, executionId, operationScope); }
  authorizeTask(taskId: string, executionId: string, ttlMs = this.taskMaxDurationMs): DesktopControlAuthorization { return this.authStore.authorizeTask(taskId, executionId, ttlMs); }
  getTaskAuthorization(taskId: string): DesktopControlAuthorization | null { return this.authStore.getValidTaskAuthorization(taskId); }
  hasActiveTaskControl(taskId: string): boolean { return this.owner === 'AI' && this.lease?.scope === 'task' && this.lease.taskId === taskId && this.lease.expiresAt > Date.now() && this.lease.maxExpiresAt > Date.now() && this.authStore.hasValidTaskAuthorization(taskId); }
  markAcceptedOperationStarted(operationId: string): void { this.acceptedOperations.add(operationId); this.notify(); }
  markAcceptedOperationSettled(operationId: string): void { this.acceptedOperations.delete(operationId); this.notify(); }
  private scheduleExpiry(): void { this.timers.scheduleExpiry(this.lease, (id, t) => { if (this.lease?.id === id && this.lease.expiresAt <= Date.now()) { this.release(t, 'Control lease expired.'); if (this.owner === 'IDLE') this.lastActivitySource = 'idle'; } }); }
  private clearLease(clearWindowForTaskId?: string, preserveWindow = false): void { this.timers.clear(); this.lease = null; this.activeSequenceId = null; this.focus.clear(clearWindowForTaskId, preserveWindow); }

  acquireTaskLease(taskId: string, authorization: DesktopControlAuthorization, maxDurationMs = this.taskMaxDurationMs): string {
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) { this.emergencyStop(); throw new Error('EMERGENCY_STOP_ACTIVE: desktop control is locked by Emergency Stop.'); }
    if (!this.deskMcpConnected) throw new Error('DESK_MCP_DISCONNECTED: desk-mcp is disconnected.');
    if (this.acceptedOperations.size > 0) throw new Error('GUI_OPERATION_UNCERTAIN: an earlier desk-mcp action may still be running; wait for its result before acquiring a new task lease.');
    if (this.readSettings().desktopControlMode === 'user_control') { this.setMode('user_control'); throw new Error('USER_CONTROL_ACTIVE: release User Control before starting GUI actions.'); }
    if (this.getCooperativeIdleWaitMs() > 0) throw new Error('COOPERATIVE_IDLE_WAIT: human activity is recent; wait for idle threshold before acquiring a task lease.');
    const now = Date.now();
    if (this.lease && this.lease.expiresAt > now && this.lease.taskId !== taskId) throw new Error(`GUI_BUSY: task ${this.lease.taskId} owns the desktop lease.`);
    this.authStore.consume(taskId, '*', authorization.executionId, authorization);
    this.lease = createNextLease({ old: this.lease?.scope === 'task' ? this.lease : null, taskId, now, leaseMs: this.leaseMs, taskMaxDurationMs: Math.max(this.leaseMs, maxDurationMs), authorization: { ...authorization, scope: 'task' } });
    this.owner = 'AI'; this.yielded = false; this.focus.requiresFocusValidation = false;
    this.lastHeartbeatAt = now; this.lastActivitySource = 'nexus_automation'; this.lastActivityAt = now;
    this.reason = 'Persistent task desktop control lease granted.';
    this.scheduleExpiry(); this.timers.startHeartbeat(this.heartbeatMs, () => this.heartbeat(taskId, this.lease?.id));
    this.notify(); return this.lease.id;
  }

  releaseTaskLease(taskId: string, reason = 'Task desktop control completed.'): boolean {
    if (!this.lease || this.lease.taskId !== taskId) return false;
    this.authStore.revokeTask(taskId); if (this.owner === 'STOPPED') return false;
    this.clearLease(taskId); if (this.owner !== 'USER') this.owner = 'IDLE';
    this.yielded = false; this.focus.requiresFocusValidation = false; this.reason = reason; this.notify(); return true;
  }
  private abortAllActiveActions(reason: string): void {
    const err = new Error(reason);
    for (const ctrl of this.activeActionControllers) {
      try { ctrl.abort(err); } catch { /* ignore */ }
    }
    this.activeActionControllers.clear();
  }

  setMode(mode: DesktopControlMode): void {
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) return;
    if (mode === 'user_control') {
      this.controlGeneration += 1; this.authStore.clear(); this.abortAllActiveActions('USER_RECLAIMED_CONTROL: new GUI actions are blocked.');
      this.clearLease(); this.owner = 'USER'; this.yielded = true; this.focus.requiresFocusValidation = true;
      this.lastActivitySource = 'human_input'; this.lastActivityAt = Date.now();
      this.reason = 'USER_TAKEOVER: User Control mode invalidated the desktop lease and blocks AI GUI actions.';
    } else if (this.owner === 'USER') {
      this.clearLease(); this.owner = 'PAUSED'; this.yielded = true; this.focus.requiresFocusValidation = true;
      this.reason = 'Fresh desktop observation and active window focus validation required after User Control.';
    }
    this.notify();
  }
  reclaimByUser(reason = 'User reclaimed desktop control.'): { inFlightMayContinue: boolean } {
    const inFlightMayContinue = this.acceptedOperations.size > 0; this.controlGeneration += 1; this.authStore.clear();
    this.abortAllActiveActions('USER_RECLAIMED_CONTROL: new GUI actions are blocked.');
    this.clearLease(undefined, true); if (this.owner !== 'STOPPED') this.owner = 'USER';
    this.yielded = true; this.focus.requiresFocusValidation = true; this.lastActivitySource = 'human_input'; this.lastActivityAt = Date.now(); this.recordHumanInput(this.lastActivityAt);
    this.reason = inFlightMayContinue ? `${reason} New actions are blocked; cancellation of the already accepted desk-mcp operation is not confirmed.` : reason;
    this.notify(); return { inFlightMayContinue };
  }

  reportActivity(event: DesktopActivityEvent): DesktopControlSnapshot {
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) { this.emergencyStop(); return this.snapshot(); }
    const at = event.at ?? Date.now();
    if (event.source === 'nexus_automation' || event.injected === true) { this.lastActivitySource = 'nexus_automation'; this.lastActivityAt = at; return this.snapshot(); }
    if (event.source === 'human_input') {
      this.controlGeneration += 1; this.authStore.clear(); this.recordHumanInput(at);
      this.abortAllActiveActions('USER_TAKEOVER: human activity reclaimed desktop control.');
      this.clearLease(); this.owner = 'USER'; this.yielded = true; this.focus.requiresFocusValidation = true;
      this.lastActivitySource = 'human_input'; this.lastActivityAt = at;
      this.reason = `USER_TAKEOVER: verified human ${event.kind ?? 'input'}${event.detail ? ` (${event.detail})` : ''}.`;
      this.notify(); return this.snapshot();
    }
    if (event.source === 'external_process') {
      this.lastActivitySource = 'external_process'; this.lastActivityAt = at;
      if (this.lease || this.owner === 'AI') {
        this.clearLease(); this.owner = 'PAUSED'; this.yielded = true; this.focus.requiresFocusValidation = true;
        this.reason = `External process activity paused AI control${event.detail ? ` (${event.detail})` : ''}. Re-observe before resuming.`;
        this.notify();
      }
      return this.snapshot();
    }
    if (event.source === 'desk_mcp_disconnected') { this.handleDeskMcpDisconnect(event.detail); return this.snapshot(); }
    if (this.owner === 'IDLE') { this.lastActivitySource = 'idle'; this.lastActivityAt = at; }
    return this.snapshot();
  }

  handleDeskMcpDisconnect(reason = 'desk-mcp disconnected; desktop lease released.'): void {
    this.deskMcpConnected = false; this.lastActivitySource = 'desk_mcp_disconnected'; this.lastActivityAt = Date.now();
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) { this.emergencyStop(); return; }
    this.authStore.clear(); this.abortAllActiveActions('DESK_MCP_DISCONNECTED: desktop action interrupted.');
    this.clearLease(); this.owner = 'PAUSED'; this.yielded = true; this.focus.requiresFocusValidation = true;
    this.reason = `DESK_MCP_DISCONNECTED: ${reason}`; this.notify();
  }
  handleDeskMcpConnected(): void {
    this.deskMcpConnected = true; if (this.owner === 'STOPPED' || killSwitch.isStopped()) return;
    if (this.lastActivitySource === 'desk_mcp_disconnected') { this.lastActivitySource = 'idle'; this.reason = 'desk-mcp reconnected; fresh desktop observation and focus validation required.'; }
    this.notify();
  }
  snapshot(mode?: DesktopControlMode): DesktopControlSnapshot {
    if (killSwitch.isStopped() && this.owner !== 'STOPPED') this.emergencyStop();
    if (this.lease && (this.lease.expiresAt <= Date.now() || this.lease.maxExpiresAt <= Date.now())) { this.release(this.lease.taskId, 'Control lease expired.'); if (this.owner === 'IDLE') this.lastActivitySource = 'idle'; }
    if (mode === 'user_control' && this.owner !== 'USER' && this.owner !== 'STOPPED') this.setMode('user_control');
    return buildDesktopControlSnapshot({ owner: this.owner, lease: this.lease, reason: this.reason, activeSequenceId: this.activeSequenceId, yielded: this.yielded, expectedWindow: this.focus.expectedWindow?.title ?? null, lastActivitySource: this.lastActivitySource, lastActivityAt: this.lastActivityAt, lastHeartbeatAt: this.lastHeartbeatAt, deskMcpConnected: this.deskMcpConnected, inFlightMayContinue: this.owner === 'USER' && this.acceptedOperations.size > 0 });
  }
  heartbeat(taskId: string, leaseId?: string): boolean {
    if (this.owner !== 'AI' || killSwitch.isStopped() || !this.deskMcpConnected || !this.lease || this.lease.taskId !== taskId || (leaseId && this.lease.id !== leaseId)) return false;
    const now = Date.now(); if (this.lease.expiresAt <= now || this.lease.maxExpiresAt <= now) { this.release(taskId, 'Control lease expired.'); return false; }
    this.lease.expiresAt = Math.min(this.lease.maxExpiresAt, now + this.leaseMs); this.lastHeartbeatAt = now; this.scheduleExpiry(); return true;
  }

  release(taskId?: string, reason = 'GUI sequence completed.', preserveWindow = false): void {
    if (this.owner === 'STOPPED') return;
    if (taskId && this.lease && this.lease.taskId !== taskId) return;
    if (taskId) this.authStore.revokeTask(taskId);
    this.clearLease(taskId, preserveWindow);
    if (this.owner !== 'USER') this.owner = this.yielded ? 'PAUSED' : 'IDLE';
    this.reason = reason; this.notify();
  }

  recoverAfterError(reason = 'Recovered after error; fresh observation required.'): DesktopControlSnapshot {
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) { this.emergencyStop(); return this.snapshot(); }
    if (this.readSettings().desktopControlMode === 'user_control') { this.setMode('user_control'); return this.snapshot(); }
    this.clearLease(); this.owner = 'PAUSED'; this.yielded = true; this.focus.requiresFocusValidation = true;
    this.reason = this.deskMcpConnected ? reason : `DESK_MCP_DISCONNECTED: ${reason}`;
    return this.snapshot();
  }

  emergencyStop(): void {
    this.controlGeneration += 1; this.authStore.clear();
    this.abortAllActiveActions('EMERGENCY_STOP_ACTIVE: desktop control is locked.');
    this.clearLease(); this.owner = 'STOPPED'; this.reason = 'Emergency Stop invalidated the desktop control lease.';
    this.yielded = true; this.focus.requiresFocusValidation = true; this.notify();
  }

  resetAfterEmergencyStop(): void {
    this.controlGeneration += 1; this.authStore.clear(); this.acceptedOperations.clear(); this.clearLease(); this.lastHumanInputAt = null;
    this.owner = 'IDLE'; this.yielded = false; this.focus.requiresFocusValidation = false;
    this.lastActivitySource = 'idle'; this.reason = 'Emergency Stop reset; a fresh observation is required.'; this.notify();
  }

  observeWindow(taskId: string, title: string, id?: string | null, pid?: number | null, proc?: string | null): void { this.focus.observe(taskId, title, id, pid, proc); }
  hasExpectedWindow(taskId: string): boolean { return this.focus.hasExpected(taskId); }
  verifyWindow(taskId: string, title: string, id?: string | null, pid?: number | null): boolean {
    const res = this.focus.verify(taskId, title, id, pid);
    if (res.ok) return true;
    this.clearLease(undefined, true); this.owner = 'PAUSED'; this.yielded = true;
    if (res.externalChange) { if (this.lastActivitySource !== 'human_input') this.lastActivitySource = 'external_process'; this.lastActivityAt = Date.now(); }
    this.reason = res.reason ?? 'Window focus changed.'; return false;
  }

  async run<T>(taskId: string, toolName: string, signal: AbortSignal | undefined, action: (signal: AbortSignal) => Promise<T>, authorization?: DesktopControlAuthorization, executionId?: string): Promise<T> {
    if (OBSERVE_TOOLS.has(toolName)) {
      if (this.owner === 'STOPPED' || killSwitch.isStopped()) throw new Error('EMERGENCY_STOP_ACTIVE: desktop control is locked by Emergency Stop.');
      if (!this.deskMcpConnected) throw new Error('DESK_MCP_DISCONNECTED: desk-mcp is disconnected.');
      const actionController = new AbortController();
      const actionSignal = signal ? AbortSignal.any([signal, actionController.signal]) : actionController.signal;
      if (actionSignal.aborted) throw new Error('Desktop observation cancelled before dispatch.');
      this.activeActionControllers.add(actionController);
      try {
        return await action(actionSignal);
      } finally {
        this.activeActionControllers.delete(actionController);
      }
    }
    let unlock!: () => void;
    const prior = this.tail;
    this.tail = new Promise<void>((resolve) => { unlock = resolve; });
    await prior;
    const sequenceId = randomUUID();
    let acquiredLeaseId: string | null = null;
    let leaseScope: 'single' | 'task' = 'single';
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    const actionController = new AbortController();
    const actionSignal = signal ? AbortSignal.any([signal, actionController.signal]) : actionController.signal;
    try {
      const acquired = await this.acquire(taskId, toolName, actionSignal, sequenceId, authorization, executionId);
      acquiredLeaseId = acquired.id; leaseScope = acquired.scope; this.activeActionControllers.add(actionController);
      if (actionSignal.aborted) throw new Error('GUI action cancelled before dispatch.');
      heartbeatTimer = setInterval(() => { if (acquiredLeaseId) this.heartbeat(taskId, acquiredLeaseId); }, this.heartbeatMs);
      heartbeatTimer.unref?.();
      return await action(actionSignal);
    } catch (error) {
      if (acquiredLeaseId && leaseScope === 'single' && this.lease?.id === acquiredLeaseId && this.owner !== 'STOPPED' && this.owner !== 'USER') {
        if (this.owner === 'PAUSED' && this.yielded) { this.clearLease(); this.reason = error instanceof Error ? error.message : 'GUI action yielded.'; }
        else this.release(taskId, error instanceof Error ? error.message : 'GUI action failed.');
      }
      throw error;
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      this.activeActionControllers.delete(actionController);
      if (acquiredLeaseId && leaseScope === 'single' && this.lease?.id === acquiredLeaseId && this.owner === 'AI') {
        this.clearLease(taskId, true); this.owner = 'IDLE'; this.yielded = false;
        this.reason = 'Approved single GUI operation finished; desktop control returned to the user.';
      }
      if (this.activeSequenceId === sequenceId) this.activeSequenceId = null;
      unlock(); this.notify();
    }
  }

  private async acquire(taskId: string, toolName: string, signal: AbortSignal | undefined, sequenceId: string, authorization?: DesktopControlAuthorization, executionId?: string): Promise<{ id: string; scope: 'single' | 'task' }> {
    if (this.owner === 'STOPPED' || killSwitch.isStopped()) { this.emergencyStop(); throw new Error('EMERGENCY_STOP_ACTIVE: desktop control is locked by Emergency Stop.'); }
    if (signal?.aborted) throw new Error('GUI lease request cancelled.');
    if (this.acceptedOperations.size > 0) throw new Error('GUI_OPERATION_UNCERTAIN: an earlier desk-mcp action may still be running; wait for its result before approving another action.');
    const waitMs = this.getCooperativeIdleWaitMs();
    if (waitMs > 0) {
      await waitInterruptible(waitMs, killSwitch.combineSignal(signal));
      if (killSwitch.isStopped()) { this.emergencyStop(); throw new Error('EMERGENCY_STOP_ACTIVE: desktop control is locked by Emergency Stop.'); }
    }
    this.authStore.consume(taskId, toolName, executionId, authorization);
    if (!this.deskMcpConnected) throw new Error('DESK_MCP_DISCONNECTED: desk-mcp is disconnected; reconnect before running GUI actions.');
    const now = Date.now();
    if (this.lease && (this.lease.expiresAt <= now || this.lease.maxExpiresAt <= now)) this.release(this.lease.taskId, 'Control lease expired.');
    const old = this.lease;
    if (old && old.expiresAt > now && old.taskId !== taskId) throw new Error(`GUI_BUSY: task ${old.taskId} owns the desktop lease until ${new Date(old.expiresAt).toISOString()}.`);
    const mode = this.readSettings().desktopControlMode;
    if (mode === 'user_control') { this.setMode('user_control'); throw new Error('USER_CONTROL_ACTIVE: release User Control before starting GUI actions.'); }
    if (this.owner === 'USER') this.setMode(mode);
    if (!OBSERVE_TOOLS.has(toolName) && !FOCUS_CHANGING_TOOLS.has(toolName) && this.yielded) { this.yielded = false; this.owner = 'PAUSED'; }
    const focusCheck = validateFocusBeforeAcquire({ toolName, taskId, observeTools: OBSERVE_TOOLS, focusChangingTools: FOCUS_CHANGING_TOOLS, focus: this.focus });
    if (!focusCheck.ok) { this.owner = 'PAUSED'; this.reason = 'Active window focus validation is required before resuming GUI actions.'; throw new Error(focusCheck.error); }
    this.lease = createNextLease({ old, taskId, now, leaseMs: this.leaseMs, taskMaxDurationMs: this.taskMaxDurationMs, authorization });
    this.lastHeartbeatAt = now; this.lastActivitySource = 'nexus_automation'; this.lastActivityAt = now;
    this.activeSequenceId = sequenceId; this.owner = 'AI';
    this.reason = this.lease.scope === 'task' ? 'Persistent task desktop control lease active.' : mode === 'ai_control' ? 'Temporary AI Control lease.' : 'Cooperative desktop lease granted.';
    this.scheduleExpiry(); if (this.lease.scope === 'task') this.timers.startHeartbeat(this.heartbeatMs, () => this.heartbeat(taskId, this.lease?.id));
    this.notify(); return { id: this.lease.id, scope: this.lease.scope };
  }
}

export const desktopControlArbiter = new DesktopControlArbiter();
