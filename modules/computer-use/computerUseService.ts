import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../shared/database/db/connection.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { emitTaskEvent, emitTransientEvent, type ComputerOverlayEvent } from '../../shared/event-hub/eventHub.ts';
import { appLifecycleManager, type TaskCleanupReport, type TaskTerminalOutcome } from './appLifecycleManager.ts';
import { ComputerUseApprovalFlow } from './computerUseApprovalFlow.ts';
import { captureDesktopScreenshot, refreshDeskMcpMeta, type CaptureScreenshotOptions } from './computerUseCapture.ts';
import { dispatchDeskMcpTool } from './computerUseDeskDispatch.ts';
import { dispatchLocalTool, getLocalNonShellTools, getLocalShellTools, validateAndNormalizeToolArgs } from './computerUseLocalDispatch.ts';
import { controlOperationSummary, mapToolToOverlayMeta } from './computerUseOverlayMapper.ts';
import { evaluateAccess } from './computerUsePermissions.ts';
import { ComputerUseRepository } from './computerUseRepo.ts';
import { buildComputerUseStatus } from './computerUseStatusBuilder.ts';
import type {
  ComputerToolResult, ComputerUseLogEntry, ComputerUseSettings, ComputerUseStatusSnapshot,
  DesktopControlRequestDecision, NormalizedComputerTool, PendingApprovalRecord, RecentComputerAction, ScreenshotSnapshot,
} from '../../shared/contracts/computerUseTypes.ts';
import { desktopControlArbiter, type DesktopControlAuthorization } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { runDesktopControlPreflight } from '../../shared/desktop-control/desktopControlPreflight.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { humanActivityDetector } from './humanActivityDetector.ts';
import { EmergencyStopError, killSwitch } from '../../shared/security/killSwitch.ts';
import { operationLifecycle } from './operationLifecycle.ts';
import { clearDesktopSnapshot } from './postActionExecution.ts';
import { isCoordinateSensitiveCall, screenshotFreshness } from './screenshotFreshness.ts';
import { buildSpecializationsSnapshot } from './specializationsSnapshot.ts';
import { resolveToolSource } from './computerUseToolClassification.ts';
import { connectorManager } from '../connectors/connectorManager.ts';

const MAX_RECENT_ACTIONS = 8;
const MUTATING_EXTRA_CONTROL_TOOLS = new Set([
  'os_close_app', 'os_focus_window', 'uia_action',
  'input_key_hold', 'input_mouse_move_relative', 'input_mouse_drag',
]);
const requiresDesktopControl = (toolName: string): boolean =>
  toolName.startsWith('computer_') || MUTATING_EXTRA_CONTROL_TOOLS.has(toolName);

class ComputerUseService {
  private paused = false;
  private pauseWaiters = new Set<() => void>();
  private activeSessionIds = new Set<string>();
  private controllingAgentId: string | null = null;
  private controllingAgentName: string | null = null;
  private currentTaskId: string | null = null;
  private currentTaskSummary: string | null = null;
  private currentOperation: string | null = null;
  private activeWindow: string | null = null;
  private screenResolution: string | null = null;
  private recentActions: RecentComputerAction[] = [];
  private latestScreenshot: ScreenshotSnapshot | null = null;
  private sessionAbortController = new AbortController();
  private readonly approvals = new ComputerUseApprovalFlow(() => this.emitStatusEvent(), () => this.activeWindow);

  constructor() {
    desktopControlArbiter.subscribe(() => this.emitStatusEvent());
    killSwitch.registerKillHook(() => {
      const prevTask = this.currentTaskId;
      this.paused = true; this.sessionAbortController.abort(new EmergencyStopError('Emergency Stop activated'));
      this.sessionAbortController = new AbortController(); this.approvals.rejectAllApprovals(); this.approvals.cancelPendingControl();
      if (prevTask) { operationLifecycle.cancelTaskPending(prevTask, 'Emergency Stop activated'); operationLifecycle.pruneTask(prevTask); clearDesktopSnapshot(prevTask); }
      this.clearControllerState(); this.currentTaskId = null; this.currentTaskSummary = null; this.activeSessionIds.clear();
      screenshotFreshness.invalidateAll('Emergency Stop activated.'); this.wakePauseWaiters();
    });
  }

