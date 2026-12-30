import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import {
  cancelPlan,
  createOrchestrationPlan,
  evaluatePlanStatus,
  getPlanWithTasks,
  type PlanStepInput,
} from '../orchestrator/orchestrationEngine.ts';
import { ORCHESTRATOR_ID } from './systemOrchestrator.ts';

export type WorkflowState =
  | 'PLANNING'
  | 'READY'
  | 'RUNNING'
  | 'WAITING'
  | 'RECOVERING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type WorkflowModuleId =
  | 'research'
  | 'presentation'
  | 'document'
  | 'video_editing'
  | 'davinci_resolve'
  | 'filesystem'
  | 'computer_use'
  | 'agent';

const DESKTOP_EXCLUSIVE_MODULES = new Set<WorkflowModuleId>(['computer_use', 'davinci_resolve']);
const MAX_STEP_RETRIES = 2;

export interface WorkflowStepContract extends PlanStepInput {
  key: string;
  module: WorkflowModuleId;
  inputs?: Record<string, unknown>;
  expectedOutputs?: string[];
  parallelSafe?: boolean;
  maxRetries?: number;
}

export interface WorkflowPlanContract {
  goal: string;
  userPrompt: string;
  steps: WorkflowStepContract[];
  successCriteria: string[];
  deadlineMs?: number;
}

export interface ModuleExecutionResult {
  ok: boolean;
  output: string;
  outputs?: Record<string, unknown>;
  verified: boolean;
  error?: string;
}

export interface WorkflowExecutionReport {
  planId: string;
  goal: string;
  state: WorkflowState;
  stateHistory: WorkflowState[];
  results: Record<string, ModuleExecutionResult>;
  attemptsByStep: Record<string, number>;
  unmetCriteria: string[];
  error?: string;
}

export type WorkflowStepRunner = (ctx: {
  planId: string;
  step: WorkflowStepContract;
  taskId: string;
  upstream: Record<string, ModuleExecutionResult>;
  attempt: number;
  signal: AbortSignal;
}) => Promise<ModuleExecutionResult>;

export function validateWorkflowPlan(contract: WorkflowPlanContract): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!contract.goal?.trim()) errors.push('Workflow goal is required.');
  if (!contract.userPrompt?.trim()) errors.push('Workflow userPrompt is required.');
  if (!Array.isArray(contract.steps) || contract.steps.length === 0) errors.push('Workflow requires at least one step.');
  if (!Array.isArray(contract.successCriteria) || contract.successCriteria.length === 0) {
    errors.push('Workflow requires at least one verifiable success criterion.');
  }
  if (contract.deadlineMs !== undefined && (!Number.isFinite(contract.deadlineMs) || contract.deadlineMs <= 0)) {
    errors.push('Workflow deadlineMs must be a positive number.');
  }

  const keys = new Set<string>();
  const deps = new Map<string, string[]>();
  for (const step of contract.steps ?? []) {
    const key = step.key?.trim();
    if (!key) { errors.push('Every workflow step requires a non-empty key.'); continue; }
    if (keys.has(key)) errors.push(`Duplicate workflow step key "${key}".`);
    keys.add(key);
    deps.set(key, (step.dependsOnKeys ?? []).map((d) => d.trim()).filter(Boolean));
  }
  for (const [key, list] of deps.entries()) {
    for (const dep of list) {
      if (!keys.has(dep)) errors.push(`Step "${key}" depends on unknown step "${dep}".`);
      if (dep === key) errors.push(`Cycle detected: step "${key}" depends on itself.`);
    }
  }
  const color = new Map<string, number>();
  const dfs = (node: string): boolean => {
    color.set(node, 1);
    for (const next of deps.get(node) ?? []) {
      const c = color.get(next) ?? 0;
      if (c === 1) { errors.push(`Cycle detected involving step "${next}".`); return true; }
      if (c === 0 && dfs(next)) return true;
    }
    color.set(node, 2);
    return false;
  };
  for (const key of keys) {
    if ((color.get(key) ?? 0) === 0) dfs(key);
  }
  return { valid: errors.length === 0, errors };
}

export function resolveWorkflowState(
  db: DatabaseSync,
  planId: string,
  opts?: { deadlineAt?: number },
): WorkflowState {
  if (killSwitch.isStopped()) return 'CANCELLED';
  const plan = getPlanWithTasks(db, planId);
  if (!plan) return 'FAILED';
  if (plan.status === 'cancelled') return 'CANCELLED';

  const children = plan.childTasks;
  if (children.length === 0) return 'PLANNING';

  const superseded = new Set<string>();
  for (const c of children) {
    if (typeof c.payload?.recoveryOf === 'string') superseded.add(c.payload.recoveryOf);
  }
  const effective = children.filter((c) => !superseded.has(c.id));
  if (effective.length === 0) return 'PLANNING';

  if (effective.every((t) => t.status === 'completed')) {
    return effective.every((t) => t.verified === true) ? 'COMPLETED' : 'VERIFYING';
  }
  if (effective.every((t) => t.status === 'cancelled')) return 'CANCELLED';
  if (opts?.deadlineAt !== undefined && Date.now() > opts.deadlineAt) return 'FAILED';
  if (effective.some((t) => t.status === 'retry_wait' || (typeof t.payload?.recoveryOf === 'string' && t.status !== 'completed' && t.status !== 'failed'))) {
    return 'RECOVERING';
  }
  if (effective.some((t) => t.status === 'running')) return 'RUNNING';
  if (effective.every((t) => t.status === 'pending' || t.status === 'queued')) {
    return 'READY';
  }
  if (effective.some((t) => t.status === 'failed' || t.status === 'cancelled')) return 'FAILED';
  return 'WAITING';
}

