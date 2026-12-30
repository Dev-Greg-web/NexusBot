import { createHash } from 'node:crypto';
import type { DesktopSnapshotSample } from './liveDesktopObserver.ts';
import { parseWindowInfo } from './desktopFocusGuard.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { operationLifecycle, type OperationState } from './operationLifecycle.ts';
import { VERIFIED_EFFECT_TOOLS, verifyPostActionEffect } from './postActionVerifier.ts';

const lastSnapshotByTask = new Map<string, DesktopSnapshotSample>();

export function computeScreenHash(base64Data: string): string {
  return createHash('sha256').update(base64Data).digest('hex').slice(0, 16);
}

export function getLastDesktopSnapshot(taskId: string): DesktopSnapshotSample | null {
  return lastSnapshotByTask.get(taskId) ?? null;
}

export function recordDesktopSnapshot(taskId: string, sample: DesktopSnapshotSample): void {
  if (lastSnapshotByTask.size > 200) {
    const oldest = lastSnapshotByTask.keys().next().value;
    if (oldest) lastSnapshotByTask.delete(oldest);
  }
  lastSnapshotByTask.set(taskId, sample);
}

export function clearDesktopSnapshot(taskId: string): void {
  lastSnapshotByTask.delete(taskId);
}

export async function sampleDesktopSnapshot(opts: {
  taskId: string;
  signal?: AbortSignal;
  expectedEpoch?: number;
  screenHash?: string | null;
}): Promise<DesktopSnapshotSample | null> {
  if (!deskMcpManager.isConnected() || !deskMcpManager.getTool('computer_active_window')) {
    return null;
  }
  try {
    const winRes = await deskMcpManager.callTool(
      'computer_active_window',
      {},
      { timeoutMs: 4_000, taskId: opts.taskId, signal: opts.signal, expectedEpoch: opts.expectedEpoch },
    );
    if (winRes.isError || !winRes.text) return null;
    const parsed = parseWindowInfo(winRes.text);
    const sample: DesktopSnapshotSample = {
      activeWindow: parsed?.title ?? null,
      windowId: parsed?.id ?? null,
      pid: parsed?.pid ?? null,
      screenHash: opts.screenHash ?? null,
      capturedAt: Date.now(),
    };
    recordDesktopSnapshot(opts.taskId, sample);
    return sample;
  } catch {
    return null;
  }
}

export interface PostActionConfirmResult {
  verified: boolean;
  warning?: string;
  operationState?: OperationState;
}

export function verifyAndConfirmOperation(opts: {
  toolName: string;
  taskId: string;
  operationId?: string;
  outputText: string;
  isError: boolean;
  before: DesktopSnapshotSample | null;
  after: DesktopSnapshotSample | null;
  args: Record<string, unknown>;
}): PostActionConfirmResult {
  if (opts.isError || !opts.operationId) {
    return {
      verified: false,
      operationState: opts.operationId ? operationLifecycle.get(opts.operationId)?.state : undefined,
    };
  }
  const current = operationLifecycle.get(opts.operationId);
  if (!current) return { verified: false };
  if (current.state !== 'UNKNOWN') {
    return { verified: current.verified, operationState: current.state };
  }

  // Structured confirmation for window/process mutating tools
  if (opts.toolName === 'computer_launch') {
    const hasPid = /"pid"\s*:\s*\d+/i.test(opts.outputText) || /"ok"\s*:\s*true/i.test(opts.outputText);
    if (hasPid) {
      operationLifecycle.confirmUnknownOutcome(opts.operationId, 'SUCCEEDED', 'computer_launch returned process confirmation.');
      return { verified: true, operationState: 'SUCCEEDED' };
    }
  }
  if (opts.toolName === 'computer_focus' && opts.before && opts.after) {
    const changed = opts.before.activeWindow !== opts.after.activeWindow || opts.before.windowId !== opts.after.windowId;
    if (changed) {
      operationLifecycle.confirmUnknownOutcome(opts.operationId, 'SUCCEEDED', `Active window focused to "${opts.after.activeWindow ?? 'unknown'}".`);
      return { verified: true, operationState: 'SUCCEEDED' };
    }
  }
  if (opts.toolName === 'computer_close_window' && opts.before && opts.after) {
    const changed = opts.before.windowId !== opts.after.windowId || opts.before.activeWindow !== opts.after.activeWindow;
    if (changed) {
      operationLifecycle.confirmUnknownOutcome(opts.operationId, 'SUCCEEDED', 'Target window closed (active window changed).');
      return { verified: true, operationState: 'SUCCEEDED' };
    }
  }

  if (!VERIFIED_EFFECT_TOOLS.has(opts.toolName)) {
    return { verified: false, operationState: current.state };
  }

  const verification = verifyPostActionEffect({
    toolName: opts.toolName,
    before: opts.before,
    after: opts.after,
  });
  if (verification.effectDetected) {
    operationLifecycle.confirmUnknownOutcome(opts.operationId, 'SUCCEEDED', verification.summary);
    return { verified: true, operationState: 'SUCCEEDED' };
  }
  return { verified: false, warning: verification.summary, operationState: 'UNKNOWN' };
}

export function reconcileUnknownOnObservation(
  taskId: string,
  newSnapshot: DesktopSnapshotSample | null,
  priorSnapshot: DesktopSnapshotSample | null,
): number {
  if (!newSnapshot || !priorSnapshot) return 0;
  const unknowns = operationLifecycle.listTaskUnknownOperations(taskId);
  if (unknowns.length === 0) return 0;

  const verification = verifyPostActionEffect({
    toolName: unknowns[unknowns.length - 1].toolName,
    before: priorSnapshot,
    after: newSnapshot,
  });
  if (!verification.effectDetected) return 0;

  let resolved = 0;
  for (const op of unknowns) {
    try {
      operationLifecycle.confirmUnknownOutcome(op.operationId, 'SUCCEEDED', `Confirmed by subsequent observation: ${verification.summary}`);
      resolved += 1;
    } catch {
      // Ignore already-resolved entries
    }
  }
  return resolved;
}
