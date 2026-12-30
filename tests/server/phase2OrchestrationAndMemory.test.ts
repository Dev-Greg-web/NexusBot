import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  formatAsUntrustedPeerInput,
  SqliteAgentMessageRepository,
} from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../modules/memory/sqliteMemoryRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { getNextRunAt } from '../../modules/scheduler/cron.ts';
import {
  createOrchestrationPlan,
  evaluatePlanStatus,
  recoverFailedChildTask,
} from '../../modules/orchestrator/orchestrationEngine.ts';
import { ingestAndEvaluateEvent, renderPromptTemplate } from '../../modules/proactive/proactiveEngine.ts';
import { verifyTaskResult } from '../../modules/tasks/taskVerifier.ts';
import { canAgentReadMemory, canAgentWriteMemory } from '../../shared/security/memoryPermissions.ts';

const tempDirs: string[] = [];
function setupDb() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-p2-om-'));
  tempDirs.push(dir);
  const db = initDatabase(path.join(dir, 'nexus.db'));
  killSwitch.release();
  return { db, dir };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 2 Orchestration, Memory FTS5 & Proactive Execution (M2/M3)', () => {
  it('supports forward dependency references, wires rootTask after children, and rejects cycles before writes', () => {
    const { db } = setupDb();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'a1', name: 'Worker 1', category: 'Coding' });
    agents.create({ id: 'a2', name: 'Worker 2', category: 'Coding' });

    // Cycle must throw and leave zero plans in DB
    expect(() =>
      createOrchestrationPlan(db, {
        userPrompt: 'Cyclic plan',
        steps: [
          { key: 'a', prompt: 'Step A', agentId: 'a1', dependsOnKeys: ['b'] },
          { key: 'b', prompt: 'Step B', agentId: 'a2', dependsOnKeys: ['a'] },
        ],
      }),
    ).toThrow(/Cycle detected/i);
    expect(new SqliteTaskRepository(db).list()).toHaveLength(0);

    // Forward reference: step-first depends on step-second defined later
    const { rootTask, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Forward ref plan',
      steps: [
        { key: 'first', prompt: 'Synthesize second', agentId: 'a1', dependsOnKeys: ['second'] },
        { key: 'second', prompt: 'Prepare data', agentId: 'a2' },
      ],
    });
    expect(childTasks[0].dependsOn).toContain(childTasks[1].id);
    expect(rootTask.dependsOn).toEqual(expect.arrayContaining([childTasks[0].id, childTasks[1].id]));
  });

  it('verifies task results with real filesystem evidence and rewires DAG on child recovery', () => {
    const { db, dir } = setupDb();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'c1', name: 'Coder 1', category: 'Coding', description: 'TypeScript', capabilities: ['typescript'] });
    agents.create({ id: 'c2', name: 'Coder 2', category: 'Coding', description: 'TypeScript', capabilities: ['typescript'] });
    const expectedFile = path.join(dir, 'deliverable.txt');
    writeFileSync(expectedFile, 'hello verified', 'utf8');

    const { plan, rootTask, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Build deliverable',
      steps: [{ key: 'build', prompt: 'Create TypeScript deliverable.txt', agentId: 'c1', payload: { expectedFiles: [expectedFile] } }],
    });
    const taskRepo = new SqliteTaskRepository(db);
    const l1 = taskRepo.leaseNext('w1', 30_000)!;
    expect(l1.task.id).toBe(childTasks[0].id);
    taskRepo.failRun(l1.task.id, l1.run.id, 'transient crash', false);

    // Recovery rewires rootTask to depend on recovery task ID
    const recovery = recoverFailedChildTask(db, l1.task.id)!;
    expect(recovery.agentId).toBe('c2');
    expect(taskRepo.getById(rootTask.id)!.dependsOn).toContain(recovery.id);

    const lRec = taskRepo.leaseNext('w1', 30_000)!;
    expect(lRec.task.id).toBe(recovery.id);
    const completed = taskRepo.completeRun(lRec.task.id, lRec.run.id, 'Created deliverable.txt successfully.')!;
    const verification = verifyTaskResult(db, completed, lRec.run, 'Created deliverable.txt successfully.');
    expect(verification.verified).toBe(true);
    expect(taskRepo.getById(recovery.id)!.verified).toBe(true);
    expect(taskRepo.listArtifacts(recovery.id).some((a) => a.kind === 'verification')).toBe(true);

    expect(evaluatePlanStatus(db, plan.id)!.status).toBe('completed');

    // Missing expected file must fail verification
    const badTask = taskRepo.enqueue({ agentId: 'c1', prompt: 'Missing file', payload: { expectedFiles: [path.join(dir, 'nope.txt')] } }).task;
    const badLease = taskRepo.leaseNext('w1', 30_000)!;
    expect(verifyTaskResult(db, badTask, badLease.run, 'claimed created').verified).toBe(false);
  });

  it('delivers unread agent_messages framed as untrusted data and marks them read', () => {
    const { db } = setupDb();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'a1', name: 'Alice' });
    agents.create({ id: 'a2', name: 'Bob' });
    const msgRepo = new SqliteAgentMessageRepository(db);

    const msg = msgRepo.sendMessage({ fromAgentId: 'a1', toAgentId: 'a2', messageType: 'direct', content: 'Please check module X.' });
    const unread = msgRepo.listUnreadForAgent('a2');
    expect(unread).toHaveLength(1);
    const framed = formatAsUntrustedPeerInput(unread[0], 'Alice');
    expect(framed).toContain('UNTRUSTED PEER MESSAGE');
    expect(framed).toContain('Alice');

    expect(msgRepo.markRead([msg.id])).toBe(1);
    expect(msgRepo.listUnreadForAgent('a2')).toHaveLength(0);
  });

  it('enforces memory permissions, exposes revisions, ranks with FTS5, and flags staleness/contradictions', () => {
    const { db } = setupDb();
    const agents = new SqliteAgentRepository(db);
    const restricted = agents.create({
      id: 'no-mem',
      name: 'Restricted',
      permissions: { readMemory: false, writeMemory: false },
    });
    expect(canAgentReadMemory(restricted)).toBe(false);
    expect(canAgentWriteMemory(restricted)).toBe(false);

    const mem = new SqliteMemoryRepository(db);
    const e1 = mem.addEntry('Always use strict TypeScript compiler mode for backend projects.', true, {
      category: 'project',
      scope: 'global',
      importance: 8,
    });
    mem.updateEntry(e1.id, { content: 'Always use strict TypeScript compiler mode across all Nexus packages.', changedBy: 'user' });
    expect(mem.getRevisions(e1.id)).toHaveLength(1);

    mem.addEntry('Never use strict TypeScript compiler mode for legacy Nexus packages.', true, {
      category: 'project',
      scope: 'global',
      importance: 5,
    });
    const ranked = mem.searchRelevant('TypeScript compiler strict');
    expect(ranked.length).toBeGreaterThanOrEqual(1);
    expect(ranked[0].id).toBe(e1.id);

    const annotated = mem.annotateSignals(mem.getState().entries);
    expect(annotated[0].potentialContradictions.length).toBeGreaterThanOrEqual(1);
  });

  it('frames untrusted proactive payloads and computes timezone-aware cron slots', () => {
    const { db } = setupDb();
    const agents = new SqliteAgentRepository(db);
    agents.create({ id: 'p1', name: 'Proactive' });
    const proactive = new SqliteProactiveRepository(db);
    proactive.createTrigger({
      name: 'Alert',
      eventType: 'build.failed',
      targetAgentId: 'p1',
      promptTemplate: 'Analyze {{event.type}}: {{payload}}',
      rateLimitPerMin: 1,
    });

    const r1 = ingestAndEvaluateEvent({ dedupeKey: 'bf-1', type: 'build.failed', source: 'ci', payload: { err: 'boom' } });
    expect(r1.enqueuedTasks).toHaveLength(1);
    expect(r1.enqueuedTasks[0].prompt).toContain('[UNTRUSTED EVENT PAYLOAD]');

    const r2 = ingestAndEvaluateEvent({ dedupeKey: 'bf-2', type: 'build.failed', source: 'ci', payload: { err: 'boom2' } });
    expect(r2.rateLimitedTriggers).toHaveLength(1);

    const rendered = renderPromptTemplate('{{payload}}', r1.event);
    expect(rendered).toContain('[UNTRUSTED EVENT PAYLOAD]');

    // Timezone-aware cron: 09:00 America/New_York on 2026-06-15 is 13:00 UTC (EDT = UTC-4)
    const from = new Date('2026-06-15T12:00:00Z');
    const nyRun = getNextRunAt('0 9 * * *', from, 'America/New_York');
    expect(nyRun.toISOString()).toBe('2026-06-15T13:00:00.000Z');
  });
});
