import { apiFetch } from './apiClient.ts';

export type PersistentExecutionMode = 'autonomous' | 'monitor' | 'supervised';

export type PersistentMissionStatus =
  | 'running'
  | 'paused'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type MissionStepStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'blocked'
  | 'awaiting_approval';

export interface MissionPlanStep {
  id: string;
  title: string;
  verificationType: string;
  status: MissionStepStatus;
  attempts: number;
  maxAttempts: number;
  selfCorrected?: boolean;
  requiresApproval?: boolean;
  lastError?: string;
  evidence?: string;
  completedAt?: string;
}

export interface MissionErrorEntry {
  stepId: string;
  stepTitle: string;
  attempt: number;
  at: string;
  error: string;
}

export interface MissionHistoryEntry {
  iteration: number;
  at: string;
  summary: string;
  value?: string;
  stepId?: string;
}

export interface PersistentMission {
  id: string;
  title: string;
  goalPrompt: string;
  targetUrl: string | null;
  agentId: string;
  executionMode: PersistentExecutionMode;
  workspaceBranch: string | null;
  reportAssetId: string | null;
  status: PersistentMissionStatus;
  intervalMinutes: number;
  endsAt: string;
  maxIterations: number;
  tokenBudget: number;
  iterationCount: number;
  tokensUsed: number;
  safeMode: boolean;
  checkpoint: {
    history?: MissionHistoryEntry[];
    plan?: MissionPlanStep[];
    lastProvider?: string;
    lastModelId?: string;
    currentStepId?: string;
    errorHistory?: MissionErrorEntry[];
    lessonsLearned?: string[];
    lastValue?: string;
    bestFinding?: string;
    pendingReason?: string;
    pendingStepId?: string;
    noChangeStreak?: number;
  };
  lastRunAt: string | null;
  nextRunAt: string;
  finalReport: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMissionPayload {
  title?: string;
  goalPrompt: string;
  targetUrl?: string;
  agentId?: string;
  executionMode: PersistentExecutionMode;
  intervalMinutes: number;
  durationHours?: number;
  durationMinutes?: number;
  endsAt?: string;
  maxIterations?: number;
  tokenBudget?: number;
  workspaceBranch?: string;
  safeMode: boolean;
  checkScript?: {
    mode: 'disabled' | 'http_json' | 'local_command';
    url?: string;
    jsonPath?: string;
    command?: string;
  };
}

export async function listMissionsApi(): Promise<PersistentMission[]> {
  const res = await apiFetch('/api/missions', { method: 'GET' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { missions?: PersistentMission[] };
  return data.missions ?? [];
}

export async function createMissionApi(payload: CreateMissionPayload): Promise<PersistentMission> {
  const res = await apiFetch('/api/missions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { mission?: PersistentMission; error?: string };
  if (!res.ok || !data.mission) throw new Error(data.error || `HTTP ${res.status}`);
  return data.mission;
}

export async function missionActionApi(
  id: string,
  action: 'pause' | 'resume' | 'approve' | 'run-now' | 'complete' | 'cancel',
): Promise<PersistentMission> {
  const res = await apiFetch(`/api/missions/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
  const data = (await res.json()) as { mission?: PersistentMission; error?: string };
  if (!res.ok || !data.mission) throw new Error(data.error || `HTTP ${res.status}`);
  return data.mission;
}

export async function deleteMissionApi(id: string): Promise<void> {
  const res = await apiFetch(`/api/missions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
