import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { TaskRecord } from '../tasks/taskInterfaces.ts';
import { matchAgentsForTask } from '../agents/agentRegistry.ts';
import { classifyErrorCategory } from '../tasks/selfHealingGuard.ts';
import { ORCHESTRATOR_ID } from './systemOrchestrator.ts';

const DEPENDENCY_FAILURE_RE = /^(Dependency task |Upstream dependency)/;

export function recoverFailedChildTask(
  db: DatabaseSync,
  failedTaskId: string,
  opts: {
    maxRecoveryAttempts: number;
    classifyFailureOutcome: (err?: string | null) => string;
    evaluatePlanStatus: (db: DatabaseSync, planId: string) => unknown;
  },
): TaskRecord | null {
  if (killSwitch.isStopped()) return null;
  const taskRepo = new SqliteTaskRepository(db);
  const failed = taskRepo.getById(failedTaskId);
  if (!failed || failed.status !== 'failed') return null;

  if (failed.planId) {
    const planRow = db
      .prepare('SELECT status FROM orchestration_plans WHERE id = ?')
      .get(failed.planId) as { status?: string } | undefined;
    if (planRow?.status === 'cancelled') return null;
  }

  const prevAttempt = typeof failed.payload?.recoveryAttempt === 'number' ? failed.payload.recoveryAttempt : 0;
  if (prevAttempt >= opts.maxRecoveryAttempts) return null;

  const failureOutcome = opts.classifyFailureOutcome(failed.lastError);
  if (failureOutcome === 'CANCELLED') return null;
  const errorCategory = classifyErrorCategory(failed.lastError ?? '');
  if (errorCategory === 'AUTH_QUOTA' || errorCategory === 'CANCELLED') return null;

  if (failed.planId) {
    const existingRecovery = taskRepo.listByPlan(failed.planId).find((t) => t.payload?.recoveryOf === failed.id);
    if (existingRecovery) return null;
  }

  const excluded = [failed.agentId];
  if (Array.isArray(failed.payload?.excludedAgentIds)) {
    for (const id of failed.payload.excludedAgentIds) {
      if (typeof id === 'string' && !excluded.includes(id)) excluded.push(id);
    }
  }

  const prevHistory = Array.isArray(failed.payload?.recoveryHistory)
    ? (failed.payload.recoveryHistory as Array<Record<string, unknown>>)
    : [];
  const nextHistory = [
    ...prevHistory,
    { taskId: failed.id, agentId: failed.agentId, outcome: failureOutcome, error: failed.lastError ?? 'Unknown failure', at: new Date().toISOString() },
  ];

  const requiredCapabilities = Array.isArray(failed.payload?.requiredCapabilities)
    ? (failed.payload.requiredCapabilities as string[])
    : undefined;
  const requiredPermissions = Array.isArray(failed.payload?.requiredPermissions)
    ? (failed.payload.requiredPermissions as string[])
    : undefined;

  const matches = matchAgentsForTask(db, {
    taskDescription: failed.prompt,
    requiredCapabilities,
    requiredPermissions,
    excludeAgentIds: excluded,
  });
  const canTakeover = !excluded.includes(ORCHESTRATOR_ID);
  const targetId = matches.length > 0 ? matches[0].entry.id : canTakeover ? ORCHESTRATOR_ID : null;
  if (!targetId) return null;
  const isTakeover = targetId === ORCHESTRATOR_ID;
  const reason = !isTakeover
    ? `recovery reassignment after ${failed.agentId} [${failureOutcome}] (${matches[0].reason})`
    : `orchestrator self-takeover after ${failed.agentId} [${failureOutcome}]: no compatible available specialist`;

  // Strip side-effect and stale phase flags so the fresh recovery task starts cleanly.
  const { toolDispatchStarted: _omitDispatch, phase: _omitPhase, ...cleanPayload } = failed.payload ?? {};

  const { task: recovery, created } = taskRepo.enqueue({
    agentId: targetId,
    parentTaskId: failed.parentTaskId ?? failed.id,
    planId: failed.planId,
    dependsOn: failed.dependsOn,
    idempotencyKey: `recovery-${failed.id}`,
    selectionReason: reason,
    prompt: failed.prompt,
    priority: failed.priority + 1,
    payload: {
      ...cleanPayload,
      recoveryOf: failed.id,
      recoveryAttempt: prevAttempt + 1,
      orchestratorTakeover: isTakeover,
      excludedAgentIds: excluded,
      recoveryHistory: nextHistory,
    },
  });

  if (!created) return null;

  if (failed.planId) {
    withTransaction(db, () => {
      const planTasks = taskRepo.listByPlan(failed.planId!);
      const byId = new Map(planTasks.map((t) => [t.id, t]));
      const statusMap = new Map(planTasks.map((t) => [t.id, t.status]));
      const depsMap = new Map(planTasks.map((t) => [t.id, [...(t.dependsOn ?? [])]]));
      const dependentsByDepId = new Map<string, string[]>();

      const addEdge = (dep: string, child: string) => {
        const list = dependentsByDepId.get(dep) ?? [];
        if (!list.includes(child)) list.push(child);
        dependentsByDepId.set(dep, list);
      };
      for (const t of planTasks) {
        for (const dep of depsMap.get(t.id) ?? []) addEdge(dep, t.id);
      }

      const nowIso = new Date().toISOString();
      const updDepsStmt = db.prepare(`UPDATE tasks SET depends_on_json = ?, updated_at = ? WHERE id = ?`);
      const requeueStmt = db.prepare(`UPDATE tasks SET status = 'queued', last_error = NULL, updated_at = ? WHERE id = ?`);

      // Step 1: Rewire direct dependents of failed.id -> recovery.id (only non-terminal tasks)
      for (const childId of dependentsByDepId.get(failed.id) ?? []) {
        const child = byId.get(childId);
        if (!child || child.id === failed.id || child.id === recovery.id) continue;
        if (child.status === 'completed' || child.status === 'cancelled') continue;
        const nextDeps = [...new Set((depsMap.get(childId) ?? []).map((d) => (d === failed.id ? recovery.id : d)))];
        depsMap.set(childId, nextDeps);
        updDepsStmt.run(JSON.stringify(nextDeps), nowIso, childId);
      }

      // Step 2: Cycle-safe transitive BFS to re-queue dependency-cascade-failed tasks
      // ONLY when none of their updated dependencies is still failed or cancelled.
      // When a node transitions from failed -> queued, re-enqueue its downstream
      // dependents so diamond / rootTask nodes waiting on it are re-evaluated.
      const requeued = new Set<string>([recovery.id]);
      const queue: string[] = [...(dependentsByDepId.get(failed.id) ?? [])];
      let iterations = 0;
      const maxIterations = Math.max(16, planTasks.length * planTasks.length + 16);
      while (queue.length > 0 && iterations < maxIterations) {
        iterations += 1;
        const curId = queue.shift()!;
        if (curId === failed.id || requeued.has(curId)) continue;
        const cur = byId.get(curId);
        if (!cur) continue;
        if (statusMap.get(curId) === 'failed' && DEPENDENCY_FAILURE_RE.test(cur.lastError ?? '')) {
          const curDeps = depsMap.get(curId) ?? [];
          const hasFailedDep = curDeps.some((d) => {
            const st = statusMap.get(d);
            return st === 'failed' || st === 'cancelled';
          });
          if (!hasFailedDep) {
            statusMap.set(curId, 'queued');
            requeued.add(curId);
            requeueStmt.run(nowIso, curId);
            for (const nextId of dependentsByDepId.get(curId) ?? []) {
              if (!requeued.has(nextId)) queue.push(nextId);
            }
          }
        }
      }
    });
  }

  if (failed.planId) opts.evaluatePlanStatus(db, failed.planId);
  return recovery;
}
