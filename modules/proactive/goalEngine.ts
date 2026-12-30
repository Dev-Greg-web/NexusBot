import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { TaskRecord } from '../tasks/taskInterfaces.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { cancelPlan, createOrchestrationPlan, type PlanStepInput } from '../orchestrator/orchestrationEngine.ts';

export type GoalStatus = 'planning' | 'running' | 'paused' | 'completed' | 'blocked' | 'failed' | 'cancelled';

export interface LongTermGoalRecord {
  id: string;
  title: string;
  prompt: string;
  workspaceDir?: string;
  status: GoalStatus;
  planId?: string;
  milestones: Array<{ stepKey: string; taskId?: string; title: string; status: string; verified: boolean }>;
  acceptanceCriteria: string[];
  verificationEvidence: Array<{ taskId: string; verified: boolean; summary: string }>;
  summary?: string;
  createdAt: string;
  updatedAt: string;
}

interface GoalRow {
  id: string;
  title: string;
  prompt: string;
  workspace_dir: string | null;
  status: GoalStatus;
  plan_id: string | null;
  milestones_json: string;
  acceptance_criteria_json: string;
  verification_evidence_json: string;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

function safeParseArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? (p as T[]) : [];
  } catch {
    return [];
  }
}

function rowToGoal(r: GoalRow): LongTermGoalRecord {
  return {
    id: r.id,
    title: r.title,
    prompt: r.prompt,
    workspaceDir: r.workspace_dir ?? undefined,
    status: r.status,
    planId: r.plan_id ?? undefined,
    milestones: safeParseArray(r.milestones_json),
    acceptanceCriteria: safeParseArray<string>(r.acceptance_criteria_json),
    verificationEvidence: safeParseArray(r.verification_evidence_json),
    summary: r.summary ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createLongTermGoal(
  db: DatabaseSync,
  input: {
    title: string;
    prompt: string;
    workspaceDir?: string;
    milestones: PlanStepInput[];
    acceptanceCriteria?: string[];
  },
): LongTermGoalRecord {
  const title = input.title.trim();
  const prompt = input.prompt.trim();
  if (!title) throw new Error('Goal title is required.');
  if (!prompt) throw new Error('Goal prompt is required.');
  if (!Array.isArray(input.milestones) || input.milestones.length === 0) {
    throw new Error('At least one milestone step is required.');
  }

  const { plan, childTasks } = createOrchestrationPlan(db, {
    userPrompt: `${title}\n\n${prompt}`,
    steps: input.milestones,
  });

  const milestones = childTasks.map((t, i) => ({
    stepKey: String(t.payload?.stepKey ?? `step-${i + 1}`),
    taskId: t.id,
    title: t.prompt.slice(0, 120),
    status: t.status,
    verified: t.verified,
  }));

  const id = `goal-${randomUUID()}`;
  const nowIso = new Date().toISOString();
  const criteria = (input.acceptanceCriteria ?? []).filter((c) => typeof c === 'string' && c.trim().length > 0);

  db.prepare(`
    INSERT INTO long_term_goals (id, title, prompt, workspace_dir, status, plan_id, milestones_json, acceptance_criteria_json, verification_evidence_json, summary, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'running', ?, ?, ?, '[]', ?, ?, ?)
  `).run(
    id,
    title,
    prompt,
    input.workspaceDir ?? null,
    plan.id,
    JSON.stringify(milestones),
    JSON.stringify(criteria),
    `0/${milestones.length} milestones completed and verified.`,
    nowIso,
    nowIso,
  );

  try {
    emitTaskEvent({ type: 'goal.created', planId: plan.id, status: 'running' });
  } catch { /* ignore */ }

  return getGoal(db, id)!;
}

export function evaluateGoalProgress(db: DatabaseSync, goalId: string): LongTermGoalRecord | null {
  const row = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(goalId) as unknown as GoalRow | undefined;
  if (!row) return null;
  if (row.status === 'cancelled' || row.status === 'paused') return rowToGoal(row);
  if (!row.plan_id) return rowToGoal(row);

  const taskRepo = new SqliteTaskRepository(db);
  const children = taskRepo.listByPlan(row.plan_id).filter((t) => t.parentTaskId);
  const supersededIds = new Set<string>();
  for (const c of children) {
    if (typeof c.payload?.recoveryOf === 'string') supersededIds.add(c.payload.recoveryOf);
  }
  const effective = children.filter((t) => !supersededIds.has(t.id));

  const milestones = effective.map((t, i) => ({
    stepKey: String(t.payload?.stepKey ?? `step-${i + 1}`),
    taskId: t.id,
    title: t.prompt.slice(0, 120),
    status: t.status,
    verified: t.verified,
  }));

  const evidence = effective.map((t) => ({
    taskId: t.id,
    verified: t.verified,
    summary: t.status === 'completed'
      ? (t.verified ? 'Completed and verified.' : 'Completed but awaiting verification.')
      : (t.lastError ?? `Status: ${t.status}`),
  }));

  const completed = effective.filter((t) => t.status === 'completed').length;
  const verified = effective.filter((t) => t.status === 'completed' && t.verified).length;
  const failed = effective.filter((t) => t.status === 'failed' || t.status === 'cancelled').length;
  const active = effective.length - completed - failed;

  let nextStatus: GoalStatus = 'running';
  if (active === 0) {
    if (completed === effective.length && verified === effective.length && effective.length > 0) {
      nextStatus = 'completed';
    } else if (failed > 0) {
      nextStatus = 'blocked';
    } else {
      // All completed, but not all verified — do not falsely claim completion
      nextStatus = 'blocked';
    }
  }

  const summary = `${completed}/${effective.length} milestones completed (${verified} verified), ${failed} failed, ${active} active.`;
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE long_term_goals
    SET status = ?, milestones_json = ?, verification_evidence_json = ?, summary = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, JSON.stringify(milestones), JSON.stringify(evidence), summary, nowIso, goalId);

  if (nextStatus !== row.status) {
    try {
      emitTaskEvent({ type: 'goal.updated', planId: row.plan_id ?? undefined, status: nextStatus });
    } catch { /* ignore */ }
  }

  return getGoal(db, goalId);
}

export function pauseGoal(db: DatabaseSync, goalId: string): LongTermGoalRecord | null {
  const row = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(goalId) as unknown as GoalRow | undefined;
  if (!row) return null;
  if (row.plan_id) {
    db.prepare(`UPDATE tasks SET status = 'pending', updated_at = ? WHERE plan_id = ? AND status IN ('queued', 'retry_wait')`)
      .run(new Date().toISOString(), row.plan_id);
  }
  db.prepare(`UPDATE long_term_goals SET status = 'paused', updated_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), goalId);
  return getGoal(db, goalId);
}

export function resumeGoal(db: DatabaseSync, goalId: string): LongTermGoalRecord | null {
  const row = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(goalId) as unknown as GoalRow | undefined;
  if (!row) return null;
  if (row.plan_id) {
    db.prepare(`UPDATE tasks SET status = 'queued', available_at = ?, updated_at = ? WHERE plan_id = ? AND status = 'pending'`)
      .run(Date.now(), new Date().toISOString(), row.plan_id);
  }
  db.prepare(`UPDATE long_term_goals SET status = 'running', updated_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), goalId);
  return getGoal(db, goalId);
}

