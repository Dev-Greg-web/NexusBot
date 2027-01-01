import { randomUUID } from 'node:crypto';
import { classifyTool } from '../computer-use/computerUsePermissions.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { taskResourceCoordinator } from '../tasks/taskResourceCoordinator.ts';
import { cancelOrchestratorTasks, type CancelOrchestratorTasksResult } from './liveCancelTasks.ts';
import type { LiveAnnotation } from './liveTypes.ts';

export type LiveToolErrorCode = 'CONSENT_REQUIRED' | 'DESKTOP_BUSY_NORMAL_MODE' | 'EMERGENCY_STOP_ACTIVE' | 'ABORTED' | 'TOOL_ERROR';

export interface LiveToolResult {
  ok: boolean;
  status: ComputerToolResult['status'];
  toolName: string;
  text: string;
  error?: string;
  errorCode?: LiveToolErrorCode;
  verified: boolean;
  durationMs: number;
  desktopLockHeld: boolean;
  raw?: ComputerToolResult;
}

export interface LiveToolBridgeDeps {
  executeTool: typeof computerUseService.executeTool;
  resourceCoordinator: Pick<typeof taskResourceCoordinator, 'tryAcquire' | 'release' | 'isResourceHeld'>;
  controlArbiter: Pick<typeof desktopControlArbiter, 'releaseTaskLease' | 'release'>;
  killSwitch: Pick<typeof killSwitch, 'isStopped' | 'getState' | 'registerKillHook'>;
}

export interface LiveToolBridgeOptions {
  sessionId: string;
  agent?: AgentRecord;
  hasConsent: () => boolean;
  onAnnotate?: (annotation: LiveAnnotation) => void;
  onClearAnnotations?: () => void;
  releaseAfterEach?: boolean;
  deps?: Partial<LiveToolBridgeDeps>;
}

const READ_ONLY_COMPUTER_TOOLS = new Set([
  'computer_screenshot', 'computer_active_window', 'computer_list_windows',
  'computer_windows', 'computer_cursor_pos', 'computer_screen_info',
  'computer_get_window', 'computer_observe',
]);

const MUTATING_UNIVERSAL_TOOLS = new Set([
  'os_close_app', 'os_focus_window', 'uia_action',
  'input_key_hold', 'input_mouse_move_relative', 'input_mouse_drag',
]);

export const isMutatingComputerTool = (toolName: string): boolean =>
  (toolName.startsWith('computer_') && !READ_ONLY_COMPUTER_TOOLS.has(toolName)) ||
  MUTATING_UNIVERSAL_TOOLS.has(toolName);

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function buildTargetAnnotation(toolName: string, args: Record<string, unknown>): LiveAnnotation | null {
  const x = num(args.x);
  const y = num(args.y);
  if (x === undefined || y === undefined) return null;
  const width = num(args.width);
  const height = num(args.height);
  if (width !== undefined && height !== undefined) {
    return { id: `live-ann-${randomUUID().slice(0, 8)}`, kind: 'box', x, y, width, height, label: toolName, color: '#38bdf8', ttlMs: 1800 };
  }
  const toX = num(args.toX ?? args.endX);
  const toY = num(args.toY ?? args.endY);
  if (toX !== undefined && toY !== undefined) {
    return { id: `live-ann-${randomUUID().slice(0, 8)}`, kind: 'arrow', x, y, toX, toY, label: toolName, color: '#f59e0b', ttlMs: 1800 };
  }
  return { id: `live-ann-${randomUUID().slice(0, 8)}`, kind: 'pulse', x, y, label: toolName, color: '#38bdf8', ttlMs: 1500 };
}

export function defaultLiveAgent(): AgentRecord {
  const now = new Date().toISOString();
  return {
    id: 'nexus-live', name: 'NEXUS LIVE', description: 'Interactive desktop live session assistant',
    category: 'Live', icon: 'mic', color: '#38bdf8', instructions: '',
    aiConfig: { mode: 'free_pool', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: true, params: { temperature: 0.4, maxTokens: 1024 } },
    role: 'specialist', isSystem: true, status: 'Ready', pinned: false, createdAt: now, updatedAt: now,
  };
}

const defaultDeps: LiveToolBridgeDeps = {
  executeTool: (params) => computerUseService.executeTool(params),
  resourceCoordinator: taskResourceCoordinator,
  controlArbiter: desktopControlArbiter,
  killSwitch,
};

export class LiveToolBridge {
  readonly sessionId: string;
  readonly lockOwnerId: string;
  private desktopLockHeld = false;
  private activeAbort: AbortController | null = null;
  private readonly agent: AgentRecord;
  private readonly hasConsent: () => boolean;
  private readonly onAnnotate?: (annotation: LiveAnnotation) => void;
  private readonly onClearAnnotations?: () => void;
  private readonly releaseAfterEach: boolean;
  private readonly deps: LiveToolBridgeDeps;
  private unregisterKillHook: (() => void) | null = null;

