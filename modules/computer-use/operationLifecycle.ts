import { randomUUID } from 'node:crypto';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export type OperationState =
  | 'CREATED'
  | 'VALIDATED'
  | 'DISPATCHED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'UNKNOWN';

export interface OperationRecord {
  operationId: string;
  taskId: string;
  executionId?: string;
  toolName: string;
  fingerprint: string;
  mutating: boolean;
  state: OperationState;
  transitions: OperationState[];
  verified: boolean;
  partial: boolean;
  evidence?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  dispatchedAt?: string;
  finishedAt?: string;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function buildOperationFingerprint(toolName: string, args: Record<string, unknown>): string {
  return `${toolName}:${stableJson(args)}`;
}

const MAX_OPERATION_RECORDS = 500;
const TERMINAL_RETENTION_MS = 10 * 60_000;
const TERMINAL_STATES = new Set<OperationState>(['SUCCEEDED', 'FAILED', 'CANCELLED']);

export class OperationLifecycleTracker {
  private readonly records = new Map<string, OperationRecord>();
  private readonly byTaskAndFingerprint = new Map<string, string[]>();

  private removeRecord(record: OperationRecord): void {
    this.records.delete(record.operationId);
    const key = `${record.taskId}::${record.fingerprint}`;
    const list = this.byTaskAndFingerprint.get(key);
    if (!list) return;
    const filtered = list.filter((id) => id !== record.operationId);
    if (filtered.length > 0) this.byTaskAndFingerprint.set(key, filtered);
    else this.byTaskAndFingerprint.delete(key);
  }

  private pruneExpired(now = Date.now()): void {
    for (const record of [...this.records.values()]) {
      if (!TERMINAL_STATES.has(record.state) || !record.finishedAt) continue;
      if (now - Date.parse(record.finishedAt) > TERMINAL_RETENTION_MS) {
        this.removeRecord(record);
      }
    }
    if (this.records.size <= MAX_OPERATION_RECORDS) return;
    const removable = [...this.records.values()]
      .filter((r) => TERMINAL_STATES.has(r.state))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    for (const record of removable) {
      if (this.records.size <= MAX_OPERATION_RECORDS) break;
      this.removeRecord(record);
    }
  }

  private touch(record: OperationRecord, nextState: OperationState): void {
    record.state = nextState;
    record.transitions.push(nextState);
    record.updatedAt = new Date().toISOString();
    if (nextState === 'DISPATCHED' && !record.dispatchedAt) record.dispatchedAt = record.updatedAt;
    if (nextState === 'SUCCEEDED' || nextState === 'FAILED' || nextState === 'CANCELLED' || nextState === 'UNKNOWN') {
      record.finishedAt = record.updatedAt;
    }
  }

  private getRequired(operationId: string): OperationRecord {
    const record = this.records.get(operationId);
    if (!record) throw new Error(`Unknown operationId: ${operationId}`);
    return record;
  }