  private readonly repo = () => new ComputerUseRepository(getDatabase());
  private emitStatusEvent(status?: ComputerUseStatusSnapshot): void { try { emitTaskEvent({ type: 'computer.status', status: status ?? this.getStatus({ includeScreenshot: false }) }); } catch { /* ignore */ } }
  private pushRecentAction(toolName: string, status: ComputerToolResult['status'], agentName: string): void { this.recentActions.unshift({ toolName, status, timestamp: new Date().toISOString(), agentName }); if (this.recentActions.length > MAX_RECENT_ACTIONS) this.recentActions.length = MAX_RECENT_ACTIONS; }
  private emitOverlay(partial: Omit<ComputerOverlayEvent, 'type' | 'sessionId' | 'agentId' | 'agentName' | 'timestamp'> & { sessionId?: string; agentId?: string; agentName?: string }): void {
    try { emitTransientEvent({ type: 'computer.overlay', sessionId: partial.sessionId ?? this.currentTaskId ?? `cu-ep-${killSwitch.getEpoch()}`, agentId: partial.agentId ?? this.controllingAgentId ?? 'system', agentName: partial.agentName ?? this.controllingAgentName ?? 'NEXUS AI', taskSummary: partial.taskSummary ?? this.currentTaskSummary ?? undefined, ...partial, timestamp: Date.now() }); } catch { /* ignore */ }
  }
  private wakePauseWaiters(): void { for (const fn of [...this.pauseWaiters]) fn(); }
  private clearControllerState(): void { this.controllingAgentId = null; this.controllingAgentName = null; this.currentOperation = null; }

  setActiveTask(taskId: string, summary?: string): void {
    this.activeSessionIds.add(taskId); this.currentTaskId = taskId;
    this.currentTaskSummary = summary ? summary.slice(0, 140) : null;
    appLifecycleManager.beginTask(taskId); this.emitStatusEvent();
    if (!killSwitch.isStopped()) this.emitOverlay({ sessionId: taskId, taskSummary: this.currentTaskSummary ?? undefined, action: 'session_started', state: 'WAITING', hasCoords: false, status: 'started' });
  }

  async finalizeTaskLifecycle(taskId: string, outcome: TaskTerminalOutcome): Promise<TaskCleanupReport> {
    return { taskId, outcome, skippedDueToEmergencyStop: killSwitch.isStopped(), verifiedFiles: [], apps: [], summary: 'Automatic application cleanup was skipped; closing windows requires a separate user-approved GUI action.' };
  }

  clearActiveTask(taskId?: string, outcome?: 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'STOPPED'): void {
    const resolvedTaskId = taskId ?? this.currentTaskId ?? undefined;
    if (resolvedTaskId) {
      if (desktopControlArbiter.releaseTaskLease(resolvedTaskId, `Task ended (${outcome ?? 'unknown'}).`)) { try { emitTaskEvent({ type: 'desktop.control_released', taskId: resolvedTaskId, runId: resolvedTaskId, agentId: this.controllingAgentId ?? 'system', toolName: 'desktop_control', operationSummary: `Kontrola pulpitu zwolniona (${outcome ?? 'completed'})`, status: outcome ?? 'COMPLETED', sideEffectState: 'none' }); } catch { /* ignore */ } }
      desktopControlArbiter.revokeTaskAuthorizations(resolvedTaskId); appLifecycleManager.releaseTask(resolvedTaskId); screenshotFreshness.clearTask(resolvedTaskId);
      clearDesktopSnapshot(resolvedTaskId); operationLifecycle.cancelTaskPending(resolvedTaskId, `Task ended (${outcome ?? 'unknown'}).`); operationLifecycle.pruneTask(resolvedTaskId);
      this.approvals.clearTask(resolvedTaskId); this.activeSessionIds.delete(resolvedTaskId);
    }
    desktopControlArbiter.release(resolvedTaskId, `Task ended (${outcome ?? 'unknown'}).`);
    if (!taskId || this.currentTaskId === taskId) { const next = [...this.activeSessionIds][this.activeSessionIds.size - 1] ?? null; this.currentTaskId = next; if (!next) this.currentTaskSummary = null; }
    this.emitStatusEvent(); if (this.activeSessionIds.size > 0 && !killSwitch.isStopped()) return;
    const stopped = killSwitch.isStopped() || outcome === 'STOPPED';
    this.emitOverlay({ sessionId: resolvedTaskId, action: 'session_stopped', state: stopped ? 'STOPPED' : 'IDLE', hasCoords: false, status: stopped ? 'blocked' : outcome === 'CANCELLED' ? 'cancelled' : outcome === 'FAILED' ? 'error' : 'verified' });
  }

