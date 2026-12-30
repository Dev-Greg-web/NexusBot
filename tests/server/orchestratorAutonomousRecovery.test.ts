import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { resolveCandidates } from '../../modules/router/router.ts';
import { getFallbackHistory, recordFallback } from '../../modules/router/routerState.ts';
import { hasConfiguredModel, listRegistryEntries, matchAgentsForTask } from '../../modules/agents/agentRegistry.ts';
import { delegateToBot } from '../../modules/agents/botDelegation.ts';
import {
  buildWorkflowStatusReport,
  classifyFailureOutcome,
  createOrchestrationPlan,
  evaluatePlanStatus,
  recoverFailedChildTask,
} from '../../modules/orchestrator/orchestrationEngine.ts';
import { ensureSystemOrchestrator, ORCHESTRATOR_ID } from '../../modules/orchestrator/systemOrchestrator.ts';
import { buildDependencyContext } from '../../modules/tasks/taskWorkerContext.ts';

function setupDb() {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  const orch = ensureSystemOrchestrator(db);
  return {
    db,
    orch,
    agentRepo: new SqliteAgentRepository(db),
    taskRepo: new SqliteTaskRepository(db),
    msgRepo: new SqliteAgentMessageRepository(db),
  };
}

function makeBot(agentRepo: SqliteAgentRepository, opts: {
  id: string;
  name: string;
  capabilities?: string[];
  primary?: { provider: 'gemini' | 'openrouter'; modelId: string } | null;
  fallbacks?: Array<{ provider: 'gemini' | 'openrouter'; modelId: string }>;
  status?: 'Ready' | 'Paused';
}) {
  return agentRepo.create({
    id: opts.id,
    name: opts.name,
    description: `${opts.name} specialist`,
    category: 'Research',
    icon: 'star',
    color: 'azure',
    avatarColor: '#22d3ee',
    instructions: 'Complete assigned tasks accurately.',
    role: 'specialist',
    status: opts.status ?? 'Ready',
    capabilities: opts.capabilities ?? ['research', 'presentation'],
    tools: ['research', 'presentation'],
    permissions: { readMemory: true, writeMemory: false },
    aiConfig: {
      mode: 'manual',
      primary: opts.primary === undefined ? { provider: 'gemini', modelId: 'gemini-2.5-flash' } : opts.primary,
      fallbacks: opts.fallbacks ?? [],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.3, maxTokens: 2048 },
    },
  });
}

