import { classifyTool } from './computerUsePermissions.ts';
import type { DeskMcpLifecycleState, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import type { DiscoveredMcpTool } from './deskMcpClient.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export const REQUIRES_CONFIRM_FLAG = new Set(['computer_launch', 'computer_close_window']);

export function normalizeDiscoveredTools(rawTools: DiscoveredMcpTool[]): NormalizedComputerTool[] {
  return rawTools.map((tool) => {
    const cls = classifyTool(tool.name);
    return {
      name: tool.name,
      source: 'desk_mcp',
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      requiredPermission: cls.requiredPermission,
      mutating: cls.mutating,
      sensitive: cls.sensitive,
    };
  });
}

export class DeskMcpReconnectController {
  private attempts = 0;
  private reconnecting = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private shutdownRegistered = false;

  constructor(
    private readonly baseMs: number,
    private readonly maxAttempts: number,
    private readonly isInstalledFn: () => boolean,
    private readonly isConnectedFn: () => boolean,
    private readonly isManualStopFn: () => boolean,
    private readonly onAttempt: () => Promise<unknown>,
    private readonly onStateChange: (state: DeskMcpLifecycleState, error: string | null) => void,
    private readonly onExit: () => void,
  ) {}

  isReconnecting(): boolean {
    return this.reconnecting;
  }

  setReconnecting(value: boolean): void {
    this.reconnecting = value;
  }

  resetAttempts(): void {
    this.attempts = 0;
    this.reconnecting = false;
  }

  clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule(): void {
    if (this.timer || this.isManualStopFn() || killSwitch.isStopped() || !this.isInstalledFn()) return;
    if (this.attempts >= this.maxAttempts) {
      this.onStateChange('FAILED', `desk-mcp auto-reconnect exhausted after ${this.maxAttempts} attempts.`);
      return;
    }
    this.attempts += 1;
    this.reconnecting = true;
    const delay = this.baseMs * Math.pow(2, this.attempts - 1);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.isManualStopFn() || killSwitch.isStopped() || this.isConnectedFn()) {
        this.reconnecting = false;
        return;
      }
      void this.onAttempt()
        .catch(() => {
          if (!this.isManualStopFn() && !killSwitch.isStopped()) this.schedule();
        })
        .finally(() => {
          if (!this.timer) this.reconnecting = false;
        });
    }, delay);
    this.timer.unref?.();
  }

  registerShutdownOnce(): void {
    if (this.shutdownRegistered) return;
    this.shutdownRegistered = true;
    process.once('exit', () => {
      this.onExit();
    });
  }
}

export function isDesktopUnavailableMessage(text: string): boolean {
  return /locked|secure desktop|session|access is denied|window station|bitblt failed|desktop unavailable/i.test(text);
}

export function isUncertainTransportError(text: string): boolean {
  return /timed out|disconnected|pipe closed|closed|aborted|cancelled|emergency stop/i.test(text);
}
