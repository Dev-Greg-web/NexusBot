import type { DesktopActivitySource, DesktopControlOwner } from '../contracts/computerUseTypes.ts';

export const DEFAULT_LEASE_MS = 15_000;
export const DEFAULT_HEARTBEAT_MS = 5_000;
export const DEFAULT_TASK_CONTROL_MAX_MS = 15 * 60_000;
export const OBSERVE_TOOLS = new Set([
  'computer_screenshot',
  'computer_ocr',
  'computer_screeninfo',
  'computer_read_screen',
  'computer_find',
  'computer_element_at',
  'computer_read_table',
  'computer_verify_state',
  'computer_wait_element',
  'computer_wait_window',
  'computer_windows',
  'computer_active_window',
  'computer_cursor',
  'computer_clipboard_get',
  'computer_permissions',
  'computer_wait',
  'computer_browser_list',
  'computer_browser_tree',
  'computer_browser_descendants',
]);
export const FOCUS_CHANGING_TOOLS = new Set(['computer_focus', 'computer_launch']);

export interface DesktopControlSnapshot {
  owner: DesktopControlOwner;
  taskId: string | null;
  leaseId: string | null;
  scope?: 'single' | 'task';
  grantedAt: number | null;
  expiresAt: number | null;
  reason: string | null;
  activeSequenceId: string | null;
  yielded: boolean;
  expectedWindow: string | null;
  lastActivitySource: DesktopActivitySource;
  lastActivityAt: number | null;
  lastHeartbeatAt: number | null;
  deskMcpConnected: boolean;
  inFlightMayContinue: boolean;
}

export interface DesktopControlAuthorization {
  consentId: string;
  executionId: string;
  operationScope: string;
  scope?: 'single' | 'task';
}

export interface DesktopControlTiming {
  leaseMs?: number;
  heartbeatMs?: number;
  taskMaxDurationMs?: number;
}
