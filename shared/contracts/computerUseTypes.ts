export type ComputerUseMode = 'observe_only' | 'ask_before_action' | 'full_autonomous';

export type AgentAuthScope = 'orchestrator_only' | 'selected' | 'all_agents';
export type DesktopControlMode = 'cooperative' | 'ai_control' | 'user_control';
export type DesktopControlOwner = 'IDLE' | 'AI' | 'USER' | 'PAUSED' | 'STOPPED';
export type DesktopActivitySource =
  | 'human_input'
  | 'nexus_automation'
  | 'external_process'
  | 'idle'
  | 'desk_mcp_disconnected';
export type DesktopActivityKind =
  | 'mouse_move'
  | 'mouse_click'
  | 'key_press'
  | 'text_input'
  | 'window_focus'
  | 'mode_change'
  | 'disconnect'
  | 'idle'
  | 'other';

export interface DesktopActivityEvent {
  source: DesktopActivitySource;
  kind?: DesktopActivityKind;
  detail?: string;
  at?: number;
  taskId?: string;
  injected?: boolean;
}

export type ComputerUsePermission =
  | 'computer.observe'
  | 'computer.mouse'
  | 'computer.keyboard'
  | 'computer.windows'
  | 'computer.files.read'
  | 'computer.files.write'
  | 'computer.files.delete'
  | 'computer.terminal';

export const ALL_COMPUTER_USE_PERMISSIONS: ComputerUsePermission[] = [
  'computer.observe',
  'computer.mouse',
  'computer.keyboard',
  'computer.windows',
  'computer.files.read',
  'computer.files.write',
  'computer.files.delete',
  'computer.terminal',
];

export type ComputerToolSource = 'desk_mcp' | 'local_fs' | 'local_shell';

export type ComputerActionStatus =
  | 'attempted'
  | 'executed'
  | 'verified'
  | 'blocked'
  | 'error'
  | 'cancelled';

export interface NormalizedComputerTool {
  name: string;
  source: ComputerToolSource;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiredPermission: ComputerUsePermission;
  mutating: boolean;
  sensitive: boolean;
}

export interface ComputerImagePayload {
  mimeType: string;
  data: string;
}

export interface ComputerToolResult {
  ok: boolean;
  status: ComputerActionStatus;
  toolName: string;
  source: ComputerToolSource;
  text: string;
  images?: ComputerImagePayload[];
  raw?: unknown;
  error?: string;
  verified: boolean;
  durationMs: number;
  operationId?: string;
  operationState?: 'CREATED' | 'VALIDATED' | 'DISPATCHED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'UNKNOWN';
}

export interface ComputerUseSettings {
  mode: ComputerUseMode;
  approvedDirs: string[];
  sensitiveApprovalRequired: boolean;
  emergencyHotkey: string;
  allowAllUserDirs: boolean;
  agentAuthScope: AgentAuthScope;
  terminalEnabled: boolean;
  desktopControlMode: DesktopControlMode;
  desktopIdleThresholdMs: number;
  updatedAt: string;
}

export interface ComputerUseLogEntry {
  id: string;
  agentId: string;
  agentName: string;
  taskId?: string;
  toolName: string;
  source: ComputerToolSource;
  actionSummary: string;
  argsJson: string;
  status: ComputerActionStatus;
  verified: boolean;
  resultSummary?: string;
  error?: string;
  createdAt: string;
}

export interface PendingApprovalRecord {
  id: string;
  agentId: string;
  agentName: string;
  toolName: string;
  source: ComputerToolSource;
  args: Record<string, unknown>;
  reason: string;
  sensitive: boolean;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
}

export interface ScreenshotSnapshot {
  dataUrl: string;
  mimeType: string;
  width?: number;
  height?: number;
  activeWindow?: string;
  screenResolution?: string;
  currentOperation?: string;
  capturedAt: string;
}

export interface ScreenshotMetadata {
  capturedAt: string;
  width?: number;
  height?: number;
  activeWindow?: string;
  screenResolution?: string;
  mimeType?: string;
}

export type DesktopControlRequestDecision = 'approve' | 'later' | 'deny';
export interface DesktopControlRequestSnapshot {
  id: string;
  taskId: string;
  executionId: string;
  agentId: string;
  agentName: string;
  toolName: string;
  operationSummary: string;
  windowName: string | null;
  scope?: 'single' | 'task';
  createdAt: string;
  expiresAt: string;
  status: 'pending';
  deferred?: boolean;
}

export interface RecentComputerAction {
  toolName: string;
  status: ComputerActionStatus;
  timestamp: string;
  agentName: string;
}

export type CapabilityState =
  | 'AVAILABLE'
  | 'CONFIGURED'
  | 'AUTHENTICATED'
  | 'CONNECTED'
  | 'TESTED'
  | 'READY'
  | 'UNAVAILABLE'
  | 'BLOCKED';

export type DeskMcpLifecycleState =
  | 'NOT_INSTALLED'
  | 'INSTALLED'
  | 'STOPPED'
  | 'STARTING'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTING'
  | 'DISCONNECTED'
  | 'FAILED';

export interface CapabilityStateFlags {
  available: boolean;
  configured: boolean;
  authenticated: boolean;
  connected: boolean;
  tested: boolean;
  ready: boolean;
  unavailable: boolean;
  blocked: boolean;
}

export interface ComputeriusSpecializationStatus {
  id: string;
  name: string;
  parentId?: string;
  available: boolean;
  status: 'ready' | 'unavailable' | 'blocked' | 'working';
  capabilityState?: CapabilityState;
  states?: CapabilityStateFlags;
  capabilities: string[];
  requiredPermissions: string[];
  currentOperation?: string | null;
  lastError?: string | null;
  detail?: string;
}

export interface ComputerUseStatusSnapshot {
  installed: boolean;
  running: boolean;
  connected: boolean;
  reconnecting: boolean;
  lifecycleState?: DeskMcpLifecycleState;
  paused: boolean;
  emergencyStopped: boolean;
  emergencyReason: string | null;
  emergencyStoppedAt: string | null;
  queuedActionsCount: number;
  desktopAvailable: boolean;
  toolCount: number;
  deskMcpToolCount: number;
  localFsToolCount: number;
  localShellToolCount: number;
  lastConnectedAt: string | null;
  lastError: string | null;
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
  latestScreenshotMeta?: ScreenshotMetadata | null;
  specializations?: ComputeriusSpecializationStatus[];
  settings: ComputerUseSettings;
  desktopControlRequest?: DesktopControlRequestSnapshot | null;
  desktopControl?: {
    state: 'WAITING_FOR_PERMISSION' | 'USER_CONTROL' | 'AI_CONTROL' | 'RELEASING' | 'PAUSED' | 'FAILED' | 'IDLE';
    owner: DesktopControlOwner;
    taskId: string | null;
    leaseId: string | null;
    scope?: 'single' | 'task';
    expiresAt: number | null;
    reason: string | null;
    activeSequenceId: string | null;
    yielded: boolean;
    expectedWindow?: string | null;
    inFlightMayContinue: boolean;
    aiMouseActive?: boolean;
  };
}
