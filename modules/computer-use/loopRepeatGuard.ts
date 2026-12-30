const STATE_CHANGING_TOOLS = new Set([
  'fs_write_file',
  'fs_edit_file',
  'fs_mkdir',
  'fs_copy',
  'fs_move',
  'fs_delete',
  'doc_create',
  'doc_edit',
  'shell_exec',
  'code_run',
  'computer_launch',
  'computer_focus',
  'computer_click',
  'computer_double_click',
  'computer_right_click',
  'computer_key',
  'computer_drag',
  'computer_scroll',
  'computer_wait_window',
  'computer_desktop',
]);

const REEXECUTABLE_AFTER_CHANGE_TOOLS = new Set([
  'shell_exec',
  'code_run',
  'fs_read_file',
  'fs_list_dir',
  'fs_search',
  'git_status',
  'git_diff',
  'computer_screenshot',
  'computer_active_window',
  'computer_key',
  'computer_click',
  'computer_double_click',
  'computer_right_click',
  'computer_scroll',
  'computer_focus',
  'computer_wait',
  'computer_wait_window',
]);

export const MAX_IDENTICAL_CALL_REPEATS = 4;
export const MAX_READONLY_STAGNATION_STEPS = 4;
export const STAGNATION_WARNING_MESSAGE =
  'Brak modyfikacji w obszarze roboczym od 4 kroków. Jeśli ukończyłeś analizę, przejdź do edycji plików lub zakończ zadanie.';

export interface StagnationStatus {
  status: 'STAGNATION_DETECTED';
  message: string;
  readOnlyStreak: number;
}

export interface LoopRepeatGuard {
  beginBatch(): void;
  canExecute(toolName: string, callKey: string, presentationBlocked: boolean): boolean;
  recordAttempt(toolName: string, callKey: string): void;
  recordResult(
    toolName: string,
    callKey: string,
    ok: boolean,
    mutating: boolean,
    opts?: { preflightBlocked?: boolean },
  ): void;
  checkStagnation(): StagnationStatus | null;
  getReadOnlyStreak(): number;
  getCompletedOperationIds(): string[];
  getExecutionCount(callKey: string): number;
}

export function createLoopRepeatGuard(
  maxRepeats = MAX_IDENTICAL_CALL_REPEATS,
  maxReadOnlySteps = MAX_READONLY_STAGNATION_STEPS,
): LoopRepeatGuard {
  const failedToolKeys = new Set<string>();
  const preflightBlockedKeys = new Set<string>();
  const completedMutatingKeys = new Set<string>();
  const executionCounts = new Map<string, number>();
  const completedOperationIds: string[] = [];
  let seenBatchCalls = new Set<string>();
  let readOnlyStreak = 0;

  const invalidateAfterStateChange = (exceptCallKey: string): void => {
    // Preflight-blocked calls (e.g. FOCUS_CHANGED before dispatch) can safely
    // be retried once a state-changing action (e.g. computer_focus) succeeds.
    for (const key of [...preflightBlockedKeys]) {
      if (key !== exceptCallKey) preflightBlockedKeys.delete(key);
    }
    for (const key of [...failedToolKeys]) {
      if (key === exceptCallKey) continue;
      const toolPrefix = key.split(':', 1)[0];
      if (REEXECUTABLE_AFTER_CHANGE_TOOLS.has(toolPrefix)) {
        failedToolKeys.delete(key);
      }
    }
    for (const key of [...completedMutatingKeys]) {
      if (key === exceptCallKey) continue;
      const toolPrefix = key.split(':', 1)[0];
      if (REEXECUTABLE_AFTER_CHANGE_TOOLS.has(toolPrefix)) {
        completedMutatingKeys.delete(key);
      }
    }
  };

  return {
    beginBatch(): void {
      seenBatchCalls = new Set<string>();
    },
    canExecute(_toolName: string, callKey: string, presentationBlocked: boolean): boolean {
      if (presentationBlocked) return false;
      if (seenBatchCalls.has(callKey)) return false;
      if (failedToolKeys.has(callKey)) return false;
      if (preflightBlockedKeys.has(callKey)) return false;
      if (completedMutatingKeys.has(callKey)) return false;
      if ((executionCounts.get(callKey) ?? 0) >= maxRepeats) return false;
      return true;
    },
    recordAttempt(_toolName: string, callKey: string): void {
      seenBatchCalls.add(callKey);
      executionCounts.set(callKey, (executionCounts.get(callKey) ?? 0) + 1);
    },
    recordResult(toolName: string, callKey: string, ok: boolean, mutating: boolean, opts?: { preflightBlocked?: boolean }): void {
      if (!ok) {
        if (opts?.preflightBlocked) preflightBlockedKeys.add(callKey);
        else failedToolKeys.add(callKey);
        if (!mutating) readOnlyStreak += 1;
        return;
      }
      preflightBlockedKeys.delete(callKey);
      if (mutating) {
        completedMutatingKeys.add(callKey);
        completedOperationIds.push(`${toolName}:${callKey.slice(0, 48)}`);
        readOnlyStreak = 0;
      } else {
        readOnlyStreak += 1;
      }
      if (STATE_CHANGING_TOOLS.has(toolName)) {
        readOnlyStreak = 0;
        invalidateAfterStateChange(callKey);
      }
    },
    checkStagnation(): StagnationStatus | null {
      if (readOnlyStreak >= maxReadOnlySteps) {
        return {
          status: 'STAGNATION_DETECTED',
          message: STAGNATION_WARNING_MESSAGE,
          readOnlyStreak,
        };
      }
      return null;
    },
    getReadOnlyStreak(): number {
      return readOnlyStreak;
    },
    getCompletedOperationIds(): string[] {
      return completedOperationIds;
    },
    getExecutionCount(callKey: string): number {
      return executionCounts.get(callKey) ?? 0;
    },
  };
}
