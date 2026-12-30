export type ComputerUseMode = 'observe_only' | 'ask_before_action' | 'full_autonomous';

export type AgentAuthScope = 'orchestrator_only' | 'selected' | 'all_agents';
export type DesktopControlMode = 'cooperative' | 'ai_control' | 'user_control';

export type ComputerUsePermission =
  | 'computer.observe'
  | 'computer.mouse'
  | 'computer.keyboard'
  | 'computer.windows'
  | 'computer.files.read'
  | 'computer.files.write'
  | 'computer.files.delete'
  | 'computer.terminal';

export const COMPUTER_USE_PERMISSIONS: Array<{ key: ComputerUsePermission; label: string }> = [
  { key: 'computer.observe', label: 'Observe' },
  { key: 'computer.mouse', label: 'Mouse' },
  { key: 'computer.keyboard', label: 'Keyboard' },
  { key: 'computer.windows', label: 'Windows' },
  { key: 'computer.files.read', label: 'Files Read' },
  { key: 'computer.files.write', label: 'Files Write' },
  { key: 'computer.files.delete', label: 'Files Delete' },
  { key: 'computer.terminal', label: 'Terminal' },
];

import { apiFetch } from './apiClient';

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

export interface RecentComputerAction {
  toolName: string;
  status: string;
  timestamp: string;
  agentName: string;
}

export type DesktopControlRequestDecision = 'approve' | 'later' | 'deny';
export interface DesktopControlRequest {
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

export type CapabilityState =
  | 'AVAILABLE'
  | 'CONFIGURED'
  | 'AUTHENTICATED'
  | 'CONNECTED'
  | 'TESTED'
  | 'READY'
  | 'UNAVAILABLE'
  | 'BLOCKED';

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

export interface ComputerUseStatus {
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
  desktopControlRequest?: DesktopControlRequest | null;
  specializations?: ComputeriusSpecializationStatus[];
  settings: ComputerUseSettings;
  desktopControl?: { state: 'WAITING_FOR_PERMISSION' | 'USER_CONTROL' | 'AI_CONTROL' | 'RELEASING' | 'PAUSED' | 'FAILED' | 'IDLE'; owner: 'IDLE' | 'AI' | 'USER' | 'PAUSED' | 'STOPPED'; taskId: string | null; leaseId: string | null; scope?: 'single' | 'task'; grantedAt: number | null; expiresAt: number | null; reason: string | null; activeSequenceId: string | null; yielded: boolean; expectedWindow: string | null; inFlightMayContinue: boolean; aiMouseActive?: boolean };
}

export interface PendingApproval {
  id: string;
  agentId: string;
  agentName: string;
  toolName: string;
  source: 'desk_mcp' | 'local_fs' | 'local_shell';
  args: Record<string, unknown>;
  reason: string;
  sensitive: boolean;
  createdAt: string;
  status: string;
}

export interface ComputerUseLog {
  id: string;
  agentId: string;
  agentName: string;
  taskId?: string;
  toolName: string;
  source: 'desk_mcp' | 'local_fs' | 'local_shell';
  actionSummary: string;
  argsJson: string;
  status: 'attempted' | 'executed' | 'verified' | 'blocked' | 'error' | 'cancelled';
  verified: boolean;
  resultSummary?: string;
  error?: string;
  createdAt: string;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function fetchComputerUseStatus(opts?: { includeScreenshot?: boolean }): Promise<{ status: ComputerUseStatus; approvals: PendingApproval[] }> {
  const query = opts?.includeScreenshot === false ? '?includeScreenshot=0' : '';
  return reqJson(`/api/computer-use/status${query}`);
}

export async function fetchComputerUseLogs(limit = 100): Promise<ComputerUseLog[]> {
  const res = await reqJson<{ logs: ComputerUseLog[] }>(`/api/computer-use/logs?limit=${limit}`);
  return res.logs;
}

export async function clearComputerUseLogs(): Promise<void> {
  await reqJson('/api/computer-use/logs', { method: 'DELETE' });
}

export async function startDeskMcp(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/start', { method: 'POST' })).status;
}

export async function stopDeskMcp(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/stop', { method: 'POST' })).status;
}

export async function reconnectDeskMcp(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/reconnect', { method: 'POST' })).status;
}

export async function pauseComputerUse(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/pause', { method: 'POST' })).status;
}

export async function resumeComputerUse(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/resume', { method: 'POST' })).status;
}

export async function cancelComputerUse(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/cancel', { method: 'POST' })).status;
}

export async function triggerEmergencyStop(reason?: string): Promise<ComputerUseStatus> {
  return (
    await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/emergency-stop', {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  ).status;
}

export async function resetEmergencyStop(): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/emergency-reset', { method: 'POST' })).status;
}

export async function resolveDesktopControlRequest(id: string, decision: DesktopControlRequestDecision): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>(`/api/computer-use/desktop-control/requests/${encodeURIComponent(id)}/decision`, {
    method: 'POST', body: JSON.stringify({ decision }),
  })).status;
}

export async function reclaimDesktopControl(reason = 'User reclaimed desktop control.'): Promise<ComputerUseStatus> {
  return (await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/desktop-control/reclaim', {
    method: 'POST', body: JSON.stringify({ reason }),
  })).status;
}

export async function captureDesktopScreenshot(scale = 0.75): Promise<ComputerUseStatus> {
  return (
    await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/screenshot', {
      method: 'POST',
      body: JSON.stringify({ scale, format: 'jpeg' }),
    })
  ).status;
}

export async function updateComputerUseSettings(patch: Partial<ComputerUseSettings>): Promise<ComputerUseStatus> {
  return (
    await reqJson<{ status: ComputerUseStatus }>('/api/computer-use/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
  ).status;
}

export async function resolveComputerUseApproval(id: string, approved: boolean): Promise<void> {
  await reqJson(`/api/computer-use/approvals/${encodeURIComponent(id)}`, {
    method: 'POST',
    body: JSON.stringify({ approved }),
  });
}

export async function updateAgentComputerPermissions(
  agentId: string,
  permissions: Partial<Record<ComputerUsePermission, boolean>>,
): Promise<void> {
  await reqJson('/api/computer-use/agents/permissions', {
    method: 'PUT',
    body: JSON.stringify({ agentId, permissions }),
  });
}