describe('Orchestrator Autonomous Recovery (Tests A–H)', () => {
  beforeEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });
  afterEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });

  it('Test A: detects missing primary model, uses manual fallback, and skips unconfigured agents', async () => {
    const { db, agentRepo, taskRepo } = setupDb();
    const noModelBot = makeBot(agentRepo, { id: 'bot-nomodel', name: 'NoModel', primary: null, fallbacks: [] });
    const backupBot = makeBot(agentRepo, { id: 'bot-backup', name: 'Backup', primary: { provider: 'openrouter', modelId: 'openrouter/free' } });

    expect(hasConfiguredModel(noModelBot)).toBe(false);
    expect(hasConfiguredModel(backupBot)).toBe(true);

    const entry = listRegistryEntries(db).find((e) => e.id === 'bot-nomodel')!;
    expect(entry.hasModel).toBe(false);
    expect(entry.unavailableReason).toMatch(/No primary or fallback model/i);

    // matchAgentsForTask with requireConfiguredModel must NOT select bot-nomodel
    const matches = matchAgentsForTask(db, {
      taskDescription: 'Create research presentation',
      requiredCapabilities: ['research'],
      requireConfiguredModel: true,
    });
    expect(matches.map((m) => m.entry.id)).not.toContain('bot-nomodel');
    expect(matches[0]?.entry.id).toBe('bot-backup');

    // Manual mode with empty primary but configured fallback resolves to the fallback model
    const candidates = await resolveCandidates({
      botId: 'test',
      botName: 'Test',
      mode: 'manual',
      primary: null,
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.3, maxTokens: 1024 },
      messages: [],
    }, 3);
    expect(candidates).toEqual([{ provider: 'openrouter', modelId: 'openrouter/free' }]);

    // Failed task assigned explicitly to bot-nomodel recovers to backupBot
    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Build deck',
      steps: [{ key: 's1', prompt: 'Research ChatGPT Dots', agentId: 'bot-nomodel', requiredCapabilities: ['research'] }],
    });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    expect(leased.task.id).toBe(childTasks[0].id);
    taskRepo.failRun(leased.task.id, leased.run.id, 'No primary or fallback model configured.', false, 0);
    const recovery = recoverFailedChildTask(db, leased.task.id);
    expect(recovery).not.toBeNull();
    expect(recovery?.agentId).toBe('bot-backup');
    expect(recovery?.payload?.recoveryOf).toBe(childTasks[0].id);
    expect(plan.id).toBeTruthy();
    db.close();
  });

  it('Test B: classifies empty output as NO_RESULT and triggers recovery instead of SUCCESS', () => {
    const { db, agentRepo, taskRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-empty', name: 'EmptyBot' });
    makeBot(agentRepo, { id: 'bot-alt', name: 'AltBot' });
    expect(classifyFailureOutcome('NO_RESULT: Agent finished without returning any usable output.')).toBe('NO_RESULT');

    const { childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Summarize',
      steps: [{ key: 's1', prompt: 'Research topic', agentId: 'bot-empty', requiredCapabilities: ['research'] }],
    });
    const depCtx = buildDependencyContext(taskRepo, agentRepo, { ...childTasks[0], dependsOn: [childTasks[0].id] });
    expect(depCtx).toContain('NO_RESULT');

    const leased = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leased.task.id, leased.run.id, 'NO_RESULT: empty output', false, 0);
    const recovery = recoverFailedChildTask(db, leased.task.id);
    expect(recovery).not.toBeNull();
    expect(recovery?.agentId).toBe('bot-alt');
    db.close();
  });

  it('Test C: recovers from controlled agent error while preserving recoveryHistory', () => {
    const { db, agentRepo, taskRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-a', name: 'BotA' });
    makeBot(agentRepo, { id: 'bot-b', name: 'BotB' });

    createOrchestrationPlan(db, {
      userPrompt: 'Analyze',
      steps: [{ key: 's1', prompt: 'Analyze market', agentId: 'bot-a', requiredCapabilities: ['research'] }],
    });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leased.task.id, leased.run.id, 'Simulated agent crash', false, 0);
    const recovery = recoverFailedChildTask(db, leased.task.id);
    expect(recovery?.agentId).toBe('bot-b');
    const history = recovery?.payload?.recoveryHistory as Array<{ error: string; outcome: string }>;
    expect(history).toHaveLength(1);
    expect(history[0].error).toContain('Simulated agent crash');
    expect(history[0].outcome).toBe('FAILED');
    db.close();
  });

  it('Test D: handles timeout & expired lease cleanly without duplicate recovery tasks', () => {
    const { db, agentRepo, taskRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-slow', name: 'SlowBot' });
    makeBot(agentRepo, { id: 'bot-fast', name: 'FastBot' });
    expect(classifyFailureOutcome('Request timed out (60s)')).toBe('TIMEOUT');

    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Run slow job',
      steps: [{ key: 's1', prompt: 'Research latency', agentId: 'bot-slow', requiredCapabilities: ['research'] }],
    });
    const t0 = Date.now();
    const leased = taskRepo.leaseNext('w1', 5_000, t0)!;
    const recoveredCount = taskRepo.recoverExpiredLeases(t0 + 10_000);
    expect(recoveredCount).toBe(1);
    const afterLease = taskRepo.getById(leased.task.id)!;
    expect(afterLease.lockedBy).toBeUndefined();
    expect(afterLease.status).toBe('queued');

    // Now fail as TIMEOUT and verify idempotency (second recover call returns null)
    const leased2 = taskRepo.leaseNext('w2', 5_000, t0 + 11_000)!;
    taskRepo.failRun(leased2.task.id, leased2.run.id, 'TTFT timed out (504)', false, 0);
    const rec1 = recoverFailedChildTask(db, childTasks[0].id);
    const rec2 = recoverFailedChildTask(db, childTasks[0].id);
    expect(rec1).not.toBeNull();
    expect(rec2).toBeNull();
    expect(taskRepo.listByPlan(plan.id).filter((t) => t.payload?.recoveryOf === childTasks[0].id)).toHaveLength(1);
    db.close();
  });

  it('Test E: propagates structured results via agent_messages and DAG dependencies', () => {
    const { db, agentRepo, taskRepo, msgRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-research', name: 'Researcher' });
    makeBot(agentRepo, { id: 'bot-writer', name: 'Writer' });

    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Research and write',
      steps: [
        { key: 'a', prompt: 'Gather facts', agentId: 'bot-research', requiredCapabilities: ['research'] },
        { key: 'b', prompt: 'Draft summary', agentId: 'bot-writer', dependsOnKeys: ['a'], requiredCapabilities: ['research'] },
      ],
    });
    const stepA = childTasks[0];
    const stepB = childTasks[1];
    const leasedA = taskRepo.leaseNext('w1', 30_000)!;
    expect(leasedA.task.id).toBe(stepA.id);
    taskRepo.completeRun(stepA.id, leasedA.run.id, '', 'gemini', 'gemini-2.5-flash');
    taskRepo.markVerified(stepA.id);
    msgRepo.sendMessage({
      fromAgentId: 'bot-research',
      toAgentId: ORCHESTRATOR_ID,
      messageType: 'result',
      content: 'FACT_TOKEN_ALPHA=42',
      taskId: stepA.id,
      correlationId: plan.id,
    });

    const ctxForB = buildDependencyContext(taskRepo, agentRepo, stepB, msgRepo);
    expect(ctxForB).toContain('FACT_TOKEN_ALPHA=42');
    expect(ctxForB).toContain('VERIFIED RESULT');
    db.close();
  });

  it('Test F: preserves original 503 error in Smart Router fallback history', () => {
    recordFallback({
      botId: ORCHESTRATOR_ID,
      botName: 'NEXUS Orchestrator',
      fromModel: 'gemini / gemini-2.5-flash',
      toModel: 'openrouter / openrouter/free',
      provider: 'openrouter',
      reason: 'HTTP 503 Service Unavailable',
      status: 'success',
    });
    const history = getFallbackHistory();
    expect(history.length).toBeGreaterThan(0);
    expect(history[0].fromModel).toContain('gemini-2.5-flash');
    expect(history[0].toModel).toContain('openrouter/free');
    expect(history[0].reason).toContain('503');
  });

  it('Test G: triggers orchestrator self-takeover when no specialist is available and builds accurate status report', () => {
    const { db, agentRepo, taskRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-paused', name: 'PausedBot', status: 'Paused' });

    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Execute solo',
      steps: [{ key: 's1', prompt: 'Do work', agentId: 'bot-paused', requiredCapabilities: ['research'] }],
    });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leased.task.id, leased.run.id, 'Agent is paused', false, 0);

    const takeover = recoverFailedChildTask(db, childTasks[0].id);
    expect(takeover).not.toBeNull();
    expect(takeover?.agentId).toBe(ORCHESTRATOR_ID);
    expect(takeover?.payload?.orchestratorTakeover).toBe(true);

    // Before takeover completes -> not COMPLETED
    const reportMid = buildWorkflowStatusReport(db, plan.id)!;
    expect(reportMid.status).not.toBe('COMPLETED');
    expect(reportMid.orchestratorTakeovers).toHaveLength(1);

    // Complete & verify takeover -> COMPLETED
    const leasedT = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.completeRun(leasedT.task.id, leasedT.run.id, 'Orchestrator completed the task.', 'gemini', 'gemini-2.5-flash');
    taskRepo.markVerified(leasedT.task.id);
    evaluatePlanStatus(db, plan.id);
    const reportDone = buildWorkflowStatusReport(db, plan.id)!;
    expect(reportDone.status).toBe('COMPLETED');
    expect(reportDone.fallbacksApplied).toHaveLength(1);
    db.close();
  });

  it('Test H: Emergency Stop blocks recovery and delegation and does not auto-resume', async () => {
    const { db, orch, agentRepo, taskRepo } = setupDb();
    makeBot(agentRepo, { id: 'bot-x', name: 'BotX' });
    const { childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Stopped job',
      steps: [{ key: 's1', prompt: 'Do task', agentId: 'bot-x', requiredCapabilities: ['research'] }],
    });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    taskRepo.failRun(leased.task.id, leased.run.id, 'Failed before stop', false, 0);

    killSwitch.activate('Test H Emergency Stop');
    expect(recoverFailedChildTask(db, childTasks[0].id)).toBeNull();
    const del = await delegateToBot({ db, fromBot: orch, targetIdentifier: 'bot-x', task: 'Should be blocked' });
    expect(del.status).toBe('error');
    expect(del.outcome).toBe('CANCELLED');
    killSwitch.release();
    db.close();
  });
});
