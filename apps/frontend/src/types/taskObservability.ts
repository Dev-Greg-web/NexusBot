export type TaskFilter = 'all' | 'active' | 'queued' | 'completed' | 'failed' | 'cancelled';
export type TaskStatusValue = 'pending' | 'queued' | 'running' | 'retry_wait' | 'completed' | 'failed' | 'cancelled';

export interface TaskSummary {
  id: string;
  agentId: string;
  agentName?: string;
  prompt: string;
  status: TaskStatusValue;
  phase?: string;
  attempt: number;
  maxAttempts: number;
  parentTaskId?: string;
  planId?: string;
  createdAt: string;
  updatedAt: string;
  lastActivityAt?: string;
  lastError?: string;
  safeLastError?: string;
  activeAgentCount?: number;
  sideEffectState?: 'none' | 'possible';
  safeToResume?: boolean;
}

export interface TaskObsEvent {
  seq: number;
  id: string;
  type: string;
  agentId?: string;
  taskId?: string;
  runId?: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface TaskRun {
  id: string;
  taskId: string;
  agentId: string;
  status: string;
  outputText: string;
  errorMessage?: string;
  providerId?: string;
  modelId?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface TaskParticipant {
  taskId: string;
  agentId: string;
  name: string;
  role: string;
  parentTaskId?: string;
  parentAgentId?: string;
  assignedTask: string;
  status: string;
  startedAt?: string;
  finishedAt?: string;
  lastActivityAt: string;
  result?: string;
  error?: string;
  active: boolean;
}

export interface TaskToolRecord {
  id: string;
  agentId: string;
  agentName: string;
  toolName: string;
  source: string;
  status: string;
  verified: boolean;
  summary: string;
  resultSummary?: string;
  error?: string;
  createdAt: string;
}

export interface TaskArtifact {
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

export interface TaskObservabilityDetail {
  task: TaskSummary;
  runs: TaskRun[];
  events: TaskObsEvent[];
  participants: TaskParticipant[];
  tools: TaskToolRecord[];
  artifacts: TaskArtifact[];
  lastSeq: number;
}

export type TaskDetailTab = 'timeline' | 'agents' | 'providers' | 'tools' | 'results' | 'errors' | 'attempts';