  async waitWhilePaused(signal?: AbortSignal): Promise<boolean> {
    while (this.paused) {
      if (killSwitch.isStopped() || signal?.aborted || this.sessionAbortController.signal.aborted) return false;
      await new Promise<void>((resolve) => {
        const ksSignal = killSwitch.getSignal();
        const done = () => { this.pauseWaiters.delete(done); signal?.removeEventListener('abort', done); this.sessionAbortController.signal.removeEventListener('abort', done); ksSignal.removeEventListener('abort', done); resolve(); };
        this.pauseWaiters.add(done); signal?.addEventListener('abort', done, { once: true });
        this.sessionAbortController.signal.addEventListener('abort', done, { once: true }); ksSignal.addEventListener('abort', done, { once: true });
      });
    }
    return !killSwitch.isStopped() && !signal?.aborted && !this.sessionAbortController.signal.aborted;
  }

  getSettings(): ComputerUseSettings { return this.repo().getSettings(); }
  updateSettings(patch: Partial<ComputerUseSettings>): ComputerUseSettings {
    const updated = this.repo().updateSettings(patch);
    if (patch.desktopControlMode !== undefined) desktopControlArbiter.setMode(updated.desktopControlMode);
    this.emitStatusEvent(); return updated;
  }
  listTools(): NormalizedComputerTool[] {
    let connectorTools: NormalizedComputerTool[] = [];
    try { connectorTools = connectorManager.getActiveComputerTools(getDatabase()); } catch { /* db unavailable */ }
    return [...deskMcpManager.getDiscoveredTools(), ...getLocalNonShellTools(), ...getLocalShellTools(this.getSettings()), ...connectorTools];
  }
  getSpecializations() { return buildSpecializationsSnapshot(this.currentOperation); }
  listLogs(limit = 100): ComputerUseLogEntry[] { return this.repo().listLogs(limit); }
  clearLogs(): void { this.repo().clearLogs(); }
  listPendingApprovals(): PendingApprovalRecord[] { return this.approvals.listPendingApprovals(); }
  resolveApproval(approvalId: string, approved: boolean): PendingApprovalRecord | null { return this.approvals.resolveApproval(approvalId, approved); }
  resolveDesktopControlRequest(id: string, decision: DesktopControlRequestDecision): { id: string; decision: string } | null { return this.approvals.resolveDesktopControlRequest(id, decision); }
  getSessionSignal(): AbortSignal { return killSwitch.combineSignal(this.sessionAbortController.signal); }

  reclaimDesktopControl(reason = 'User reclaimed desktop control.'): ComputerUseStatusSnapshot {
    const prevTaskId = desktopControlArbiter.snapshot().taskId ?? this.currentTaskId ?? undefined;
    const result = desktopControlArbiter.reclaimByUser(reason);
    humanActivityDetector.reset(); this.approvals.cancelPendingControl();
    if (prevTaskId && !prevTaskId.startsWith('computer-use-manual-')) {
      try { emitTaskEvent({ type: 'desktop.control_reclaimed', taskId: prevTaskId, runId: prevTaskId, agentId: this.controllingAgentId ?? 'system', toolName: 'desktop_control', operationSummary: reason, status: 'USER_CONTROL', sideEffectState: 'none' }); } catch { /* ignore */ }
    }
    this.emitOverlay({ action: 'control_reclaimed', state: 'USER_CONTROL', hasCoords: false, status: 'blocked', windowLabel: result.inFlightMayContinue ? 'New actions blocked; an accepted action may still finish.' : 'User control restored.' });
    this.emitStatusEvent(); return this.getStatus();
  }

