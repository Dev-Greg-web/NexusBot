import { FOCUS_CHANGING_TOOLS } from './desktopControlArbiterTypes.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { parseWindowInfo } from '../../modules/computer-use/desktopFocusGuard.ts';
import { killSwitch } from '../security/killSwitch.ts';

export type PreflightResult =
  | { ok: true; activeWindow: string | null }
  | { ok: false; error: string };

/**
 * Observes the current foreground window before asking the user for permission
 * on a mutating desk-mcp GUI tool.
 *
 * For focus-changing tools (`computer_focus`, `computer_launch`), a
 * `FOCUS_CHANGED` error during this preflight must NOT deadlock recovery: the
 * whole purpose of approving `computer_focus` / `computer_launch` is to restore
 * or change the target window.
 */
export async function runDesktopControlPreflight(params: {
  toolName: string;
  desktopTaskId: string;
  executionId?: string;
  expectedEpoch: number;
  signal: AbortSignal;
  fallbackActiveWindow: string | null;
}): Promise<PreflightResult> {
  const { toolName, desktopTaskId, executionId, expectedEpoch, signal, fallbackActiveWindow } = params;
  const isFocusChanging = FOCUS_CHANGING_TOOLS.has(toolName);
  try {
    killSwitch.assertAuthorized(expectedEpoch);
    const activeWindowTool = deskMcpManager.getTool('computer_active_window');
    if (!activeWindowTool) throw new Error('computer_active_window is unavailable.');
    const windowResult = await deskMcpManager.callTool('computer_active_window', {}, {
      timeoutMs: 8000, signal, expectedEpoch, taskId: desktopTaskId, executionId,
    });
    if (windowResult.isError) throw new Error(windowResult.text || 'Active window observation failed.');
    const parsed = parseWindowInfo(windowResult.text);
    if (!parsed) {
      throw new Error('Active window observation did not include a usable window title.');
    }
    return { ok: true, activeWindow: parsed.title };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Active window observation failed.';
    if (isFocusChanging && !killSwitch.isStopped() && !signal.aborted && /FOCUS_CHANGED/i.test(detail)) {
      return { ok: true, activeWindow: fallbackActiveWindow };
    }
    return { ok: false, error: `FOCUS_PREFLIGHT_FAILED: ${detail} No GUI action was dispatched.` };
  }
}