  create(opts: {
    operationId?: string;
    taskId: string;
    executionId?: string;
    toolName: string;
    args: Record<string, unknown>;
    mutating: boolean;
  }): OperationRecord {
    const now = new Date().toISOString();
    const operationId = opts.operationId?.trim() || `op-${randomUUID().slice(0, 10)}`;
    const fingerprint = buildOperationFingerprint(opts.toolName, opts.args);
    const record: OperationRecord = {
      operationId,
      taskId: opts.taskId,
      executionId: opts.executionId,
      toolName: opts.toolName,
      fingerprint,
      mutating: opts.mutating,
      state: 'CREATED',
      transitions: ['CREATED'],
      verified: false,
      partial: false,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(operationId, record);
    const key = `${opts.taskId}::${fingerprint}`;
    const list = this.byTaskAndFingerprint.get(key) ?? [];
    list.push(operationId);
    this.byTaskAndFingerprint.set(key, list);
    this.pruneExpired();
    return { ...record, transitions: [...record.transitions] };
  }

  markValidated(operationId: string): OperationRecord {
    const record = this.getRequired(operationId);
    if (killSwitch.isStopped()) {
      this.touch(record, 'CANCELLED');
      record.error = 'EMERGENCY_STOP_ACTIVE: operation blocked by Emergency Stop.';
      throw new Error(record.error);
    }
    if (record.mutating) {
      const key = `${record.taskId}::${record.fingerprint}`;
      const priorIds = (this.byTaskAndFingerprint.get(key) ?? []).filter((id) => id !== operationId);
      for (const priorId of priorIds) {
        const prior = this.records.get(priorId);
        if (!prior) continue;
        if (prior.state === 'DISPATCHED' || prior.state === 'RUNNING') {
          this.touch(record, 'CANCELLED');
          record.error = `DUPLICATE_DISPATCH: mutating operation "${record.toolName}" already exists in state ${prior.state} (${prior.operationId}).`;
          throw new Error(record.error);
        }
        if (prior.state === 'SUCCEEDED' && (!record.executionId || !prior.executionId || prior.executionId === record.executionId)) {
          this.touch(record, 'CANCELLED');
          record.error = `DUPLICATE_DISPATCH: mutating operation "${record.toolName}" already exists in state ${prior.state} (${prior.operationId}).`;
          throw new Error(record.error);
        }
        if (prior.state === 'UNKNOWN') {
          this.touch(record, 'CANCELLED');
          record.error = `UNKNOWN_OUTCOME_RETRY_BLOCKED: prior operation "${prior.operationId}" ended UNKNOWN. Verify real effects before retrying.`;
          throw new Error(record.error);
        }
      }
    }
    this.touch(record, 'VALIDATED');
    return { ...record, transitions: [...record.transitions] };
  }

  markDispatched(operationId: string): OperationRecord {
    const record = this.getRequired(operationId);
    if (record.state !== 'VALIDATED') {
      throw new Error(`Invalid transition ${record.state} -> DISPATCHED for ${operationId}.`);
    }
    record.verified = false;
    this.touch(record, 'DISPATCHED');
    return { ...record, transitions: [...record.transitions] };
  }

  markRunning(operationId: string): OperationRecord {
    const record = this.getRequired(operationId);
    if (record.state !== 'DISPATCHED') {
      throw new Error(`Invalid transition ${record.state} -> RUNNING for ${operationId}.`);
    }
    this.touch(record, 'RUNNING');
    return { ...record, transitions: [...record.transitions] };
  }

  markSucceeded(operationId: string, opts: { verified: boolean; evidence?: string }): OperationRecord {
    const record = this.getRequired(operationId);
    if (!opts.verified) {
      // DISPATCHED/RUNNING without confirmed result MUST NOT be marked SUCCEEDED
      record.verified = false;
      record.error = opts.evidence || 'Execution finished without verifiable outcome evidence.';
      this.touch(record, 'UNKNOWN');
      return { ...record, transitions: [...record.transitions] };
    }
    record.verified = true;
    record.evidence = opts.evidence;
    this.touch(record, 'SUCCEEDED');
    return { ...record, transitions: [...record.transitions] };
  }

  markFailed(operationId: string, error: string, opts?: { partial?: boolean }): OperationRecord {
    const record = this.getRequired(operationId);
    record.verified = false;
    record.partial = Boolean(opts?.partial);
    record.error = error;
    this.touch(record, 'FAILED');
    return { ...record, transitions: [...record.transitions] };
  }

  markCancelled(operationId: string, reason: string, opts?: { uncertainSideEffect?: boolean }): OperationRecord {
    const record = this.getRequired(operationId);
    record.verified = false;
    record.error = reason;
    const nextState: OperationState = opts?.uncertainSideEffect && record.mutating && (record.state === 'DISPATCHED' || record.state === 'RUNNING')
      ? 'UNKNOWN'
      : 'CANCELLED';
    this.touch(record, nextState);
    return { ...record, transitions: [...record.transitions] };
  }

  markUnknown(operationId: string, reason: string): OperationRecord {
    const record = this.getRequired(operationId);
    record.verified = false;
    record.error = reason;
    this.touch(record, 'UNKNOWN');
    return { ...record, transitions: [...record.transitions] };
  }

  confirmUnknownOutcome(operationId: string, resolved: 'SUCCEEDED' | 'FAILED', detail?: string): OperationRecord {
    const record = this.getRequired(operationId);
    if (record.state !== 'UNKNOWN') {
      throw new Error(`Operation ${operationId} is in state ${record.state}, not UNKNOWN.`);
    }
    record.verified = resolved === 'SUCCEEDED';
    if (resolved === 'SUCCEEDED') {
      record.evidence = detail ?? 'Outcome confirmed externally.';
      record.error = undefined;
    } else {
      record.error = detail ?? 'Confirmed failed externally; safe to retry.';
    }
    this.touch(record, resolved);
    return { ...record, transitions: [...record.transitions] };
  }

  cancelTaskPending(taskId: string, reason = 'Task cancelled.'): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.taskId === taskId && (record.state === 'CREATED' || record.state === 'VALIDATED')) {
        record.error = reason;
        this.touch(record, 'CANCELLED');
        count += 1;
      }
    }
    return count;
  }

  get(operationId: string): OperationRecord | null {
    const record = this.records.get(operationId);
    return record ? { ...record, transitions: [...record.transitions] } : null;
  }

  listTaskUnknownOperations(taskId: string): OperationRecord[] {
    return [...this.records.values()]
      .filter((record) => record.taskId === taskId && record.state === 'UNKNOWN')
      .map((record) => ({ ...record, transitions: [...record.transitions] }));
  }

  pruneTask(taskId: string): number {
    let removed = 0;
    for (const record of [...this.records.values()]) {
      if (record.taskId !== taskId) continue;
      if (!TERMINAL_STATES.has(record.state)) continue;
      this.removeRecord(record);
      removed += 1;
    }
    return removed;
  }

  size(): number {
    return this.records.size;
  }

  hasUncertainTaskOperation(taskId: string): boolean {
    return [...this.records.values()].some((record) => record.taskId === taskId && ['DISPATCHED', 'RUNNING', 'UNKNOWN'].includes(record.state));
  }

  resetForTesting(): void {
    this.records.clear();
    this.byTaskAndFingerprint.clear();
  }
}

export const operationLifecycle = new OperationLifecycleTracker();