  reportHumanActivity(input: { kind: 'mouse_move' | 'mouse_click' | 'key_press'; detail?: string }): { reclaimed: boolean; status: ComputerUseStatusSnapshot } {
    const snap = desktopControlArbiter.snapshot();
    if (snap.owner !== 'AI' || humanActivityDetector.isAiMouseActive()) return { reclaimed: false, status: this.getStatus() };
    desktopControlArbiter.recordHumanInput(Date.now());
    const reason = input.detail ? `Human activity detected: ${input.detail}` : `Human ${input.kind} detected; control returned to user.`;
    return { reclaimed: true, status: this.reclaimDesktopControl(reason) };
  }

  getStatus(opts?: { includeScreenshot?: boolean }): ComputerUseStatusSnapshot {
    const settings = this.getSettings();
    return buildComputerUseStatus({ paused: this.paused, controllingAgentId: this.controllingAgentId, controllingAgentName: this.controllingAgentName, currentTaskId: this.currentTaskId, currentTaskSummary: this.currentTaskSummary, currentOperation: this.currentOperation, activeWindow: this.activeWindow, screenResolution: this.screenResolution, recentActions: this.recentActions, pendingApprovalsCount: this.approvals.getPendingApprovalsCount(), latestScreenshot: this.latestScreenshot, specializations: this.getSpecializations(), settings, desktopControlRequest: this.approvals.getPendingControlRequest(), controlSnapshot: desktopControlArbiter.snapshot(settings.desktopControlMode), localNonShellToolCount: getLocalNonShellTools().length, shellToolCount: getLocalShellTools(settings).length, includeScreenshot: opts?.includeScreenshot });
  }

  async start(): Promise<ComputerUseStatusSnapshot> { killSwitch.assertAuthorized(); try { await deskMcpManager.start(); await refreshDeskMcpMeta((r) => { this.screenResolution = r; }, (w) => { this.activeWindow = w; }); } finally { this.emitStatusEvent(); } return this.getStatus(); }
  async stop(): Promise<ComputerUseStatusSnapshot> {
    await deskMcpManager.stop(); desktopControlArbiter.release(undefined, 'desk-mcp stopped; desktop lease released.');
    this.controllingAgentId = null; this.controllingAgentName = null; this.currentOperation = null;
    this.wakePauseWaiters(); this.emitStatusEvent(); return this.getStatus();
  }
  async reconnect(): Promise<ComputerUseStatusSnapshot> {
    killSwitch.assertAuthorized(); await deskMcpManager.reconnect();
    await refreshDeskMcpMeta((r) => { this.screenResolution = r; }, (w) => { this.activeWindow = w; });
    this.emitStatusEvent(); return this.getStatus();
  }
  pause(): ComputerUseStatusSnapshot { this.paused = true; this.emitStatusEvent(); return this.getStatus(); }
  resume(): ComputerUseStatusSnapshot { killSwitch.assertAuthorized(); this.paused = false; this.wakePauseWaiters(); this.emitStatusEvent(); return this.getStatus(); }

