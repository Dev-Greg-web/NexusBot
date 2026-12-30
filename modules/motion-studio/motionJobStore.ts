import { randomUUID } from 'node:crypto';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import type { MotionGenerateResult, MotionJobProgressEvent, MotionJobStage } from './motionTypes.ts';

export interface MotionJobRecord {
  id: string;
  prompt: string;
  stage: MotionJobStage;
  detail: string;
  visionIteration: number;
  maxVisionIterations: number;
  compileAttempt: number;
  modelId: string;
  effort: ReasoningEffort;
  createdAt: string;
  updatedAt: string;
  result?: MotionGenerateResult;
  error?: string;
}

type JobSubscriber = (event: 'stage' | 'result', payload: MotionJobRecord) => void;

const MAX_STORED_JOBS = 30;
const jobs = new Map<string, MotionJobRecord>();
const controllers = new Map<string, AbortController>();
const subscribers = new Map<string, Set<JobSubscriber>>();

function pruneOldJobs(): void {
  if (jobs.size <= MAX_STORED_JOBS) return;
  const entries = Array.from(jobs.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  while (jobs.size > MAX_STORED_JOBS && entries.length > 0) {
    const oldest = entries.shift()!;
    if (oldest.stage === 'done' || oldest.stage === 'failed') {
      jobs.delete(oldest.id);
      controllers.delete(oldest.id);
      subscribers.delete(oldest.id);
    }
  }
}

function notify(jobId: string, event: 'stage' | 'result', record: MotionJobRecord): void {
  const subs = subscribers.get(jobId);
  if (!subs || subs.size === 0) return;
  const snapshot = { ...record };
  for (const fn of subs) {
    try {
      fn(event, snapshot);
    } catch {
      // Ignore closed subscriber errors
    }
  }
}

export function createMotionJob(input: {
  prompt: string;
  modelId: string;
  effort: ReasoningEffort;
  maxVisionIterations: number;
}): { record: MotionJobRecord; controller: AbortController } {
  const id = `ms_${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const record: MotionJobRecord = {
    id,
    prompt: input.prompt,
    stage: 'writing_scene',
    detail: `Przygotowuję zadanie (${input.modelId} · ${input.effort})…`,
    visionIteration: 0,
    maxVisionIterations: input.maxVisionIterations,
    compileAttempt: 0,
    modelId: input.modelId,
    effort: input.effort,
    createdAt: now,
    updatedAt: now,
  };
  const controller = new AbortController();
  jobs.set(id, record);
  controllers.set(id, controller);
  pruneOldJobs();
  return { record: { ...record }, controller };
}

export function updateMotionJobStage(jobId: string, ev: MotionJobProgressEvent): MotionJobRecord | null {
  const record = jobs.get(jobId);
  if (!record) return null;
  record.stage = ev.stage;
  record.detail = ev.detail;
  record.visionIteration = ev.visionIteration;
  record.maxVisionIterations = ev.maxVisionIterations;
  if (ev.compileAttempt !== undefined) record.compileAttempt = ev.compileAttempt;
  if (ev.modelId) record.modelId = ev.modelId;
  record.updatedAt = new Date().toISOString();
  notify(jobId, 'stage', record);
  return { ...record };
}

export function finishMotionJob(jobId: string, result: MotionGenerateResult): MotionJobRecord | null {
  const record = jobs.get(jobId);
  if (!record) return null;
  record.result = result;
  record.stage = result.ok ? 'done' : 'failed';
  record.detail = result.ok ? 'Gotowe w Media Vault' : result.error;
  if (result.ok) {
    record.modelId = result.modelId;
    record.visionIteration = result.visionIterations;
    record.compileAttempt = result.compileAttempts;
  } else {
    record.error = result.error;
  }
  record.updatedAt = new Date().toISOString();
  controllers.delete(jobId);
  notify(jobId, 'result', record);
  return { ...record };
}

export function getMotionJob(jobId: string): MotionJobRecord | null {
  const rec = jobs.get(jobId);
  return rec ? { ...rec } : null;
}

export function cancelMotionJob(jobId: string): boolean {
  const ctrl = controllers.get(jobId);
  if (!ctrl) return false;
  ctrl.abort();
  controllers.delete(jobId);
  return true;
}

export function subscribeMotionJob(jobId: string, listener: JobSubscriber): () => void {
  let set = subscribers.get(jobId);
  if (!set) {
    set = new Set();
    subscribers.set(jobId, set);
  }
  set.add(listener);
  return () => {
    const cur = subscribers.get(jobId);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) subscribers.delete(jobId);
  };
}
