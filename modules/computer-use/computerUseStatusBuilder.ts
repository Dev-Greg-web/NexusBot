import type {
  ComputeriusSpecializationStatus,
  ComputerUseSettings,
  ComputerUseStatusSnapshot,
  DesktopControlRequestSnapshot,
  RecentComputerAction,
  ScreenshotMetadata,
  ScreenshotSnapshot,
} from '../../shared/contracts/computerUseTypes.ts';
import type { DesktopControlSnapshot } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { humanActivityDetector } from './humanActivityDetector.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export interface BuildComputerUseStatusParams {
  paused: boolean;
  controllingAgentId: string | null;
  controllingAgentName: string | null;
  currentTaskId: string | null;
  currentTaskSummary: string | null;
  currentOperation: string | null;
  activeWindow: string | null;
  screenResolution: string | null;
  recentActions: RecentComputerAction[];
  pendingApprovalsCount: number;
  latestScreenshot: ScreenshotSnapshot | null;
  specializations: ComputeriusSpecializationStatus[];
  settings: ComputerUseSettings;
  desktopControlRequest: DesktopControlRequestSnapshot | null;
  controlSnapshot: DesktopControlSnapshot;
  localNonShellToolCount: number;
  shellToolCount: number;
  includeScreenshot?: boolean;
}

export function buildScreenshotMetadata(snapshot: ScreenshotSnapshot | null): ScreenshotMetadata | null {
  if (!snapshot) return null;
  return {
    capturedAt: snapshot.capturedAt,
    width: snapshot.width,
    height: snapshot.height,
    activeWindow: snapshot.activeWindow,
    screenResolution: snapshot.screenResolution,
    mimeType: snapshot.mimeType,
  };
}

export function buildComputerUseStatus(params: BuildComputerUseStatusParams): ComputerUseStatusSnapshot {
  const deskTools = deskMcpManager.getDiscoveredTools();
  const ks = killSwitch.getState();
  const includeScreenshot = params.includeScreenshot !== false;
  const controlState = params.desktopControlRequest
    ? 'WAITING_FOR_PERMISSION'
    : params.controlSnapshot.owner === 'AI'
      ? 'AI_CONTROL'
      : params.controlSnapshot.owner === 'USER'
        ? 'USER_CONTROL'
        : params.controlSnapshot.owner === 'PAUSED'
          ? 'PAUSED'
          : params.controlSnapshot.owner === 'STOPPED'
            ? 'FAILED'
            : 'IDLE';

  return {
    installed: deskMcpManager.isInstalled(),
    running: deskMcpManager.isRunning(),
    connected: deskMcpManager.isConnected(),
    reconnecting: deskMcpManager.isReconnecting(),
    lifecycleState: deskMcpManager.getLifecycleState(),
    paused: params.paused,
    emergencyStopped: ks.stopped,
    emergencyReason: ks.reason,
    emergencyStoppedAt: ks.stoppedAt,
    queuedActionsCount: ks.queuedCount,
    desktopAvailable: deskMcpManager.isDesktopAvailable(),
    toolCount: deskTools.length + params.localNonShellToolCount + params.shellToolCount,
    deskMcpToolCount: deskTools.length,
    localFsToolCount: params.localNonShellToolCount,
    localShellToolCount: params.shellToolCount,
    lastConnectedAt: deskMcpManager.getLastConnectedAt(),
    lastError: deskMcpManager.getLastError(),
    controllingAgentId: params.controllingAgentId,
    controllingAgentName: params.controllingAgentName,
    currentTaskId: params.currentTaskId,
    currentTaskSummary: params.currentTaskSummary,
    currentOperation: params.currentOperation,
    activeWindow: params.activeWindow,
    screenResolution: params.screenResolution,
    recentActions: [...params.recentActions],
    pendingApprovalsCount: params.pendingApprovalsCount,
    latestScreenshot: includeScreenshot ? params.latestScreenshot : null,
    latestScreenshotMeta: buildScreenshotMetadata(params.latestScreenshot),
    specializations: params.specializations,
    settings: params.settings,
    desktopControlRequest: params.desktopControlRequest,
    desktopControl: {
      ...params.controlSnapshot,
      aiMouseActive: humanActivityDetector.isAiMouseActive(),
      state: controlState,
    },
  };
}