  cancelCurrent(): ComputerUseStatusSnapshot {
    const prevTaskId = this.currentTaskId ?? undefined;
    if (prevTaskId) {
      desktopControlArbiter.releaseTaskLease(prevTaskId, 'Computer Use task cancelled.');
      this.activeSessionIds.delete(prevTaskId); appLifecycleManager.releaseTask(prevTaskId); screenshotFreshness.clearTask(prevTaskId);
      operationLifecycle.cancelTaskPending(prevTaskId, 'Computer Use task cancelled.'); operationLifecycle.pruneTask(prevTaskId); clearDesktopSnapshot(prevTaskId);
    } else { this.activeSessionIds.clear(); appLifecycleManager.clearAllTasks(); screenshotFreshness.clearAll(); }
    desktopControlArbiter.release(prevTaskId, 'Computer Use task cancelled.');
    this.sessionAbortController.abort(); this.sessionAbortController = new AbortController();
    deskMcpManager.cancelAllInFlight(); this.approvals.rejectAllApprovals(); this.approvals.cancelPendingControl();
    this.currentOperation = null; this.controllingAgentId = null; this.controllingAgentName = null; this.currentTaskId = null; this.currentTaskSummary = null;
    this.wakePauseWaiters(); this.emitStatusEvent();
    if (this.activeSessionIds.size === 0) this.emitOverlay({ sessionId: prevTaskId, action: 'session_stopped', state: 'IDLE', hasCoords: false, status: 'cancelled' });
    return this.getStatus();
  }

  triggerEmergencyStop(reason = 'Emergency stop triggered'): ComputerUseStatusSnapshot {
    const wasStopped = killSwitch.isStopped(); killSwitch.activate(reason);
    try { this.repo().appendLog({ agentId: 'system', agentName: 'Emergency Stop', toolName: 'EMERGENCY_STOP', source: 'desk_mcp', actionSummary: `GLOBAL KILL SWITCH ACTIVATED: ${reason}`, args: { reason, alreadyStopped: wasStopped }, status: 'blocked', verified: true, resultSummary: wasStopped ? 'Emergency Stop was already active.' : 'All actions cancelled and desk-mcp terminated.' }); } catch { /* ignore */ }
    if (!wasStopped) { try { emitTaskEvent({ type: 'computer.emergency_stop', active: true, reason }); } catch { /* ignore */ } }
    this.emitOverlay({ sessionId: `estop-${killSwitch.getEpoch()}`, agentId: 'system', agentName: 'Emergency Stop', action: 'emergency_stop', state: 'STOPPED', hasCoords: false, windowLabel: reason.slice(0, 64), status: 'blocked' });
    this.emitStatusEvent(); return this.getStatus();
  }

  resetEmergencyStop(): ComputerUseStatusSnapshot {
    const wasStopped = killSwitch.isStopped(); killSwitch.release(); desktopControlArbiter.resetAfterEmergencyStop();
    this.paused = false; this.wakePauseWaiters();
    if (wasStopped) { try { emitTaskEvent({ type: 'computer.emergency_stop', active: false, reason: 'Emergency stop released by user' }); } catch { /* ignore */ } }
    this.emitOverlay({ sessionId: `reset-${killSwitch.getEpoch()}`, agentId: 'system', agentName: 'NEXUS AI', action: 'session_stopped', state: 'IDLE', hasCoords: false, status: 'verified' });
    const status = this.getStatus(); this.emitStatusEvent(status); return status;
  }

  async captureScreenshot(options?: CaptureScreenshotOptions): Promise<ComputerToolResult> {
    return captureDesktopScreenshot({ currentTaskId: this.currentTaskId, controllingAgentId: this.controllingAgentId, controllingAgentName: this.controllingAgentName, activeWindow: this.activeWindow, screenResolution: this.screenResolution, currentOperation: this.currentOperation, repo: () => this.repo(), pushRecentAction: (t, s, a) => this.pushRecentAction(t, s, a), emitOverlay: (p) => this.emitOverlay(p), onResolution: (res) => { this.screenResolution = res; }, onActiveWindow: (win) => { this.activeWindow = win; }, onScreenshot: (snap) => { this.latestScreenshot = snap; } }, options);
  }

