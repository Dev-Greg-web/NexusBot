import { apiFetch } from './apiClient.ts';

export interface WorkflowStep {
  key: string;
  prompt: string;
  agentId?: string;
  dependsOnKeys?: string[];
  parallelSafe?: boolean;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  variables: string[];
  steps: WorkflowStep[];
  graph?: { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } | null;
  enabled: boolean;
  lastRunPlanId?: string;
  lastRunAt?: string;
}

export interface WorkflowNodeCatalogEntry {
  id: string;
  kind: string;
  category: 'core' | 'ai' | 'google_flow' | 'notebooklm_official' | 'notebooklm_cli' | 'connectors_other';
  subcategory?: string;
  label: string;
  description: string;
  connectorId?: string;
  toolName?: string;
  inputSchema: Record<string, unknown>;
  costBadge?: string;
  requiresApproval?: boolean;
  mutating?: boolean;
}

export interface WorkflowNodeCatalogResponse {
  categories: Record<WorkflowNodeCatalogEntry['category'], WorkflowNodeCatalogEntry[]>;
}

export interface StepPreviewPayload {
  id?: string;
  kind: string;
  label?: string;
  prompt?: string;
  systemPrompt?: string;
  agentId?: string;
  model?: string;
  provider?: string;
  effort?: string;
  memoryMode?: 'none' | 'shared_memory' | 'private_memory' | 'workflow_buffer';
  attachedTools?: Array<{ kind: 'connector' | 'builtin'; id: string; toolNames?: string[]; disabled?: boolean }>;
  connectorId?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  config?: Record<string, unknown>;
  upstreamOutputs?: Record<string, { output?: unknown; json?: unknown; label?: string }>;
  variables?: Record<string, unknown>;
  approved?: boolean;
  workflowId?: string;
}

export interface StepPreviewResponse {
  ok: boolean;
  output?: unknown;
  json?: unknown;
  status?: string;
  error?: string;
  durationMs?: number;
  costEstimate?: number;
}

export interface DagRunResponse {
  runId?: string;
  planId?: string;
  workflowId?: string;
  status?: 'completed' | 'failed' | 'waiting_approval';
  nodeStates?: Record<string, {
    status: string;
    durationMs?: number;
    output?: unknown;
    json?: unknown;
    costEstimate?: number;
    error?: string;
  }>;
}

export interface AiBuilderResponse {
  workflow: WorkflowTemplate;
  addedNodes: Array<Record<string, unknown>>;
  updatedNodes: Array<Record<string, unknown>>;
  removedNodeIds: string[];
  warnings: string[];
  rawResponse?: string;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((err as { error?: string }).error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const listWorkflows = () =>
  fetchJson<{ workflows: WorkflowTemplate[] }>('/api/workflows').then((d) => d.workflows);

export const createWorkflow = (payload: Partial<WorkflowTemplate>) =>
  fetchJson<{ workflow: WorkflowTemplate }>('/api/workflows', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then((d) => d.workflow);

export const updateWorkflow = (id: string, payload: Partial<WorkflowTemplate>) =>
  fetchJson<{ workflow: WorkflowTemplate }>(`/api/workflows/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then((d) => d.workflow);

export const previewWorkflowStep = (payload: StepPreviewPayload) =>
  fetchJson<StepPreviewResponse>('/api/workflows/step-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

export const fetchWorkflowNodeCatalog = () =>
  fetchJson<WorkflowNodeCatalogResponse>('/api/workflows/node-catalog');

export const runWorkflowAiBuilder = (workflowId: string, instruction: string) =>
  fetchJson<AiBuilderResponse>(`/api/workflows/${encodeURIComponent(workflowId)}/ai-builder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instruction }),
  });

export const deleteWorkflow = (id: string) =>
  fetchJson<{ ok: boolean }>(`/api/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const runWorkflow = async (id: string, variables: Record<string, string>, approved?: boolean): Promise<DagRunResponse> => {
  const res = await apiFetch(`/api/workflows/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ variables, approved }),
  });
  const data = (await res.json().catch(() => ({}))) as DagRunResponse & { error?: string };
  if (data.nodeStates) return data;
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};

export const resumeWorkflowRun = async (workflowId: string, runId: string, variables: Record<string, string> = {}): Promise<DagRunResponse> => {
  const res = await apiFetch(`/api/workflows/${encodeURIComponent(workflowId)}/runs/${encodeURIComponent(runId)}/resume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ variables }),
  });
  const data = (await res.json().catch(() => ({}))) as DagRunResponse & { error?: string };
  if (data.nodeStates) return data;
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};

export const listWorkflowRuns = () =>
  fetchJson<{ runs: Array<Record<string, unknown>> }>('/api/workflows/runs').then((d) => d.runs);

export const listSchedules = () =>
  fetchJson<{ schedules: Array<Record<string, unknown>> }>('/api/workflows/schedules').then((d) => d.schedules);

export const createSchedule = (payload: { name: string; cron: string; timezone?: string }) =>
  fetchJson('/api/workflows/schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

export interface WorkflowRevisionDiffSummary {
  added: number;
  updated: number;
  removed: number;
  edgesAdded: number;
  edgesRemoved: number;
}

export interface WorkflowRevisionItem {
  id: string;
  workflowId: string;
  version: number;
  revisionHash: string;
  summary: string;
  diffSummary: WorkflowRevisionDiffSummary;
  createdBy: string;
  createdAt: string;
}

export const listWorkflowRevisions = (workflowId: string) =>
  fetchJson<{ revisions: WorkflowRevisionItem[] }>(`/api/workflows/${encodeURIComponent(workflowId)}/revisions`).then((d) => d.revisions);

export const restoreWorkflowRevision = (workflowId: string, version: number) =>
  fetchJson<{ workflow: { id: string; name: string; version: number; revisionHash: string; nodes: unknown[]; connections: unknown[] } }>(
    `/api/workflows/${encodeURIComponent(workflowId)}/revisions/${version}/restore`,
    { method: 'POST' },
  );
