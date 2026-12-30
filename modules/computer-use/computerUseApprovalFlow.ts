import { randomUUID } from 'node:crypto';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { emitTaskEvent, emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import type {
  DesktopControlRequestDecision,
  DesktopControlRequestSnapshot,
  NormalizedComputerTool,
  PendingApprovalRecord,
} from '../../shared/contracts/computerUseTypes.ts';
import { desktopControlArbiter, type DesktopControlAuthorization } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { controlOperationSummary } from './computerUseOverlayMapper.ts';

const APPROVAL_TIMEOUT_MS = 120_000;
const CONTROL_REQUEST_TIMEOUT_MS = 120_000;

interface PendingApprovalEntry {
  record: PendingApprovalRecord;
  resolve: (approved: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingDesktopControlEntry {
  request: DesktopControlRequestSnapshot;
  generation: number;
  signal: AbortSignal;
  timer: ReturnType<typeof setTimeout>;
  resolve: (authorization: DesktopControlAuthorization | null) => void;
  promise: Promise<DesktopControlAuthorization | null>;
  onAbort: () => void;
}

type ControlTaskEventType =
  | 'desktop.control_requested'
  | 'desktop.control_approved'
  | 'desktop.control_acquired'
  | 'desktop.control_reclaimed'
  | 'desktop.control_released'
  | 'desktop.control_later'
  | 'desktop.control_deny'
  | 'desktop.control_expired'
  | 'desktop.control_cancelled';

export class ComputerUseApprovalFlow {
  private readonly pendingApprovals = new Map<string, PendingApprovalEntry>();
  private pendingDesktopControl: PendingDesktopControlEntry | null = null;
  private readonly deniedDesktopControlScopes = new Map<string, number>();

  constructor(
    private readonly onStatusChanged: () => void,
    private readonly getActiveWindow: () => string | null,
  ) {}

  getPendingApprovalsCount(): number { return this.pendingApprovals.size; }
  getPendingControlRequest(): DesktopControlRequestSnapshot | null { return this.pendingDesktopControl?.request ?? null; }
  listPendingApprovals(): PendingApprovalRecord[] { return [...this.pendingApprovals.values()].map((e) => e.record); }

  private emitControlTaskEvent(
    type: ControlTaskEventType,
    req: DesktopControlRequestSnapshot,
    status: string,
  ): void {
    if (!req.taskId || req.taskId.startsWith('computer-use-manual-')) return;
    try {
      emitTaskEvent({
        type, taskId: req.taskId, runId: req.executionId, agentId: req.agentId,
        toolName: req.toolName, operationSummary: req.operationSummary, status, sideEffectState: 'none',
      });
    } catch { /* Event recording cannot change the user decision. */ }
  }

  clearTask(taskId: string): void {
    for (const key of this.deniedDesktopControlScopes.keys()) {
      if (key.startsWith(`${taskId}\u0000`)) this.deniedDesktopControlScopes.delete(key);
    }
    if (this.pendingDesktopControl?.request.taskId === taskId) {
      this.finishPendingDesktopControl('cancelled', this.pendingDesktopControl.request.id);
    }
  }

  cancelPendingControl(): void {
    if (this.pendingDesktopControl) this.finishPendingDesktopControl('cancelled', this.pendingDesktopControl.request.id);
  }

  rejectAllApprovals(): void {
    for (const [id, entry] of this.pendingApprovals) {
      clearTimeout(entry.timer);
      entry.record.status = 'rejected';
      entry.resolve(false);
      this.pendingApprovals.delete(id);
    }
  }

  resolveApproval(approvalId: string, approved: boolean): PendingApprovalRecord | null {
    const entry = this.pendingApprovals.get(approvalId);
    if (!entry) return null;
    this.pendingApprovals.delete(approvalId);
    clearTimeout(entry.timer);
    const finalApproved = approved && !killSwitch.isStopped();
    entry.record.status = finalApproved ? 'approved' : 'rejected';
    entry.resolve(finalApproved);
    this.onStatusChanged();
    return entry.record;
  }

  async requestApproval(
    agent: AgentRecord,
    tool: NormalizedComputerTool,
    args: Record<string, unknown>,
    reason: string,
    sensitive: boolean,
  ): Promise<boolean> {
    if (killSwitch.isStopped()) return false;
    const id = `appr-${randomUUID()}`;
    const record: PendingApprovalRecord = {
      id, agentId: agent.id, agentName: agent.name, toolName: tool.name,
      source: tool.source, args, reason, sensitive, createdAt: new Date().toISOString(), status: 'pending',
    };
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pendingApprovals.has(id)) return;
        this.pendingApprovals.delete(id);
        record.status = 'expired';
        resolve(false);
        this.onStatusChanged();
      }, APPROVAL_TIMEOUT_MS);
      this.pendingApprovals.set(id, { record, resolve, timer });
      try { emitTaskEvent({ type: 'computer.approval_needed', approval: record }); } catch { /* ignore */ }
      this.onStatusChanged();
    });
  }

  finishPendingDesktopControl(
    decision: 'approve' | 'deny' | 'expired' | 'cancelled',
    id?: string,
  ): { id: string; decision: string } | null {
    const entry = this.pendingDesktopControl;
    if (!entry || (id && entry.request.id !== id)) return null;
    clearTimeout(entry.timer);
    entry.signal.removeEventListener('abort', entry.onAbort);
    this.pendingDesktopControl = null;

    let authorization: DesktopControlAuthorization | null = null;
    if (decision === 'approve' && !entry.signal.aborted && !killSwitch.isStopped() && entry.generation === desktopControlArbiter.getGeneration()) {
      if (entry.request.scope === 'task') {
        authorization = desktopControlArbiter.authorizeTask(entry.request.taskId, entry.request.executionId);
        if (desktopControlArbiter.snapshot().deskMcpConnected) {
          desktopControlArbiter.acquireTaskLease(entry.request.taskId, authorization);
          this.emitControlTaskEvent('desktop.control_acquired', entry.request, 'AI_CONTROL');
        }
      } else {
        authorization = desktopControlArbiter.authorize(entry.request.taskId, entry.request.executionId, entry.request.toolName);
      }
    } else if (decision === 'deny' || decision === 'expired') {
      this.deniedDesktopControlScopes.set(`${entry.request.taskId}\u0000${entry.request.executionId}\u0000${entry.request.toolName}`, Date.now() + 60 * 60_000);
    }

    const outcome = authorization ? 'approved' : decision === 'approve' ? 'cancelled' : decision;
    this.emitControlTaskEvent(`desktop.control_${outcome}` as ControlTaskEventType, entry.request, outcome);
    try {
      emitTransientEvent({
        type: 'computer.control.decision',
        requestId: entry.request.id, taskId: entry.request.taskId, executionId: entry.request.executionId, decision: outcome,
      });
    } catch { /* UI can refresh from status. */ }
    entry.resolve(authorization);
    this.onStatusChanged();
    return { id: entry.request.id, decision: outcome };
  }

  async requestDesktopControl(
    agent: AgentRecord,
    tool: NormalizedComputerTool,
    args: Record<string, unknown>,
    taskId: string | undefined,
    executionId: string | undefined,
    signal: AbortSignal,
    scope: 'single' | 'task' = 'single',
  ): Promise<DesktopControlAuthorization | null> {
    const requestTaskId = taskId ?? `computer-use-manual-${randomUUID()}`;
    const requestExecutionId = executionId ?? `${requestTaskId}:manual-${randomUUID()}`;
    const scopeKey = `${requestTaskId}\u0000${requestExecutionId}\u0000${tool.name}`;
    if (signal.aborted || killSwitch.isStopped()) return null;
    for (const [key, expiresAt] of this.deniedDesktopControlScopes) {
      if (expiresAt <= Date.now()) this.deniedDesktopControlScopes.delete(key);
    }
    const deniedUntil = this.deniedDesktopControlScopes.get(scopeKey);
    if (deniedUntil && deniedUntil > Date.now()) return null;
    if (deniedUntil) this.deniedDesktopControlScopes.delete(scopeKey);

    const current = this.pendingDesktopControl;
    if (current) {
      if (current.request.taskId === requestTaskId && current.request.executionId === requestExecutionId && current.request.toolName === tool.name) {
        return current.promise;
      }
      throw new Error('GUI_BUSY: another desktop control request is waiting for the user.');
    }

    const now = Date.now();
    const request: DesktopControlRequestSnapshot = {
      id: `control-${randomUUID()}`,
      taskId: requestTaskId,
      executionId: requestExecutionId,
      agentId: agent.id,
      agentName: agent.name,
      toolName: tool.name,
      operationSummary: scope === 'task'
        ? `Kontrola pulpitu na czas zadania (${controlOperationSummary(tool.name, args)})`
        : controlOperationSummary(tool.name, args),
      windowName: this.getActiveWindow(),
      scope,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + CONTROL_REQUEST_TIMEOUT_MS).toISOString(),
      status: 'pending',
    };
    const generation = desktopControlArbiter.getGeneration();
    let resolve!: (authorization: DesktopControlAuthorization | null) => void;
    const promise = new Promise<DesktopControlAuthorization | null>((done) => { resolve = done; });
    const onAbort = () => { this.finishPendingDesktopControl('cancelled', request.id); };
    const timer = setTimeout(() => { this.finishPendingDesktopControl('expired', request.id); }, CONTROL_REQUEST_TIMEOUT_MS);
    this.pendingDesktopControl = { request, generation, signal, timer, resolve, promise, onAbort };
    signal.addEventListener('abort', onAbort, { once: true });
    if (taskId) this.emitControlTaskEvent('desktop.control_requested', request, 'WAITING_FOR_PERMISSION');
    try { emitTransientEvent({ type: 'computer.control.requested', request }); } catch { /* Status polling fallback. */ }
    this.onStatusChanged();
    return promise;
  }

  resolveDesktopControlRequest(id: string, decision: DesktopControlRequestDecision): { id: string; decision: string } | null {
    if (decision === 'later') {
      const entry = this.pendingDesktopControl;
      if (!entry || entry.request.id !== id) return null;
      entry.request.deferred = true;
      this.emitControlTaskEvent('desktop.control_later', entry.request, 'WAITING_FOR_PERMISSION');
      try { emitTransientEvent({ type: 'computer.control.requested', request: entry.request }); } catch { /* Fallback. */ }
      this.onStatusChanged();
      return { id, decision: 'deferred' };
    }
    return this.finishPendingDesktopControl(decision, id);
  }
}
