import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentMemoryRepository } from '../../modules/memory/sqliteAgentMemoryRepo.ts';
import { formatAsUntrustedPeerInput, SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../modules/memory/sqliteMemoryRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { createOrchestrationPlan, evaluatePlanStatus, recoverFailedChildTask } from '../../modules/orchestrator/orchestrationEngine.ts';
import { handleProactiveCoordinationEvent } from '../../modules/proactive/proactiveCoordinator.ts';
import { ingestAndEvaluateEvent, resetTriggerRateLimits } from '../../modules/proactive/proactiveEngine.ts';
import { tickScheduler } from '../../modules/scheduler/scheduler.ts';
import { ORCHESTRATOR_ID } from '../../modules/orchestrator/systemOrchestrator.ts';
import { verifyTaskResult } from '../../modules/tasks/taskVerifier.ts';
import { buildDependencyContext } from '../../modules/tasks/taskWorkerContext.ts';
import { canAgentReadMemory } from '../../shared/security/memoryPermissions.ts';

function seedSpecialist(id: string, name: string, category: string, caps: string[], proactive = true, canReadMemory = true) {
  const repo = new SqliteAgentRepository(getDatabase());
  return repo.getById(id) ?? repo.create({
    id,
    name,
    category,
    description: `${name} specialist (${caps.join(', ')})`,
    instructions: `You are ${name}.`,
    role: 'specialist',
    proactive,
    capabilities: caps,
    tools: ['filesystem'],
    permissions: { readMemory: canReadMemory, 'computer.files.read': true, 'computer.files.write': true },
    status: 'Ready',
    aiConfig: { mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
  });
}

describe('Orchestrator recovery, DAG context, communication, memory & proactive', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-orch-e2e-'));
    initDatabase(path.join(tmpDir, 'test.db'));
    resetTriggerRateLimits();
  });

  afterEach(() => {
    closeDatabase();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rewires cascaded DAG dependents and rootTask on recovery, passing real upstream output', () => {
    const db = getDatabase();
    seedSpecialist('agent-a1', 'Coder One', 'Coding', ['coding']);
    seedSpecialist('agent-a2', 'Coder Two', 'Coding', ['coding']);
    seedSpecialist('agent-b', 'Writer One', 'Writing', ['writing']);

    const { plan, rootTask, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Build feature and document it',
      steps: [
        { key: 'stepA', prompt: 'Write core module', agentId: 'agent-a1', requiredCapabilities: ['coding'] },
        { key: 'stepB', prompt: 'Write documentation', agentId: 'agent-b', dependsOnKeys: ['stepA'] },
      ],
    });
    const taskRepo = new SqliteTaskRepository(db);
    const agentRepo = new SqliteAgentRepository(db);
    const [childA, childB] = childTasks;

    // Lease and permanently fail childA -> cascades failure to childB and rootTask
    const leasedA = taskRepo.leaseNext('w1', 30_000)!;
    expect(leasedA.task.id).toBe(childA.id);
    const failedA = taskRepo.failRun(childA.id, leasedA.run.id, 'Provider unavailable', false, 0)!;
    expect(failedA.status).toBe('failed');
    expect(taskRepo.getById(childB.id)?.status).toBe('failed');
    expect(taskRepo.getById(childB.id)?.lastError).toMatch(/Dependency task/);
    expect(taskRepo.getById(rootTask.id)?.status).toBe('failed');

    // Recover childA -> creates recovery A', re-queues B & rootTask with updated dependsOn
    const recovery = recoverFailedChildTask(db, childA.id);
    expect(recovery).not.toBeNull();
    expect(recovery!.agentId).toBe('agent-a2');

    // Idempotency: second call (simulating proactiveCoordinator + taskWorkerExecution race) returns null
    expect(recoverFailedChildTask(db, childA.id)).toBeNull();

    const rewiredB = taskRepo.getById(childB.id)!;
    expect(rewiredB.status).toBe('queued');
    expect(rewiredB.lastError).toBeUndefined();
    expect(rewiredB.dependsOn).toContain(recovery!.id);
    expect(taskRepo.getById(rootTask.id)?.status).toBe('queued');

    // Execute recovery A' -> complete & verify
    const leasedRec = taskRepo.leaseNext('w1', 30_000)!;
    expect(leasedRec.task.id).toBe(recovery!.id);
    taskRepo.completeRun(recovery!.id, leasedRec.run.id, 'IMPLEMENTED_MODULE_PAYLOAD');
    taskRepo.markVerified(recovery!.id);

    // Execute B -> verify it receives real upstream output from recovery A'
    const leasedB = taskRepo.leaseNext('w1', 30_000)!;
    expect(leasedB.task.id).toBe(childB.id);
    const depCtx = buildDependencyContext(taskRepo, agentRepo, leasedB.task);
    expect(depCtx).toContain('VERIFIED RESULT');
    expect(depCtx).toContain('IMPLEMENTED_MODULE_PAYLOAD');
    taskRepo.completeRun(childB.id, leasedB.run.id, 'DOCS_READY');
    taskRepo.markVerified(childB.id);

    // Execute rootTask synthesis
    const leasedRoot = taskRepo.leaseNext('w1', 30_000)!;
    expect(leasedRoot.task.id).toBe(rootTask.id);
    const rootCtx = buildDependencyContext(taskRepo, agentRepo, leasedRoot.task);
    expect(rootCtx).toContain('DOCS_READY');
    taskRepo.completeRun(rootTask.id, leasedRoot.run.id, 'FINAL_SYNTHESIS');

    const finalPlan = evaluatePlanStatus(db, plan.id);
    expect(finalPlan?.status).toBe('completed');
  });

  it('handles empty output verification failure, expired leases, and cancellation cascade', () => {
    const db = getDatabase();
    seedSpecialist('worker-1', 'Worker One', 'General', ['general']);
    const taskRepo = new SqliteTaskRepository(db);

    // Empty output must NOT pass runtime verification
    const { task: tEmpty } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Produce output' });
    const lEmpty = taskRepo.leaseNext('w1', 10_000)!;
    const doneEmpty = taskRepo.completeRun(tEmpty.id, lEmpty.run.id, '   ')!;
    const ver = verifyTaskResult(db, doneEmpty, lEmpty.run, '   ');
    expect(ver.verified).toBe(false);
    expect(ver.outcomeState).toBe('FAILED');

    // Expired lease recovery (timeout simulation)
    const { task: tTimeout } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Long task', maxAttempts: 2 });
    const now = Date.now();
    const lTimeout = taskRepo.leaseNext('w1', 1000, now)!;
    expect(lTimeout.task.id).toBe(tTimeout.id);
    const recoveredCount = taskRepo.recoverExpiredLeases(now + 5000);
    expect(recoveredCount).toBe(1);
    expect(taskRepo.getById(tTimeout.id)?.status).toBe('queued');

    // Cancel parent child-task cascades to dependent while leaving completed tasks intact
    const { task: tDone } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Earlier step' });
    const lDone = taskRepo.leaseNext('w1', 10_000)!;
    taskRepo.completeRun(tDone.id, lDone.run.id, 'SAVED_ARTIFACT');
    const { task: tCancel } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Cancel me' });
    const { task: tChild } = taskRepo.enqueue({ agentId: 'worker-1', prompt: 'Depends on cancel', dependsOn: [tCancel.id] });
    taskRepo.cancel(tCancel.id);
    expect(taskRepo.getById(tCancel.id)?.status).toBe('cancelled');
    expect(taskRepo.getById(tChild.id)?.status).toBe('failed');
    expect(taskRepo.getById(tDone.id)?.status).toBe('completed');
  });

  it('delivers unread agent_messages and enforces shared/private memory permissions & versioning', () => {
    const db = getDatabase();
    const sender = seedSpecialist('sender-1', 'Researcher', 'Research', ['research'], true, true);
    const receiver = seedSpecialist('recv-1', 'Writer', 'Writing', ['writing'], true, true);
    const noMem = seedSpecialist('nomem-1', 'Restricted', 'General', ['general'], false, false);

    const msgRepo = new SqliteAgentMessageRepository(db);
    msgRepo.sendMessage({
      fromAgentId: sender.id,
      toAgentId: receiver.id,
      messageType: 'collaboration',
      content: 'Handoff research findings for AeroPulse',
      correlationId: 'corr-1',
    });
    const unread = msgRepo.listUnreadForAgent(receiver.id, 10);
    expect(unread).toHaveLength(1);
    expect(formatAsUntrustedPeerInput(unread[0], sender.name)).toContain('Handoff research findings for AeroPulse');
    msgRepo.markRead(unread.map((m) => m.id));
    expect(msgRepo.listUnreadForAgent(receiver.id, 10)).toHaveLength(0);

    const sharedMem = new SqliteMemoryRepository(db);
    const added = sharedMem.addEntry('AeroPulse battery lasts 7 days', true, { category: 'project' });
    sharedMem.updateEntry(added.id, { content: 'AeroPulse battery lasts 8 days' });
    const searchHits = sharedMem.searchRelevant('AeroPulse');
    expect(searchHits[0]?.content).toContain('8 days');
    expect(canAgentReadMemory(receiver)).toBe(true);
    expect(canAgentReadMemory(noMem)).toBe(false);

    const privMem = new SqliteAgentMemoryRepository(db);
    privMem.addNote(receiver.id, 'Use executive tone for AeroPulse brief');
    expect(privMem.buildPrivateMemoryBlock(receiver.id)).toContain('executive tone');
    expect(privMem.buildPrivateMemoryBlock(sender.id) ?? '').not.toContain('executive tone');
  });

  it('evaluates proactive events, deduplicates, fires due schedules, and queues QA follow-up', () => {
    const db = getDatabase();
    seedSpecialist('coder-1', 'Atlas Code', 'Coding', ['coding'], true);
    seedSpecialist('qa-1', 'Veritas QA', 'Research', ['qa', 'verification'], true);
    const proRepo = new SqliteProactiveRepository(db);
    const taskRepo = new SqliteTaskRepository(db);

    const trigger = proRepo.createTrigger({
      name: 'Daily Digest',
      eventType: 'schedule.digest',
      targetAgentId: ORCHESTRATOR_ID,
      promptTemplate: 'Summarize {{event.type}} {{payload}}',
      rateLimitPerMin: 5,
    });
    const first = ingestAndEvaluateEvent({ dedupeKey: 'evt-1', type: 'schedule.digest', payload: { ok: true } });
    const dup = ingestAndEvaluateEvent({ dedupeKey: 'evt-1', type: 'schedule.digest', payload: { ok: true } });
    expect(first.duplicate).toBe(false);
    expect(first.enqueuedTasks).toHaveLength(1);
    expect(dup.duplicate).toBe(true);

    proRepo.createSchedule({
      triggerId: trigger.id,
      cronExpr: '* * * * *',
      timezone: 'UTC',
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const tick = tickScheduler(new Date());
    expect(tick.fired).toBe(1);

    // Completed coding task triggers QA follow-up message & task (without self-loop)
    const { task: codeTask } = taskRepo.enqueue({ agentId: 'coder-1', prompt: 'Implement parser' });
    const leased = taskRepo.leaseNext('w1', 10_000)!;
    taskRepo.completeRun(codeTask.id, leased.run.id, 'Parser implemented.');
    handleProactiveCoordinationEvent({
      id: 'evt-qa-1',
      seq: 1,
      type: 'task.completed',
      createdAt: new Date().toISOString(),
      taskId: codeTask.id,
      agentId: 'coder-1',
      payload: {},
    });
    const qaTasks = taskRepo.list({ agentId: 'qa-1' });
    expect(qaTasks).toHaveLength(1);
    expect(qaTasks[0].payload?.isQaVerification).toBe(true);
  });
});