function validateStepResult(step: WorkflowStepContract, res: ModuleExecutionResult | undefined): string[] {
  const issues: string[] = [];
  if (!res) return [`Step "${step.key}" returned no result.`];
  if (!res.ok) issues.push(res.error || `Step "${step.key}" failed.`);
  if (!res.output || !res.output.trim()) issues.push(`Step "${step.key}" produced empty output.`);
  if (!res.verified) issues.push(`Step "${step.key}" result was not verified.`);
  for (const expectedKey of step.expectedOutputs ?? []) {
    const val = res.outputs?.[expectedKey];
    if (val === undefined || val === null || val === '') {
      issues.push(`Step "${step.key}" missing required output "${expectedKey}".`);
    }
  }
  return issues;
}

export async function executeWorkflowPlan(
  db: DatabaseSync,
  contract: WorkflowPlanContract,
  runner: WorkflowStepRunner,
  opts?: { signal?: AbortSignal },
): Promise<WorkflowExecutionReport> {
  const stateHistory: WorkflowState[] = [];
  const results: Record<string, ModuleExecutionResult> = {};
  const attemptsByStep: Record<string, number> = {};
  const pushState = (next: WorkflowState, planId?: string, detail?: string) => {
    if (stateHistory[stateHistory.length - 1] !== next) stateHistory.push(next);
    try {
      if (next === 'RUNNING' || next === 'WAITING' || next === 'RECOVERING' || next === 'VERIFYING') {
        emitTaskEvent({ type: 'agent.working', agentId: ORCHESTRATOR_ID, state: 'WORKING', step: `${next}${detail ? `: ${detail}` : ''}`, taskId: planId });
      } else if (next === 'COMPLETED') {
        emitTaskEvent({ type: 'agent.completed', agentId: ORCHESTRATOR_ID, state: 'COMPLETED', taskId: planId });
      } else if (next === 'FAILED' || next === 'CANCELLED') {
        emitTaskEvent({ type: 'agent.failed', agentId: ORCHESTRATOR_ID, state: 'FAILED', step: detail ?? next, taskId: planId });
      }
    } catch { /* ignore event hub errors */ }
  };

  pushState('PLANNING');
  const validation = validateWorkflowPlan(contract);
  if (!validation.valid) {
    pushState('FAILED', undefined, validation.errors[0]);
    return { planId: '', goal: contract.goal, state: 'FAILED', stateHistory, results, attemptsByStep, unmetCriteria: validation.errors, error: validation.errors.join(' ') };
  }

  const { plan, childTasks } = createOrchestrationPlan(db, {
    userPrompt: contract.userPrompt,
    goal: contract.goal,
    successCriteria: contract.successCriteria,
    deadlineMs: contract.deadlineMs,
    steps: contract.steps,
  });
  const taskRepo = new SqliteTaskRepository(db);
  const taskByKey = new Map<string, string>();
  contract.steps.forEach((step, idx) => taskByKey.set(step.key, childTasks[idx].id));
  const deadlineAt = contract.deadlineMs ? Date.now() + contract.deadlineMs : undefined;
  const completedKeys = new Set<string>();
  const startedKeys = new Set<string>();
  const remaining = new Map(contract.steps.map((s) => [s.key, s]));
  const combinedSignal = killSwitch.combineSignal(opts?.signal);

  pushState('READY', plan.id);

  const runStepWithRetry = async (step: WorkflowStepContract): Promise<{ ok: boolean; error?: string }> => {
    if (startedKeys.has(step.key)) return { ok: false, error: `Duplicate launch blocked for step "${step.key}".` };
    startedKeys.add(step.key);
    const taskId = taskByKey.get(step.key)!;
    const maxAttempts = 1 + Math.min(MAX_STEP_RETRIES, Math.max(0, step.maxRetries ?? 1));
    const upstream: Record<string, ModuleExecutionResult> = {};
    for (const dep of step.dependsOnKeys ?? []) upstream[dep] = results[dep];

    let lastError = 'Unknown module error.';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (combinedSignal.aborted || killSwitch.isStopped()) return { ok: false, error: 'CANCELLED' };
      if (deadlineAt !== undefined && Date.now() > deadlineAt) return { ok: false, error: 'DEADLINE_EXCEEDED' };
      attemptsByStep[step.key] = attempt;
      if (attempt > 1) pushState('RECOVERING', plan.id, `${step.key} attempt ${attempt}/${maxAttempts}`);
      else pushState('RUNNING', plan.id, step.key);

      const leased = taskRepo.leaseById(taskId, `wf-${step.key}-${attempt}`, 60_000, Date.now());
      const runId = leased?.run.id;
      try {
        const res = await runner({ planId: plan.id, step, taskId, upstream, attempt, signal: combinedSignal });
        const issues = validateStepResult(step, res);
        if (issues.length === 0) {
          results[step.key] = res;
          if (runId) taskRepo.completeRun(leased!.task.id, runId, res.output);
          taskRepo.markVerified(taskId);
          completedKeys.add(step.key);
          remaining.delete(step.key);
          return { ok: true };
        }
        lastError = issues.join(' ');
        results[step.key] = { ...res, ok: false, verified: false, error: lastError };
        if (runId) taskRepo.failRun(leased!.task.id, runId, lastError, attempt < maxAttempts, 0, res.output);
        if (/DESK_MCP_DISCONNECTED|EMERGENCY_STOP_ACTIVE/i.test(lastError)) break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (runId) taskRepo.failRun(leased!.task.id, runId, lastError, attempt < maxAttempts, 0);
        if (/DESK_MCP_DISCONNECTED|EMERGENCY_STOP_ACTIVE|cancelled|aborted/i.test(lastError)) break;
      }
    }
    return { ok: false, error: lastError };
  };

  while (remaining.size > 0) {
    if (combinedSignal.aborted || killSwitch.isStopped()) {
      cancelPlan(db, plan.id);
      pushState('CANCELLED', plan.id);
      return { planId: plan.id, goal: contract.goal, state: 'CANCELLED', stateHistory, results, attemptsByStep, unmetCriteria: ['Workflow cancelled or Emergency Stop activated.'], error: 'CANCELLED' };
    }
    if (deadlineAt !== undefined && Date.now() > deadlineAt) {
      pushState('FAILED', plan.id, 'DEADLINE_EXCEEDED');
      return { planId: plan.id, goal: contract.goal, state: 'FAILED', stateHistory, results, attemptsByStep, unmetCriteria: ['Workflow deadline exceeded.'], error: 'DEADLINE_EXCEEDED' };
    }
    const ready = [...remaining.values()].filter((s) => (s.dependsOnKeys ?? []).every((d) => completedKeys.has(d)));
    if (ready.length === 0) {
      pushState('FAILED', plan.id, 'Dependency deadlock');
      return { planId: plan.id, goal: contract.goal, state: 'FAILED', stateHistory, results, attemptsByStep, unmetCriteria: ['No runnable steps remaining.'], error: 'DEADLINE_OR_DEPENDENCY_DEADLOCK' };
    }
    const serialReady = ready.filter((s) => s.parallelSafe === false || DESKTOP_EXCLUSIVE_MODULES.has(s.module));
    const parallelReady = ready.filter((s) => s.parallelSafe !== false && !DESKTOP_EXCLUSIVE_MODULES.has(s.module));

    if (parallelReady.length > 0) {
      const outcomes = await Promise.all(parallelReady.map(runStepWithRetry));
      const failed = outcomes.find((o) => !o.ok);
      if (failed) {
        const finalState: WorkflowState = failed.error === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
        if (finalState === 'CANCELLED') cancelPlan(db, plan.id);
        pushState(finalState, plan.id, failed.error);
        return { planId: plan.id, goal: contract.goal, state: finalState, stateHistory, results, attemptsByStep, unmetCriteria: [failed.error ?? 'Step failed.'], error: failed.error };
      }
    }
    for (const step of serialReady) {
      const outcome = await runStepWithRetry(step);
      if (!outcome.ok) {
        const finalState: WorkflowState = outcome.error === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
        if (finalState === 'CANCELLED') cancelPlan(db, plan.id);
        pushState(finalState, plan.id, outcome.error);
        return { planId: plan.id, goal: contract.goal, state: finalState, stateHistory, results, attemptsByStep, unmetCriteria: [outcome.error ?? 'Step failed.'], error: outcome.error };
      }
    }
    if (remaining.size > 0) pushState('WAITING', plan.id);
  }

  pushState('VERIFYING', plan.id);
  const unmetCriteria: string[] = [];
  for (const step of contract.steps) {
    const issues = validateStepResult(step, results[step.key]);
    unmetCriteria.push(...issues);
  }
  if (unmetCriteria.length > 0) {
    pushState('FAILED', plan.id, unmetCriteria[0]);
    return { planId: plan.id, goal: contract.goal, state: 'FAILED', stateHistory, results, attemptsByStep, unmetCriteria, error: unmetCriteria.join(' ') };
  }

  evaluatePlanStatus(db, plan.id);
  pushState('COMPLETED', plan.id);
  return { planId: plan.id, goal: contract.goal, state: 'COMPLETED', stateHistory, results, attemptsByStep, unmetCriteria: [] };
}
