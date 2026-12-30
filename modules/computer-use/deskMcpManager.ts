import type { DeskMcpLifecycleState, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import {
  DeskMcpClient,
  resolveDeskMcpServerPath,
  type DiscoveredMcpTool,
  type McpToolCallOutput,
} from './deskMcpClient.ts';
import {
  DeskMcpReconnectController,
  isDesktopUnavailableMessage,
  isUncertainTransportError,
  normalizeDiscoveredTools,
  REQUIRES_CONFIRM_FLAG,
} from './deskMcpLifecycle.ts';
import { EmergencyStopError, killSwitch } from '../../shared/security/killSwitch.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import type { DesktopControlAuthorization } from '../../shared/desktop-control/desktopControlArbiterTypes.ts';
import { invokeWithFocusGuard } from './desktopFocusGuard.ts';
import { operationLifecycle } from './operationLifecycle.ts';

const MAX_AUTO_RECONNECT_ATTEMPTS = 2;
const AUTO_RECONNECT_BASE_MS = 1000;

export interface DeskMcpClientLike {
  setOnClose(cb: () => void): void;
  isConnected(): boolean;
  connect(timeoutMs?: number): Promise<void>;
  disconnect(): Promise<void>;
  listTools(): Promise<DiscoveredMcpTool[]>;
  callTool(name: string, args: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal, onUnderlyingStarted?: () => void, onUnderlyingSettled?: () => void): Promise<McpToolCallOutput>;
}

export interface DeskMcpManagerOptions {
  client?: DeskMcpClientLike;
  isInstalledFn?: () => boolean;
  autoReconnect?: boolean;
  reconnectBaseMs?: number;
  maxAutoReconnectAttempts?: number;
}

export class DeskMcpManager {
  private readonly client: DeskMcpClientLike;
  private readonly isInstalledFn: () => boolean;
  private readonly autoReconnect: boolean;
  private readonly reconnectCtrl: DeskMcpReconnectController;
  private connectPromise: Promise<void> | null = null;
  private lifecycleState: DeskMcpLifecycleState;
  private running = false;
  private manualStop = false;
  private desktopAvailable = true;
  private lastConnectedAt: string | null = null;
  private lastError: string | null = null;
  private discoveredTools: NormalizedComputerTool[] = [];
  private activeAbortControllers = new Set<AbortController>();

  constructor(opts: DeskMcpManagerOptions = {}) {
    this.client = opts.client ?? new DeskMcpClient();
    this.isInstalledFn = opts.isInstalledFn ?? (() => resolveDeskMcpServerPath() !== null);
    this.autoReconnect = opts.autoReconnect ?? true;
    this.lifecycleState = this.isInstalledFn() ? 'STOPPED' : 'NOT_INSTALLED';
    this.reconnectCtrl = new DeskMcpReconnectController(
      opts.reconnectBaseMs ?? AUTO_RECONNECT_BASE_MS,
      opts.maxAutoReconnectAttempts ?? MAX_AUTO_RECONNECT_ATTEMPTS,
      this.isInstalledFn,
      () => this.isConnected(),
      () => this.manualStop,
      () => this.start(),
      (state, error) => {
        this.lifecycleState = state;
        this.lastError = error;
      },
      () => { void this.stop(); },
    );

    this.client.setOnClose(() => {
      this.cancelAllInFlight();
      this.running = false;
      this.discoveredTools = [];
      const wasManual = this.manualStop;
      this.lifecycleState = wasManual ? 'STOPPED' : 'DISCONNECTED';
      this.lastError = wasManual ? null : 'desk-mcp process disconnected unexpectedly.';
      desktopControlArbiter.handleDeskMcpDisconnect(
        wasManual ? 'desk-mcp stopped; desktop lease released.' : 'desk-mcp disconnected unexpectedly; desktop lease released.',
      );
      if (!wasManual && this.autoReconnect && !killSwitch.isStopped()) this.reconnectCtrl.schedule();
    });

    killSwitch.registerKillHook(() => {
      this.manualStop = true;
      this.reconnectCtrl.clearTimer();
      desktopControlArbiter.emergencyStop();
      this.forceKillProcess();
    });
  }

  isInstalled(): boolean { return this.isInstalledFn(); }
  isRunning(): boolean { return this.running; }
  isConnected(): boolean { return this.client.isConnected() && this.lifecycleState === 'CONNECTED'; }
  isReconnecting(): boolean { return this.reconnectCtrl.isReconnecting(); }
  isEmergencyStopped(): boolean { return killSwitch.isStopped(); }
  isDesktopAvailable(): boolean { return this.desktopAvailable; }
  getLastConnectedAt(): string | null { return this.lastConnectedAt; }
  getLastError(): string | null { return this.lastError; }
  getDiscoveredTools(): NormalizedComputerTool[] { return [...this.discoveredTools]; }
  getTool(name: string): NormalizedComputerTool | undefined { return this.discoveredTools.find((t) => t.name === name); }

  getLifecycleState(): DeskMcpLifecycleState {
    if (!this.isInstalledFn()) return 'NOT_INSTALLED';
    return this.client.isConnected() && this.running && this.lifecycleState === 'CONNECTED' ? 'CONNECTED' : this.lifecycleState;
  }

  setEmergencyStop(stopped: boolean, reason?: string): void { if (stopped) killSwitch.activate(reason); else killSwitch.release(); }
  cancelAllInFlight(): void {
    for (const ctrl of this.activeAbortControllers) { try { ctrl.abort(new EmergencyStopError('Operation cancelled.')); } catch { /* ignore */ } }
    this.activeAbortControllers.clear();
  }
  forceKillProcess(): void {
    this.reconnectCtrl.clearTimer(); this.reconnectCtrl.setReconnecting(false); this.cancelAllInFlight();
    this.running = false; this.discoveredTools = []; this.lifecycleState = this.isInstalledFn() ? 'STOPPED' : 'NOT_INSTALLED';
    void this.client.disconnect().catch(() => {});
  }

  async start(timeoutMs = 30_000): Promise<NormalizedComputerTool[]> {
    killSwitch.assertAuthorized();
    if (!this.isInstalledFn()) {
      this.lifecycleState = 'NOT_INSTALLED';
      this.lastError = 'desk-mcp is not installed.';
      throw new Error(this.lastError);
    }
    const startEpoch = killSwitch.getEpoch();
    this.manualStop = false;
    this.reconnectCtrl.clearTimer();

    if (this.client.isConnected() && this.running && this.lifecycleState === 'CONNECTED') {
      return this.getDiscoveredTools();
    }
    if (this.connectPromise) {
      await this.connectPromise;
      killSwitch.assertAuthorized(startEpoch);
      return this.getDiscoveredTools();
    }

    this.connectPromise = (async () => {
      try {
        this.lastError = null;
        this.lifecycleState = 'CONNECTING';
        await this.client.connect(timeoutMs);
        if (killSwitch.isStopped() || killSwitch.getEpoch() !== startEpoch) {
          this.running = false;
          this.lifecycleState = 'STOPPED';
          await this.client.disconnect();
          throw new EmergencyStopError('Emergency Stop activated during desk-mcp startup.');
        }
        const rawTools = await this.client.listTools();
        killSwitch.assertAuthorized(startEpoch);
        this.discoveredTools = normalizeDiscoveredTools(rawTools);
        this.running = true;
        this.reconnectCtrl.resetAttempts();
        this.lifecycleState = 'CONNECTED';
        this.lastConnectedAt = new Date().toISOString();
        this.desktopAvailable = true;
        this.reconnectCtrl.registerShutdownOnce();
        desktopControlArbiter.handleDeskMcpConnected();
      } catch (err) {
        this.running = false;
        this.discoveredTools = [];
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = msg;
        this.lifecycleState = 'FAILED';
        desktopControlArbiter.handleDeskMcpDisconnect(msg);
        if (isDesktopUnavailableMessage(msg)) this.desktopAvailable = false;
        throw err;
      } finally {
        this.connectPromise = null;
      }
    })();

    await this.connectPromise;
    return this.getDiscoveredTools();
  }

  async stop(): Promise<void> {
    this.manualStop = true; this.reconnectCtrl.clearTimer(); this.reconnectCtrl.setReconnecting(false);
    this.lifecycleState = 'DISCONNECTING'; this.cancelAllInFlight(); this.running = false; this.discoveredTools = [];
    desktopControlArbiter.handleDeskMcpDisconnect('desk-mcp stopped; desktop lease released.');
    await this.client.disconnect(); this.lifecycleState = this.isInstalledFn() ? 'STOPPED' : 'NOT_INSTALLED';
  }
  async reconnect(timeoutMs = 30_000): Promise<NormalizedComputerTool[]> {
    killSwitch.assertAuthorized();
    if (this.reconnectCtrl.isReconnecting() && this.connectPromise) { await this.connectPromise; return this.getDiscoveredTools(); }
    this.reconnectCtrl.setReconnecting(true);
    try { await this.stop(); killSwitch.assertAuthorized(); return await this.start(timeoutMs); }
    finally { this.reconnectCtrl.setReconnecting(false); }
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { diagnostic?: { taskId: string; toolCallId: string }; timeoutMs?: number; authorizedByNexus?: boolean; signal?: AbortSignal; expectedEpoch?: number; taskId?: string; executionId?: string; controlAuthorization?: DesktopControlAuthorization } = {},
  ): Promise<McpToolCallOutput> {
    killSwitch.assertAuthorized(options.expectedEpoch);
    const callEpoch = options.expectedEpoch ?? killSwitch.getEpoch();
    if (!this.isConnected()) {
      throw new Error('DESK_MCP_DISCONNECTED: desk-mcp is not connected. Call start() or reconnect() first.');
    }
    killSwitch.assertAuthorized(callEpoch);

    const forwardArgs = { ...args };
    if (REQUIRES_CONFIRM_FLAG.has(name) && options.authorizedByNexus) forwardArgs.confirm = true;
    const taskId = options.taskId ?? options.diagnostic?.taskId ?? 'computer-use-manual';
    const isMutating = Boolean(this.getTool(name)?.mutating);
    const op = operationLifecycle.create({ taskId, executionId: options.executionId, toolName: name, args: forwardArgs, mutating: isMutating });
    operationLifecycle.markValidated(op.operationId);

    const localCtrl = new AbortController();
    this.activeAbortControllers.add(localCtrl);
    const combinedSignal = killSwitch.combineSignal(options.signal);
    const onExternalAbort = () => localCtrl.abort(combinedSignal.reason ?? new EmergencyStopError());
    if (combinedSignal.aborted) {
      this.activeAbortControllers.delete(localCtrl);
      operationLifecycle.markCancelled(op.operationId, 'Operation cancelled before dispatch.');
      throw new EmergencyStopError('Operation cancelled before dispatch.');
    }
    combinedSignal.addEventListener('abort', onExternalAbort, { once: true });
    try {
      killSwitch.assertAuthorized(callEpoch);
      const invoke = async (actionSignal: AbortSignal) => {
        operationLifecycle.markDispatched(op.operationId);
        operationLifecycle.markRunning(op.operationId);
        return invokeWithFocusGuard({
          name, args: forwardArgs, timeoutMs: options.timeoutMs ?? 30_000, signal: actionSignal, taskId,
          mutating: isMutating, hasActiveWindowTool: Boolean(this.getTool('computer_active_window')),
          invoke: (toolName, toolArgs, timeout, signal) => this.client.callTool(toolName, toolArgs, timeout, signal,
            isMutating && toolName === name ? () => desktopControlArbiter.markAcceptedOperationStarted(op.operationId) : undefined,
            isMutating && toolName === name ? () => desktopControlArbiter.markAcceptedOperationSettled(op.operationId) : undefined),
        });
      };
      // Serialize ALL desk-mcp tools (mutating and non-mutating observe tools) through the arbiter.
      const output = isMutating
        ? await desktopControlArbiter.run(taskId, name, localCtrl.signal, invoke, options.controlAuthorization, options.executionId)
        : await desktopControlArbiter.run(taskId, name, localCtrl.signal, invoke);
      if (output.isError) {
        operationLifecycle.markFailed(op.operationId, output.text.slice(0, 240));
        if (isDesktopUnavailableMessage(output.text)) this.desktopAvailable = false;
        if (!desktopControlArbiter.hasActiveTaskControl(taskId)) {
          desktopControlArbiter.release(taskId, `desk-mcp failed: ${output.text.slice(0, 160)}`, true);
        }
      } else {
        const verified = !isMutating;
        operationLifecycle.markSucceeded(op.operationId, {
          verified,
          evidence: verified
            ? `desk-mcp observe/non-mutating result for ${name}`
            : `desk-mcp executed ${name}; awaiting post-action verification`,
        });
        if (name === 'computer_screenshot' || name === 'computer_screeninfo') this.desktopAvailable = true;
      }
      return {
        ...output,
        operationId: op.operationId,
        operationState: operationLifecycle.get(op.operationId)?.state,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cur = operationLifecycle.get(op.operationId);
      if (cur && (cur.state === 'DISPATCHED' || cur.state === 'RUNNING')) {
        if (isUncertainTransportError(msg)) operationLifecycle.markCancelled(op.operationId, msg, { uncertainSideEffect: true });
        else operationLifecycle.markFailed(op.operationId, msg);
      } else if (cur && (cur.state === 'CREATED' || cur.state === 'VALIDATED')) {
        operationLifecycle.markCancelled(op.operationId, msg);
      }
      throw err;
    } finally {
      combinedSignal.removeEventListener('abort', onExternalAbort);
      this.activeAbortControllers.delete(localCtrl);
    }
  }
}

export const deskMcpManager = new DeskMcpManager();
