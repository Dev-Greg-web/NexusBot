import type { DatabaseSync } from 'node:sqlite';

export type WorkflowStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'retryable';

export interface WorkflowStepCheckpoint {
  stepKey: string;
  status: WorkflowStepStatus;
  summary?: string;
  artifactUri?: string;
  updatedAt: string;
}

export interface TaskWorkflowCheckpointState {
  steps: Record<string, WorkflowStepCheckpoint>;
  completedToolKeys: string[];
  completedDelegationKeys?: string[];
  groundingContext?: string;
}

export function readTaskCheckpoints(db: DatabaseSync, taskId: string): TaskWorkflowCheckpointState {
  const row = db.prepare('SELECT payload_json FROM tasks WHERE id = ?').get(taskId) as { payload_json?: string } | undefined;
  if (!row?.payload_json) return { steps: {}, completedToolKeys: [], completedDelegationKeys: [] };
  try {
    const payload = JSON.parse(row.payload_json) as { workflowCheckpoints?: Partial<TaskWorkflowCheckpointState> };
    const cp = payload.workflowCheckpoints;
    if (!cp || typeof cp !== 'object') return { steps: {}, completedToolKeys: [], completedDelegationKeys: [] };
    return {
      steps: cp.steps && typeof cp.steps === 'object' ? cp.steps : {},
      completedToolKeys: Array.isArray(cp.completedToolKeys) ? cp.completedToolKeys.filter((k): k is string => typeof k === 'string') : [],
      completedDelegationKeys: Array.isArray(cp.completedDelegationKeys) ? cp.completedDelegationKeys.filter((k): k is string => typeof k === 'string') : [],
      groundingContext: typeof cp.groundingContext === 'string' ? cp.groundingContext : undefined,
    };
  } catch {
    return { steps: {}, completedToolKeys: [], completedDelegationKeys: [] };
  }
}

function writeTaskCheckpoints(db: DatabaseSync, taskId: string, state: TaskWorkflowCheckpointState): void {
  const row = db.prepare('SELECT payload_json FROM tasks WHERE id = ?').get(taskId) as { payload_json?: string } | undefined;
  let payload: Record<string, unknown> = {};
  if (row?.payload_json) {
    try { payload = JSON.parse(row.payload_json) as Record<string, unknown>; } catch { payload = {}; }
  }
  payload.workflowCheckpoints = state;
  db.prepare('UPDATE tasks SET payload_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(payload), new Date().toISOString(), taskId);
}

export function recordWorkflowStepCheckpoint(
  db: DatabaseSync,
  taskId: string,
  step: Omit<WorkflowStepCheckpoint, 'updatedAt'>,
): void {
  const state = readTaskCheckpoints(db, taskId);
  state.steps[step.stepKey] = { ...step, updatedAt: new Date().toISOString() };
  if (step.status === 'completed' && !state.completedToolKeys.includes(step.stepKey)) {
    state.completedToolKeys.push(step.stepKey);
  }
  writeTaskCheckpoints(db, taskId, state);
}

export function recordGroundingCheckpoint(db: DatabaseSync, taskId: string, groundingContext: string): void {
  const state = readTaskCheckpoints(db, taskId);
  state.groundingContext = groundingContext.slice(0, 12_000);
  state.steps.web_search = {
    stepKey: 'web_search',
    status: 'completed',
    summary: `Saved ${state.groundingContext.length} chars of web search grounding context.`,
    updatedAt: new Date().toISOString(),
  };
  if (!state.completedToolKeys.includes('web_search')) state.completedToolKeys.push('web_search');
  writeTaskCheckpoints(db, taskId, state);
}

export function isWorkflowStepCompleted(db: DatabaseSync, taskId: string, stepKey: string): boolean {
  const state = readTaskCheckpoints(db, taskId);
  return state.steps[stepKey]?.status === 'completed' || state.completedToolKeys.includes(stepKey);
}

export function getCompletedDelegationKeys(db: DatabaseSync, taskId: string): string[] {
  return readTaskCheckpoints(db, taskId).completedDelegationKeys ?? [];
}

export function recordDelegationCheckpoint(
  db: DatabaseSync,
  taskId: string,
  dedupeKey: string,
  summary: string,
): void {
  const row = db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId);
  if (!row) return;
  const state = readTaskCheckpoints(db, taskId);
  const keys = state.completedDelegationKeys ?? [];
  if (!keys.includes(dedupeKey)) keys.push(dedupeKey);
  state.completedDelegationKeys = keys;
  state.steps[`delegation:${dedupeKey.slice(0, 64)}`] = {
    stepKey: `delegation:${dedupeKey.slice(0, 64)}`,
    status: 'completed',
    summary: summary.slice(0, 200),
    updatedAt: new Date().toISOString(),
  };
  writeTaskCheckpoints(db, taskId, state);
}


