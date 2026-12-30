import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../../shared/database/db/connection.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { TaskRecord } from '../tasks/taskInterfaces.ts';
import { matchAgentsForTask } from '../agents/agentRegistry.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { recoverFailedChildTask as recoverFailedChildTaskImpl } from './orchestrationRecovery.ts';
import { ensureSystemOrchestrator, ORCHESTRATOR_ID } from './systemOrchestrator.ts';

export type PlanStatus = 'planning' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';

export interface PlanStepInput {
  key?: string;
  prompt: string;
  agentId?: string;
  module?: string;
  inputs?: Record<string, unknown>;
  expectedOutputs?: string[];
  parallelSafe?: boolean;
  maxRetries?: number;
  requiredCapabilities?: string[];
  requiredPermissions?: string[];
  dependsOnKeys?: string[];
  priority?: number;
  payload?: Record<string, unknown>;
}

export interface OrchestrationPlanRecord {
  id: string;
  rootTaskId?: string;
  userPrompt: string;
  status: PlanStatus;
  planData: Record<string, unknown>;
  summary?: string;
  createdAt: string;
  updatedAt: string;
}

interface PlanRow {
  id: string;
  root_task_id: string | null;
  user_prompt: string;
  status: PlanStatus;
  plan_json: string;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_RECOVERY_ATTEMPTS = 2;

export type DelegationOutcome = 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'NO_RESULT' | 'CANCELLED' | 'BLOCKED' | 'INVALID_TOOL_ARGUMENTS';

export function classifyFailureOutcome(error?: string | null): Exclude<DelegationOutcome, 'SUCCESS'> {
  const msg = (error ?? '').trim();
  if (/emergency stop|cancelled|aborted/i.test(msg)) return 'CANCELLED';
  if (/invalid_tool_arguments|not a valid json object|double-serialized json|schema validation failed/i.test(msg)) return 'INVALID_TOOL_ARGUMENTS';
  if (/timeout|timed?\s*out|504|lease expired/i.test(msg)) return 'TIMEOUT';
  if (/no_result|empty output|empty response|without producing/i.test(msg)) return 'NO_RESULT';
  if (/blocked|no primary|no suitable|unauthorized|permission denied/i.test(msg)) return 'BLOCKED';
  return 'FAILED';
}

export interface WorkflowStatusReport {
  planId: string;
  status: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED' | 'BLOCKED' | 'CANCELLED';
  executedSteps: Array<{ taskId: string; agentId: string; verified: boolean; prompt: string }>;
  failedDelegations: Array<{ taskId: string; agentId: string; outcome: DelegationOutcome; error: string }>;
  fallbacksApplied: Array<{ failedTaskId: string; recoveryTaskId: string; fromAgentId: string; toAgentId: string; reason: string }>;
  orchestratorTakeovers: Array<{ taskId: string; recoveryOf?: string; reason: string }>;
  verifiedArtifacts: string[];
  unresolvedIssues: string[];
}

function rowToPlan(r: PlanRow): OrchestrationPlanRecord {
  let planData: Record<string, unknown> = {};
  try {
    const p = JSON.parse(r.plan_json);
    if (p && typeof p === 'object') planData = p as Record<string, unknown>;
  } catch { /* empty */ }
  return {
    id: r.id,
    rootTaskId: r.root_task_id ?? undefined,
    userPrompt: r.user_prompt,
    status: r.status,
    planData,
    summary: r.summary ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function validateAndDetectCycles(steps: Array<{ key: string; dependsOnKeys: string[] }>): void {
  const keySet = new Set<string>();
  for (const s of steps) {
    if (keySet.has(s.key)) {
      throw new Error(`Duplicate plan step key: "${s.key}".`);
    }
    keySet.add(s.key);
  }
  const depsByKey = new Map<string, string[]>();
  for (const s of steps) {
    for (const dep of s.dependsOnKeys) {
      if (!keySet.has(dep)) {
        throw new Error(`Step "${s.key}" depends on unknown step key "${dep}".`);
      }
      if (dep === s.key) {
        throw new Error(`Cycle detected in orchestration plan: "${s.key}" depends on itself.`);
      }
    }
    depsByKey.set(s.key, s.dependsOnKeys);
  }

  // DFS cycle detection
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map<string, number>();
  const stack: string[] = [];

  const dfs = (node: string): void => {
    color.set(node, GRAY);
    stack.push(node);
    for (const next of depsByKey.get(node) ?? []) {
      const state = color.get(next) ?? WHITE;
      if (state === GRAY) {
        const idx = stack.indexOf(next);
        const cycle = [...stack.slice(idx), next].join(' -> ');
        throw new Error(`Cycle detected in orchestration plan: ${cycle}`);
      }
      if (state === WHITE) dfs(next);
    }
    stack.pop();
    color.set(node, BLACK);
  };

  for (const s of steps) {
    if ((color.get(s.key) ?? WHITE) === WHITE) dfs(s.key);
  }
}

export function createOrchestrationPlan(
  db: DatabaseSync,
  input: {
    userPrompt: string;
    goal?: string;
    successCriteria?: string[];
    deadlineMs?: number;
    steps: PlanStepInput[];
  },
): { plan: OrchestrationPlanRecord; rootTask: TaskRecord; childTasks: TaskRecord[] } {
  ensureSystemOrchestrator(db);
  const taskRepo = new SqliteTaskRepository(db);
  const planId = `plan-${randomUUID()}`;
  const nowIso = new Date().toISOString();

  const normalizedSteps = input.steps.map((step, i) => ({
    ...step,
    key: step.key?.trim() || `step-${i + 1}`,
    dependsOnKeys: (step.dependsOnKeys ?? []).map((k) => k.trim()).filter(Boolean),
  }));

  // Validate keys, unknown references, and cycles BEFORE any DB writes
  validateAndDetectCycles(normalizedSteps);

  // Wrap Pass 1, Pass 2, and Pass 3 in a single atomic transaction (uses SAVEPOINT for nested repo calls).
  const assignments: Array<{ stepKey: string; taskId: string; agentId: string; reason: string; dependsOn: string[] }> = [];
  const childTasks: TaskRecord[] = [];
  const rootTask = withTransaction(db, () => {
    // Pass 1: enqueue root task initially (dependsOn wired to all children in Pass 3)
    const { task: rootTaskInitial } = taskRepo.enqueue({
      agentId: ORCHESTRATOR_ID,
      planId,
      prompt: input.userPrompt,
      priority: 10,
      payload: { isRootPlan: true, planId },
    });

    // Pass 2: enqueue all child tasks (supporting forward dependency references)
    const stepKeyToTaskId = new Map<string, string>();
    const childTasksRaw: TaskRecord[] = [];
    const metaByTaskId = new Map<string, { stepKey: string; agentId: string; reason: string; dependsOnKeys: string[] }>();

    for (let i = 0; i < normalizedSteps.length; i++) {
      const step = normalizedSteps[i];
      let assignedAgentId = step.agentId?.trim() || '';
      let reason = assignedAgentId ? 'explicit assignment' : '';

      if (!assignedAgentId) {
        const matches = matchAgentsForTask(db, {
          taskDescription: step.prompt,
          requiredCapabilities: step.requiredCapabilities,
          requiredPermissions: step.requiredPermissions,
        });
        if (matches.length > 0) {
          assignedAgentId = matches[0].entry.id;
          reason = `${matches[0].reason} (score=${matches[0].score})`;
        } else {
          assignedAgentId = ORCHESTRATOR_ID;
          reason = 'fallback: no suitable specialist agent found';
        }
      }

      const { task: child } = taskRepo.enqueue({
        agentId: assignedAgentId,
        parentTaskId: rootTaskInitial.id,
        planId,
        dependsOn: [],
        selectionReason: reason,
        prompt: step.prompt,
        priority: step.priority ?? Math.max(0, 10 - i),
        payload: {
          ...(step.payload ?? {}),
          stepKey: step.key,
          planId,
          ...(step.module ? { module: step.module } : {}),
          ...(step.inputs ? { inputs: step.inputs } : {}),
          ...(step.expectedOutputs ? { expectedOutputs: step.expectedOutputs } : {}),
          ...(step.parallelSafe !== undefined ? { parallelSafe: step.parallelSafe } : {}),
          ...(step.maxRetries !== undefined ? { maxRetries: step.maxRetries } : {}),
          requiredCapabilities: step.requiredCapabilities,
          requiredPermissions: step.requiredPermissions,
        },
      });
      stepKeyToTaskId.set(step.key, child.id);
      childTasksRaw.push(child);
      metaByTaskId.set(child.id, { stepKey: step.key, agentId: assignedAgentId, reason, dependsOnKeys: step.dependsOnKeys });
    }

    // Pass 3: atomically resolve dependency IDs (including forward refs) & wire rootTask.dependsOn = all children
    const updateDepsStmt = db.prepare('UPDATE tasks SET depends_on_json = ? WHERE id = ?');
    for (const raw of childTasksRaw) {
      const meta = metaByTaskId.get(raw.id)!;
      const dependsOn = meta.dependsOnKeys
        .map((k) => stepKeyToTaskId.get(k))
        .filter((id): id is string => Boolean(id));
      updateDepsStmt.run(JSON.stringify(dependsOn), raw.id);
      const updated = taskRepo.getById(raw.id)!;
      childTasks.push(updated);
      assignments.push({ stepKey: meta.stepKey, taskId: raw.id, agentId: meta.agentId, reason: meta.reason, dependsOn });
    }

    const allChildIds = childTasks.map((c) => c.id);
    if (allChildIds.length > 0) {
      updateDepsStmt.run(JSON.stringify(allChildIds), rootTaskInitial.id);
    }

    const status: PlanStatus = childTasks.length > 0 ? 'running' : 'planning';
    db.prepare(`
      INSERT INTO orchestration_plans (id, root_task_id, user_prompt, status, plan_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      planId,
      rootTaskInitial.id,
      input.userPrompt,
      status,
      JSON.stringify({
        assignments,
        ...(input.goal ? { goal: input.goal } : {}),
        ...(input.successCriteria ? { successCriteria: input.successCriteria } : {}),
        ...(input.deadlineMs !== undefined ? { deadlineMs: input.deadlineMs } : {}),
      }),
      nowIso,
      nowIso,
    );

    return taskRepo.getById(rootTaskInitial.id)!;
  });
  const status: PlanStatus = childTasks.length > 0 ? 'running' : 'planning';
  try {
    emitTaskEvent({ type: 'orchestration.plan_created', planId, rootTaskId: rootTask.id, status });
  } catch { /* ignore */ }

  return {
    plan: rowToPlan(db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow),
    rootTask,
    childTasks,
  };
}

export function evaluatePlanStatus(db: DatabaseSync, planId: string): OrchestrationPlanRecord | null {
  const row = db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow | undefined;
  if (!row) return null;
  const taskRepo = new SqliteTaskRepository(db);
  const children = taskRepo.listByPlan(planId).filter((t) => t.parentTaskId);
  if (children.length === 0) return rowToPlan(row);

  // Exclude tasks that have been superseded by a recovery task
  const supersededIds = new Set<string>();
  for (const c of children) {
    if (typeof c.payload?.recoveryOf === 'string') {
      supersededIds.add(c.payload.recoveryOf);
    }
  }
  const effectiveChildren = children.filter((c) => !supersededIds.has(c.id));

  const completed = effectiveChildren.filter((t) => t.status === 'completed').length;
  const verified = effectiveChildren.filter((t) => t.status === 'completed' && t.verified).length;
  const cancelled = effectiveChildren.filter((t) => t.status === 'cancelled').length;
  const failed = effectiveChildren.filter((t) => t.status === 'failed' || t.status === 'cancelled').length;
  const active = effectiveChildren.length - completed - failed;

  let nextStatus: PlanStatus = 'running';
  if (active === 0) {
    if (completed === effectiveChildren.length) nextStatus = 'completed';
    else if (cancelled === effectiveChildren.length) nextStatus = 'cancelled';
    else if (completed > 0 && failed > 0) nextStatus = 'partial';
    else nextStatus = 'failed';
  }

  const summary = `Subtasks: ${completed}/${effectiveChildren.length} completed (${verified} verified), ${failed} failed, ${active} active.`;
  const nowIso = new Date().toISOString();
  db.prepare('UPDATE orchestration_plans SET status = ?, summary = ?, updated_at = ? WHERE id = ?').run(nextStatus, summary, nowIso, planId);

  if (nextStatus !== row.status) {
    try {
      emitTaskEvent({ type: 'orchestration.plan_updated', planId, status: nextStatus });
    } catch { /* ignore */ }
  }

  return rowToPlan(db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow);
}

export function recoverFailedChildTask(db: DatabaseSync, failedTaskId: string): TaskRecord | null {
  return recoverFailedChildTaskImpl(db, failedTaskId, {
    maxRecoveryAttempts: MAX_RECOVERY_ATTEMPTS,
    classifyFailureOutcome,
    evaluatePlanStatus,
  });
}

export function cancelPlan(db: DatabaseSync, planId: string): OrchestrationPlanRecord | null {
  const row = db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow | undefined;
  if (!row) return null;
  const taskRepo = new SqliteTaskRepository(db);
  for (const t of taskRepo.listByPlan(planId)) {
    if (t.status === 'pending' || t.status === 'queued' || t.status === 'running' || t.status === 'retry_wait') {
      taskRepo.cancel(t.id);
    }
  }
  const nowIso = new Date().toISOString();
  db.prepare('UPDATE orchestration_plans SET status = ?, summary = ?, updated_at = ? WHERE id = ?').run(
    'cancelled',
    'Plan cancelled by user.',
    nowIso,
    planId,
  );
  try {
    emitTaskEvent({ type: 'orchestration.plan_updated', planId, status: 'cancelled' });
  } catch { /* ignore */ }
  return rowToPlan(db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow);
}

export function listPlans(db: DatabaseSync, limit = 20): Array<OrchestrationPlanRecord & { childTasks: TaskRecord[] }> {
  const taskRepo = new SqliteTaskRepository(db);
  const rows = db
    .prepare('SELECT * FROM orchestration_plans ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(100, Math.max(1, Math.round(limit)))) as unknown as PlanRow[];
  return rows.map((r) => {
    const plan = rowToPlan(r);
    return {
      ...plan,
      childTasks: taskRepo.listByPlan(plan.id).filter((t) => t.parentTaskId),
    };
  });
}

export function getPlanWithTasks(db: DatabaseSync, planId: string): (OrchestrationPlanRecord & { childTasks: TaskRecord[] }) | null {
  const row = db.prepare('SELECT * FROM orchestration_plans WHERE id = ?').get(planId) as unknown as PlanRow | undefined;
  if (!row) return null;
  const plan = rowToPlan(row);
  const taskRepo = new SqliteTaskRepository(db);
  return { ...plan, childTasks: taskRepo.listByPlan(plan.id).filter((t) => t.parentTaskId) };
}

export function buildWorkflowStatusReport(db: DatabaseSync, planId: string): WorkflowStatusReport | null {
  const plan = getPlanWithTasks(db, planId);
  if (!plan) return null;
  const taskRepo = new SqliteTaskRepository(db);
  const all = plan.childTasks;
  const byId = new Map(all.map((t) => [t.id, t]));
  const supersededIds = new Set<string>();
  const fallbacksApplied: WorkflowStatusReport['fallbacksApplied'] = [];
  const orchestratorTakeovers: WorkflowStatusReport['orchestratorTakeovers'] = [];
  const verifiedArtifacts: string[] = [];

  for (const t of all) {
    if (typeof t.payload?.recoveryOf === 'string') {
      supersededIds.add(t.payload.recoveryOf);
      const prev = byId.get(t.payload.recoveryOf);
      fallbacksApplied.push({
        failedTaskId: t.payload.recoveryOf,
        recoveryTaskId: t.id,
        fromAgentId: prev?.agentId ?? 'unknown',
        toAgentId: t.agentId,
        reason: t.selectionReason ?? 'recovery reassignment',
      });
    }
    if (t.payload?.orchestratorTakeover === true) {
      orchestratorTakeovers.push({
        taskId: t.id,
        recoveryOf: typeof t.payload.recoveryOf === 'string' ? t.payload.recoveryOf : undefined,
        reason: t.selectionReason ?? 'orchestrator self-takeover',
      });
    }
    for (const art of taskRepo.listArtifacts(t.id)) {
      if (art.name) verifiedArtifacts.push(`${t.id}:${art.name}`);
    }
  }

  const effective = all.filter((t) => !supersededIds.has(t.id));
  const executedSteps = effective
    .filter((t) => t.status === 'completed')
    .map((t) => ({ taskId: t.id, agentId: t.agentId, verified: Boolean(t.verified), prompt: t.prompt.slice(0, 120) }));
  const failedDelegations = all
    .filter((t) => t.status === 'failed' || t.status === 'cancelled')
    .map((t) => ({
      taskId: t.id,
      agentId: t.agentId,
      outcome: classifyFailureOutcome(t.lastError),
      error: t.lastError ?? 'Failed without error message.',
    }));
  const unresolvedIssues = effective
    .filter((t) => t.status !== 'completed')
    .map((t) => `${t.id} (${t.agentId}): ${t.status}${t.lastError ? ` — ${t.lastError}` : ''}`);

  let status: WorkflowStatusReport['status'] = 'FAILED';
  if (plan.status === 'cancelled') status = 'CANCELLED';
  else if (effective.length > 0 && effective.every((t) => t.status === 'completed' && t.verified)) status = 'COMPLETED';
  else if (executedSteps.length > 0) status = 'PARTIALLY_COMPLETED';
  else if (effective.some((t) => classifyFailureOutcome(t.lastError) === 'BLOCKED')) status = 'BLOCKED';

  return { planId, status, executedSteps, failedDelegations, fallbacksApplied, orchestratorTakeovers, verifiedArtifacts, unresolvedIssues };
}
