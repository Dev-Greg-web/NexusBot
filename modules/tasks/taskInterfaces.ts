import type { ProviderId } from '../../shared/contracts/types.ts';

export type TaskStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'retry_wait'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskRunStatus = 'running' | 'completed' | 'failed' | 'cancelled';
export type TaskExecutionPhase =
  | 'QUEUED' | 'RUNNING' | 'WAITING_FOR_PROVIDER' | 'PROVIDER_TIMEOUT'
  | 'WAITING_FOR_TOOL' | 'FALLBACK_ACTIVE' | 'RECOVERING' | 'PAUSED'
  | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface TaskRecord {
  id: string;
  idempotencyKey?: string;
  agentId: string;
  parentTaskId?: string;
  planId?: string;
  dependsOn?: string[];
  selectionReason?: string;
  verified?: boolean;
  status: TaskStatus;
  phase?: TaskExecutionPhase;
  priority: number;
  prompt: string;
  payload: Record<string, unknown>;
  attempt: number;
  maxAttempts: number;
  availableAt: number;
  lockedBy?: string;
  lockedUntil?: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRunRecord {
  id: string;
  taskId: string;
  agentId: string;
  providerId?: ProviderId;
  modelId?: string;
  status: TaskRunStatus;
  outputText: string;
  errorMessage?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface EnqueueTaskInput {
  id?: string;
  idempotencyKey?: string;
  agentId: string;
  parentTaskId?: string;
  planId?: string;
  dependsOn?: string[];
  selectionReason?: string;
  priority?: number;
  prompt: string;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  availableAt?: number;
}

export interface TaskArtifactRecord {
  id: string;
  taskRunId: string;
  kind: string;
  name: string;
  content?: string;
  uri?: string;
  sizeBytes?: number;
  verificationStatus?: 'pending' | 'passed' | 'failed' | 'skipped';
  toolName?: string;
  createdAt: string;
}

export interface ITaskRepository {
  enqueue(input: EnqueueTaskInput): { task: TaskRecord; created: boolean };
  getById(id: string): TaskRecord | null;
  list(filter?: { agentId?: string; status?: TaskStatus; limit?: number }): TaskRecord[];
  listByPlan(planId: string): TaskRecord[];
  listByParent(parentTaskId: string): TaskRecord[];
  markVerified(taskId: string, verified: boolean): TaskRecord | null;
  setPhase(taskId: string, phase: TaskExecutionPhase): TaskRecord | null;
  markToolDispatchStarted(taskId: string): TaskRecord | null;
  cancel(id: string): TaskRecord | null;
  leaseNext(workerId: string, leaseMs: number, now?: number, excludeAgentIds?: string[]): { task: TaskRecord; run: TaskRunRecord } | null;
  renewLease(taskId: string, workerId: string, leaseMs: number, now?: number): boolean;
  updateRunOutput(runId: string, outputText: string): void;
  addArtifact(runId: string, kind: string, name: string, content: string, metadata?: Pick<TaskArtifactRecord, 'uri' | 'sizeBytes' | 'verificationStatus' | 'toolName'>): TaskArtifactRecord;
  updateArtifactVerification(taskId: string, uri: string, verificationStatus: 'pending' | 'passed' | 'failed' | 'skipped', toolName?: string): void;
  listArtifacts(taskId: string): TaskArtifactRecord[];
  recoverExpiredLeases(now?: number): number;
  completeRun(taskId: string, runId: string, outputText: string, providerId?: ProviderId, modelId?: string): TaskRecord | null;
  failRun(taskId: string, runId: string, errorMessage: string, retryable: boolean, backoffMs?: number, outputText?: string, providerId?: ProviderId, modelId?: string): TaskRecord | null;
  listRuns(taskId: string): TaskRunRecord[];
}


