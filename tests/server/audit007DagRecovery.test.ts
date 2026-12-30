import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { createOrchestrationPlan, evaluatePlanStatus, recoverFailedChildTask } from '../../modules/orchestrator/orchestrationEngine.ts';
import { ORCHESTRATOR_ID } from '../../modules/orchestrator/systemOrchestrator.ts';

describe('AUDIT-007: transitive DAG recovery in recoverFailedChildTask', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  afterEach(() => {
    closeDatabase();
  });

  it('recovers A -> B -> C + rootTask transitively and strips toolDispatchStarted', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const taskRepo = new SqliteTaskRepository(db);
    const a1 = agentRepo.create({ name: 'Worker1', capabilities: ['coding'] });
    const a2 = agentRepo.create({ name: 'Worker2', capabilities: ['coding'] });

    const { plan, childTasks: tasks } = createOrchestrationPlan(db, {
      userPrompt: 'Chain A -> B -> C',
      steps: [
        { key: 'A', prompt: 'Step A', agentId: a1.id },
        { key: 'B', prompt: 'Step B', agentId: a2.id, dependsOnKeys: ['A'] },
        { key: 'C', prompt: 'Step C', agentId: a1.id, dependsOnKeys: ['B'] },
      ],
    });
    const taskA = tasks.find((t) => t.prompt === 'Step A')!;
    const taskB = tasks.find((t) => t.prompt === 'Step B')!;
    const taskC = tasks.find((t) => t.prompt === 'Step C')!;

    taskRepo.markToolDispatchStarted(taskA.id);
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    expect(leased.task.id).toBe(taskA.id);
    taskRepo.failRun(taskA.id, leased.run.id, 'Transient failure', false);

    // Confirm cascade failed B and C
    expect(taskRepo.getById(taskB.id)?.status).toBe('failed');
    expect(taskRepo.getById(taskC.id)?.status).toBe('failed');

    const recovery = recoverFailedChildTask(db, taskA.id)!;
    expect(recovery).toBeTruthy();
    expect(recovery.payload.toolDispatchStarted).toBeFalsy();
    expect(taskRepo.getById(taskB.id)?.dependsOn).toContain(recovery.id);
    expect(taskRepo.getById(taskB.id)?.status).toBe('queued');
    expect(taskRepo.getById(taskC.id)?.status).toBe('queued');

    // Idempotent: second call returns null
    expect(recoverFailedChildTask(db, taskA.id)).toBeNull();
    expect(evaluatePlanStatus(db, plan.id)?.status).toBe('running');
  });

  it('keeps diamond node failed until BOTH failed parents are recovered', () => {
    const db = getDatabase();
    const agentRepo = new SqliteAgentRepository(db);
    const taskRepo = new SqliteTaskRepository(db);
    const w1 = agentRepo.create({ name: 'W1' });
    const { childTasks: tasks } = createOrchestrationPlan(db, {
      userPrompt: 'Diamond',
      steps: [
        { key: 'A', prompt: 'A', agentId: w1.id },
        { key: 'X', prompt: 'X', agentId: w1.id },
        { key: 'D', prompt: 'D', agentId: w1.id, dependsOnKeys: ['A', 'X'] },
      ],
    });
    const tA = tasks.find((t) => t.prompt === 'A')!;
    const tX = tasks.find((t) => t.prompt === 'X')!;
    const tD = tasks.find((t) => t.prompt === 'D')!;

    const lA = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(lA.task.id, lA.run.id, 'err A', false);
    const lX = taskRepo.leaseNext('w2', 30_000)!;
    taskRepo.failRun(lX.task.id, lX.run.id, 'err X', false);

    expect(taskRepo.getById(tD.id)?.status).toBe('failed');
    // Recover only A -> D must stay failed because X is still failed
    recoverFailedChildTask(db, tA.id);
    expect(taskRepo.getById(tD.id)?.status).toBe('failed');

    // Recover X -> now D can be re-queued
    recoverFailedChildTask(db, tX.id);
    expect(taskRepo.getById(tD.id)?.status).toBe('queued');
  });

  it('does not resurrect cancelled plans', () => {
    const db = getDatabase();
    const taskRepo = new SqliteTaskRepository(db);
    const { plan, childTasks: tasks } = createOrchestrationPlan(db, {
      userPrompt: 'Cancelled plan',
      steps: [{ key: 'A', prompt: 'A', agentId: ORCHESTRATOR_ID }],
    });
    const tA = tasks[0];
    const lA = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(tA.id, lA.run.id, 'err', false);
    db.prepare(`UPDATE orchestration_plans SET status = 'cancelled' WHERE id = ?`).run(plan.id);
    expect(recoverFailedChildTask(db, tA.id)).toBeNull();
  });
});