  private recordBlocked(params: { agent: AgentRecord; toolName: string; source: 'desk_mcp' | 'local_fs' | 'local_shell'; args: Record<string, unknown>; taskId?: string; error: string; started: number; status?: 'blocked' | 'cancelled' }): ComputerToolResult {
    const status = params.status ?? 'blocked'; this.pushRecentAction(params.toolName, status, params.agent.name);
    this.repo().appendLog({ agentId: params.agent.id, agentName: params.agent.name, taskId: params.taskId, toolName: params.toolName, source: params.source, actionSummary: `${status === 'cancelled' ? 'Cancelled' : 'Blocked'} ${params.toolName}`, args: params.args, status, verified: false, error: params.error });
    try { emitTaskEvent({ type: 'computer.action', agentId: params.agent.id, agentName: params.agent.name, toolName: params.toolName, status, verified: false }); } catch { /* ignore */ }
    return { ok: false, status, toolName: params.toolName, source: params.source, text: '', error: params.error, verified: false, durationMs: Date.now() - params.started };
  }

  async executeTool(params: { agent: AgentRecord; toolName: string; args?: Record<string, unknown>; taskId?: string; executionId?: string; signal?: AbortSignal; userApproved?: boolean; guiOnly?: boolean; beforeDispatch?: (meta: { toolName: string; mutating: boolean }) => void }): Promise<ComputerToolResult> {
    const started = Date.now(); const args = params.args ?? {}; const taskId = params.taskId ?? this.currentTaskId ?? undefined;
    const guessedSource = resolveToolSource(params.toolName);
    if (killSwitch.isStopped()) return this.recordBlocked({ agent: params.agent, toolName: params.toolName, source: guessedSource, args, taskId, error: killSwitch.getState().reason ? `Zablokowano przez Emergency Stop (${killSwitch.getState().reason}) — wyłącz go na górnym pasku, aby wznowić.` : 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', started });
    const combinedExternal = params.signal ? AbortSignal.any([params.signal, this.sessionAbortController.signal]) : this.sessionAbortController.signal;
    try {
      const execute = (epoch: number, signal: AbortSignal) => this.executeToolAuthorized({ ...params, args, taskId, started, expectedEpoch: epoch, signal });
      return requiresDesktopControl(params.toolName) ? await killSwitch.enqueueAction(({ epoch, signal }) => execute(epoch, signal), combinedExternal) : await execute(killSwitch.getEpoch(), AbortSignal.any([combinedExternal, killSwitch.getSignal()]));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.recordBlocked({ agent: params.agent, toolName: params.toolName, source: guessedSource, args, taskId, error: msg, started, status: err instanceof EmergencyStopError || /emergency stop/i.test(msg) ? 'blocked' : 'cancelled' });
    }
  }

  private async executeToolAuthorized(params: { agent: AgentRecord; toolName: string; args: Record<string, unknown>; taskId?: string; executionId?: string; started: number; expectedEpoch: number; signal: AbortSignal; userApproved?: boolean; guiOnly?: boolean; beforeDispatch?: (meta: { toolName: string; mutating: boolean }) => void }): Promise<ComputerToolResult> {
    let { args } = params; const { taskId, executionId, started, expectedEpoch, signal } = params;
    const desktopTaskId = taskId ?? `computer-use-manual-${randomUUID()}`; const settings = this.getSettings(); killSwitch.assertAuthorized(expectedEpoch);
    const localTool = getLocalNonShellTools().find((t) => t.name === params.toolName); const shellTool = getLocalShellTools(settings).find((t) => t.name === params.toolName);
    let tool: NormalizedComputerTool | undefined = localTool ?? shellTool ?? deskMcpManager.getTool(params.toolName);
    if (!tool && !localTool && !shellTool && !deskMcpManager.isConnected() && deskMcpManager.isInstalled()) {
      try { await deskMcpManager.start(); tool = deskMcpManager.getTool(params.toolName); } catch (err) { if (err instanceof EmergencyStopError || killSwitch.isStopped()) throw err; }
    }
    if (!tool) return this.recordBlocked({ agent: params.agent, toolName: params.toolName, source: 'desk_mcp', args, taskId, error: `Unknown tool "${params.toolName}".`, started, status: 'blocked' });
    if (params.guiOnly && tool.source !== 'desk_mcp') return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: `GUI_ONLY_MODE_BLOCKED: "${tool.name}" (${tool.source}) is forbidden in GUI-only mode.`, started });
    if (isCoordinateSensitiveCall(tool.name, args)) { const freshness = screenshotFreshness.check(desktopTaskId, this.activeWindow); if (!freshness.fresh) return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: `STALE_SCREENSHOT: ${freshness.reason ?? 'Screenshot is stale.'} Capture a fresh computer_screenshot first.`, started }); }
    const validated = validateAndNormalizeToolArgs(tool, args, taskId);
    if (!validated.ok) { this.pushRecentAction(tool.name, 'error', params.agent.name); this.repo().appendLog({ agentId: params.agent.id, agentName: params.agent.name, taskId, toolName: tool.name, source: tool.source, actionSummary: `Invalid args rejected for ${tool.name}`, args, status: 'error', verified: false, error: validated.error }); return { ok: false, status: 'error', toolName: tool.name, source: tool.source, text: '', error: validated.error, verified: false, durationMs: Date.now() - started }; }
    args = validated.args;
    let approved = Boolean(params.userApproved);
    const access = evaluateAccess({ agent: params.agent, tool, args, settings, emergencyStopped: killSwitch.isStopped(), paused: this.paused, userApproved: approved });
    if (access.decision === 'deny') return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: access.reason ?? 'Permission denied.', started });
    const isMutatingDesktop = requiresDesktopControl(tool.name) && tool.mutating;
    const skipRedundantApproval = isMutatingDesktop && !access.sensitive && settings.mode === 'ask_before_action';
    if (access.decision === 'require_approval' && !skipRedundantApproval) {
      approved = await this.approvals.requestApproval(params.agent, tool, args, access.reason ?? 'Approval required', access.sensitive);
      if (!approved) return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: `User rejected or timed out approval for "${tool.name}".`, started, status: 'cancelled' });
    }
    let controlAuthorization: DesktopControlAuthorization | undefined; let taskLeaseScope: 'single' | 'task' = 'single';
    if (isMutatingDesktop) {
      const existingTaskAuth = taskId && desktopControlArbiter.hasActiveTaskControl(desktopTaskId) ? desktopControlArbiter.getTaskAuthorization(desktopTaskId) : null;
      if (existingTaskAuth) { controlAuthorization = existingTaskAuth; taskLeaseScope = 'task'; }
      else {
        const preflight = await runDesktopControlPreflight({ toolName: tool.name, desktopTaskId, executionId, expectedEpoch, signal, fallbackActiveWindow: this.activeWindow });
      if (!preflight.ok) { this.clearControllerState(); this.emitStatusEvent(); return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: preflight.error, started }); }
      if (preflight.activeWindow) this.activeWindow = preflight.activeWindow;
      this.controllingAgentId = params.agent.id; this.controllingAgentName = params.agent.name; this.currentOperation = tool.name; this.emitStatusEvent();
      const requestScope: 'single' | 'task' = settings.mode === 'ask_before_action' || !taskId || taskId.startsWith('computer-use-manual-') ? 'single' : 'task';
      try { controlAuthorization = (await this.approvals.requestDesktopControl(params.agent, tool, args, desktopTaskId, executionId, signal, requestScope)) ?? undefined; if (controlAuthorization?.scope === 'task') taskLeaseScope = 'task'; }
      catch (err) { this.clearControllerState(); this.emitStatusEvent(); return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: err instanceof Error ? err.message : 'Desktop control request failed.', started }); }
      if (!controlAuthorization) { this.clearControllerState(); this.emitStatusEvent(); const aborted = signal.aborted || killSwitch.isStopped(); return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: aborted ? 'GUI_PERMISSION_CANCELLED: cancelled before any GUI action.' : `GUI_PERMISSION_DECLINED: user did not approve ${tool.name}.`, started, status: aborted ? 'cancelled' : 'blocked' }); }
      }
    }
    killSwitch.assertAuthorized(expectedEpoch); if (signal.aborted) return this.recordBlocked({ agent: params.agent, toolName: tool.name, source: tool.source, args, taskId, error: 'Action cancelled before execution.', started, status: 'cancelled' });
    params.beforeDispatch?.({ toolName: tool.name, mutating: tool.mutating });
    this.controllingAgentId = params.agent.id; this.controllingAgentName = params.agent.name; this.currentOperation = tool.name; this.emitStatusEvent();
    const overlayMeta = tool.name === 'computer_screenshot' ? null : mapToolToOverlayMeta(tool.name, args, this.activeWindow);
    const opSummary = overlayMeta ? controlOperationSummary(tool.name, args) : undefined;
    if (overlayMeta && !killSwitch.isStopped()) this.emitOverlay({ sessionId: taskId, agentId: params.agent.id, agentName: params.agent.name, ...overlayMeta, operationSummary: opSummary, status: 'started' });
    let result: ComputerToolResult;
    try {
      if (tool.name === 'computer_screenshot') {
        result = await this.captureScreenshot({ agentId: params.agent.id, agentName: params.agent.name, taskId, scale: typeof args.scale === 'number' ? args.scale : 1, format: args.format === 'jpeg' ? 'jpeg' : 'png', window: typeof args.window === 'string' ? args.window : undefined, hwnd: typeof args.hwnd === 'number' ? args.hwnd : undefined, region: typeof args.region === 'string' ? args.region : undefined, quality: typeof args.quality === 'number' ? args.quality : undefined });
        emitTaskEvent({ type: 'computer.action', agentId: params.agent.id, agentName: params.agent.name, toolName: tool.name, status: result.status, verified: result.verified });
        return result;
      }
      result = tool.source === 'desk_mcp'
        ? await dispatchDeskMcpTool({ tool, args, taskId, desktopTaskId, executionId, expectedEpoch, signal, controlAuthorization, activeWindow: this.activeWindow, started, onActiveWindow: (t) => { this.activeWindow = t; }, onAiMouseActive: (active) => { try { emitTransientEvent({ type: 'computer.ai_mouse', active }); } catch { /* ignore */ } } })
        : await dispatchLocalTool({ tool, args, settings, taskId, signal });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err); const isEmergency = err instanceof EmergencyStopError || /emergency stop/i.test(msg);
      result = { ok: false, status: isEmergency ? 'blocked' : /abort|cancel/i.test(msg) ? 'cancelled' : 'error', toolName: tool.name, source: tool.source, text: '', error: msg, verified: false, durationMs: Date.now() - started };
    } finally {
      this.controllingAgentId = null; this.controllingAgentName = null; this.currentOperation = null;
      if (tool.source === 'desk_mcp' && tool.mutating) screenshotFreshness.invalidate(taskId, `Mutating GUI action "${tool.name}" ran.`);
      if (controlAuthorization && taskLeaseScope !== 'task' && !desktopControlArbiter.hasActiveTaskControl(desktopTaskId)) this.emitOverlay({ sessionId: taskId, action: 'session_stopped', state: 'IDLE', hasCoords: false, status: 'verified' });
      this.emitStatusEvent();
    }
    if (overlayMeta && !killSwitch.isStopped()) this.emitOverlay({ sessionId: taskId, agentId: params.agent.id, agentName: params.agent.name, ...overlayMeta, operationSummary: opSummary, status: result.status === 'attempted' ? 'started' : result.status });
    this.pushRecentAction(tool.name, result.status, params.agent.name);
    this.repo().appendLog({ agentId: params.agent.id, agentName: params.agent.name, taskId, toolName: tool.name, source: tool.source, actionSummary: `${tool.name} by ${params.agent.name}`, args, status: result.status, verified: result.verified, resultSummary: result.text, error: result.error });
    try { emitTaskEvent({ type: 'computer.action', agentId: params.agent.id, agentName: params.agent.name, toolName: tool.name, status: result.status, verified: result.verified }); } catch { /* ignore */ }
    return result;
  }
}

export const computerUseService = new ComputerUseService();
export async function shutdownComputerUse(): Promise<void> { await deskMcpManager.stop(); }