  constructor(opts: LiveToolBridgeOptions) {
    this.sessionId = opts.sessionId;
    this.lockOwnerId = `live:${opts.sessionId}`;
    this.agent = opts.agent ?? defaultLiveAgent();
    this.hasConsent = opts.hasConsent;
    this.onAnnotate = opts.onAnnotate;
    this.onClearAnnotations = opts.onClearAnnotations;
    this.releaseAfterEach = Boolean(opts.releaseAfterEach);
    this.deps = { ...defaultDeps, ...opts.deps };
    this.unregisterKillHook = this.deps.killSwitch.registerKillHook((reason) => {
      this.abortActive(`Emergency Stop: ${reason}`);
      this.releaseDesktop(`Emergency Stop: ${reason}`);
    });
  }

  isDesktopLockHeld(): boolean { return this.desktopLockHeld; }

  abortActive(reason = 'Barge-in cancelled active Live tool call.'): void {
    if (this.activeAbort && !this.activeAbort.signal.aborted) this.activeAbort.abort(new Error(reason));
    this.activeAbort = null;
  }

  cancelOrchestratorTasks(onAbortTts?: () => void): CancelOrchestratorTasksResult {
    this.abortActive('cancel_orchestrator_tasks');
    return cancelOrchestratorTasks({ sessionId: this.sessionId, onAbortTts });
  }

  releaseDesktop(reason = 'Live session released desktop lock.'): void {
    if (this.desktopLockHeld) {
      this.deps.resourceCoordinator.release(this.lockOwnerId);
      try { this.deps.controlArbiter.releaseTaskLease(this.lockOwnerId, reason); } catch { /* ignore */ }
      this.desktopLockHeld = false;
    }
    try { this.onClearAnnotations?.(); } catch { /* ignore */ }
  }

  dispose(): void {
    this.abortActive('Live tool bridge disposed.');
    this.releaseDesktop('Live tool bridge disposed.');
    this.unregisterKillHook?.();
    this.unregisterKillHook = null;
  }

  async execute(params: { toolName: string; args?: Record<string, unknown>; signal?: AbortSignal; userApproved?: boolean; releaseAfter?: boolean }): Promise<LiveToolResult> {
    const started = Date.now();
    const args = params.args ?? {};
    const mutating = isMutatingComputerTool(params.toolName);

    if (this.deps.killSwitch.isStopped()) {
      return this.fail(params.toolName, 'blocked', 'EMERGENCY_STOP_ACTIVE', this.deps.killSwitch.getState().reason ? `Zablokowano przez Emergency Stop (${this.deps.killSwitch.getState().reason}) — wyłącz go na górnym pasku, aby wznowić.` : 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', started);
    }
    if (params.signal?.aborted) {
      return this.fail(params.toolName, 'cancelled', 'ABORTED', 'Action cancelled before dispatch.', started);
    }
    if (mutating) {
      if (!this.hasConsent()) {
        return this.fail(params.toolName, 'blocked', 'CONSENT_REQUIRED', 'Session-scoped desktop consent is required before Live can execute GUI actions.', started);
      }
      if (!this.deps.resourceCoordinator.tryAcquire(this.lockOwnerId, ['desktop'])) {
        return this.fail(params.toolName, 'blocked', 'DESKTOP_BUSY_NORMAL_MODE', 'DESKTOP_BUSY_NORMAL_MODE: Desktop is currently locked by another task (e.g. Normal Computer Use).', started);
      }
      this.desktopLockHeld = true;
      const annotation = buildTargetAnnotation(params.toolName, args);
      if (annotation) { try { this.onAnnotate?.(annotation); } catch { /* ignore */ } }
    }

    const localAbort = new AbortController();
    this.activeAbort = localAbort;
    const signal = params.signal ? AbortSignal.any([params.signal, localAbort.signal]) : localAbort.signal;

    try {
      const isSensitive = classifyTool(params.toolName).sensitive;
      const userApproved = isSensitive ? params.userApproved === true : (params.userApproved ?? mutating);
      const raw = await this.deps.executeTool({ agent: this.agent, toolName: params.toolName, args, taskId: this.lockOwnerId, signal, userApproved });
      return {
        ok: raw.ok, status: raw.status, toolName: raw.toolName, text: raw.text, error: raw.error,
        errorCode: raw.ok ? undefined : raw.status === 'cancelled' ? 'ABORTED' : 'TOOL_ERROR',
        verified: raw.verified, durationMs: raw.durationMs, desktopLockHeld: this.desktopLockHeld, raw,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isEmergency = this.deps.killSwitch.isStopped() || /emergency stop/i.test(msg);
      const isAborted = signal.aborted || /abort|cancel/i.test(msg);
      return this.fail(params.toolName, isEmergency ? 'blocked' : isAborted ? 'cancelled' : 'error', isEmergency ? 'EMERGENCY_STOP_ACTIVE' : isAborted ? 'ABORTED' : 'TOOL_ERROR', msg, started);
    } finally {
      if (this.activeAbort === localAbort) this.activeAbort = null;
      if (mutating && (params.releaseAfter || this.releaseAfterEach)) this.releaseDesktop('Desktop lock released after tool execution.');
    }
  }

  private fail(toolName: string, status: ComputerToolResult['status'], errorCode: LiveToolErrorCode, error: string, started: number): LiveToolResult {
    return { ok: false, status, toolName, text: '', error, errorCode, verified: false, durationMs: Date.now() - started, desktopLockHeld: this.desktopLockHeld };
  }
}
