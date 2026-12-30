export interface WorkflowStepInput {
  key: string;
  prompt: string;
  agentId?: string;
  dependsOnKeys?: string[];
  requiredCapabilities?: string[];
  parallelSafe?: boolean;
}

export interface WorkflowTemplateRecord {
  id: string;
  name: string;
  description: string;
  variables: string[];
  steps: WorkflowStepInput[];
  graph?: { nodes: unknown[]; edges: unknown[] } | null;
  enabled: boolean;
  lastRunPlanId?: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowRunResult {
  planId: string;
  rootTaskId: string;
  childTaskIds: string[];
}