export function cancelGoal(db: DatabaseSync, goalId: string): LongTermGoalRecord | null {
  const row = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(goalId) as unknown as GoalRow | undefined;
  if (!row) return null;
  if (row.plan_id) cancelPlan(db, row.plan_id);
  db.prepare(`UPDATE long_term_goals SET status = 'cancelled', summary = 'Goal cancelled by user.', updated_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), goalId);
  return getGoal(db, goalId);
}

export function listGoals(db: DatabaseSync, limit = 30): LongTermGoalRecord[] {
  const rows = db
    .prepare('SELECT * FROM long_term_goals ORDER BY updated_at DESC LIMIT ?')
    .all(Math.min(100, Math.max(1, Math.round(limit)))) as unknown as GoalRow[];
  return rows.map(rowToGoal);
}

export function getGoal(db: DatabaseSync, goalId: string): LongTermGoalRecord | null {
  const row = db.prepare('SELECT * FROM long_term_goals WHERE id = ?').get(goalId) as unknown as GoalRow | undefined;
  return row ? rowToGoal(row) : null;
}

export function evaluateGoalsForPlan(db: DatabaseSync, planId: string): void {
  const rows = db.prepare('SELECT id FROM long_term_goals WHERE plan_id = ?').all(planId) as Array<{ id: string }>;
  for (const r of rows) {
    evaluateGoalProgress(db, r.id);
  }
}

export type _UnusedTaskType = TaskRecord;
