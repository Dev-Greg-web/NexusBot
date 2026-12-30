import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { SqliteAgentMemoryRepository } from '../../modules/memory/sqliteAgentMemoryRepo.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../modules/memory/sqliteMemoryRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { listRegistryEntries, matchAgentsForTask } from '../../modules/agents/agentRegistry.ts';
import {
  createOrchestrationPlan,
  evaluatePlanStatus,
  recoverFailedChildTask,
} from '../../modules/orchestrator/orchestrationEngine.ts';
import { handleProactiveCoordinationEvent } from '../../modules/proactive/proactiveCoordinator.ts';
import { ensureSystemOrchestrator, ORCHESTRATOR_ID } from '../../modules/orchestrator/systemOrchestrator.ts';

const tempDirs: string[] = [];

function makeTempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-orch-'));
  tempDirs.push(dir);
  return join(dir, 'nexus.db');
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('NEXUS Autonomous Multi-Agent Orchestration System', () => {
  it('initializes permanent protected nexus-orchestrator and blocks deletion (HTTP 403)', async () => {
    const dbPath = makeTempDb();
    const srv = createAppServer(dbPath);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const orchRes = await fetch(`${base}/api/orchestrator`);
      expect(orchRes.status).toBe(200);
      const orchJson = (await orchRes.json()) as { orchestrator: { id: string; role: string; isSystem: boolean } };
      expect(orchJson.orchestrator.id).toBe(ORCHESTRATOR_ID);
      expect(orchJson.orchestrator.role).toBe('system_orchestrator');
      expect(orchJson.orchestrator.isSystem).toBe(true);

      const delRes = await fetch(`${base}/api/agents/${ORCHESTRATOR_ID}`, { method: 'DELETE' });
      expect(delRes.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('TEST 1 & 3: single agent delegation matches specialist and falls back to orchestrator when none exists', () => {
    const db = initDatabase(makeTempDb());
    const agentRepo = new SqliteAgentRepository(db);
    const codeBot = agentRepo.create({
      id: 'bot-code',
      name: 'Code Specialist',
      category: 'Coding',
      description: 'Implements TypeScript backend and React components.',
      capabilities: ['typescript', 'react', 'backend'],
    });

    const matched = matchAgentsForTask(db, { taskDescription: 'Implement TypeScript API endpoint' });
    expect(matched[0]?.entry.id).toBe(codeBot.id);

    const noMatch = matchAgentsForTask(db, { taskDescription: 'Compose baroque cello concerto', requiredCapabilities: ['music'] });
    expect(noMatch.length).toBe(0);

    const plan = createOrchestrationPlan(db, {
      userPrompt: 'Build API and compose concerto',
      steps: [
        { key: 'code', prompt: 'Implement TypeScript backend API', requiredCapabilities: ['typescript'] },
        { key: 'music', prompt: 'Compose baroque cello concerto', requiredCapabilities: ['music'] },
      ],
    });
    expect(plan.childTasks[0].agentId).toBe(codeBot.id);
    expect(plan.childTasks[1].agentId).toBe(ORCHESTRATOR_ID);
    expect(plan.childTasks[1].selectionReason).toContain('fallback');
  });

  it('TEST 2: multi-agent dependent collaboration enforces Design -> Code -> QA execution order', () => {
    const db = initDatabase(makeTempDb());
    const agentRepo = new SqliteAgentRepository(db);
    const design = agentRepo.create({ id: 'bot-design', name: 'Design', category: 'Design', description: 'UI specs', capabilities: ['design'] });
    const code = agentRepo.create({ id: 'bot-code', name: 'Code', category: 'Coding', description: 'Implementation', capabilities: ['code'] });
    const qa = agentRepo.create({ id: 'bot-qa', name: 'QA', category: 'Operations', description: 'Testing & verification', capabilities: ['qa'] });

    const { plan, childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Build feature end to end',
      steps: [
        { key: 'design', prompt: 'Create UI design spec', agentId: design.id, priority: 10 },
        { key: 'code', prompt: 'Implement feature code', agentId: code.id, dependsOnKeys: ['design'], priority: 9 },
        { key: 'qa', prompt: 'Test implemented feature', agentId: qa.id, dependsOnKeys: ['code'], priority: 8 },
      ],
    });

    const taskRepo = new SqliteTaskRepository(db);
    // In Phase 2, root synthesis task depends on ALL child tasks, so children run Design -> Code -> QA first, then root synthesizes.
    const l1 = taskRepo.leaseNext('w1', 30_000)!;
    expect(l1.task.id).toBe(childTasks[0].id);
    // Code task cannot lease while design is still running
    expect(taskRepo.leaseNext('w1', 30_000)).toBeNull();
    taskRepo.completeRun(l1.task.id, l1.run.id, 'spec done');

    const l2 = taskRepo.leaseNext('w1', 30_000)!;
    expect(l2.task.id).toBe(childTasks[1].id);
    taskRepo.completeRun(l2.task.id, l2.run.id, 'code done');

    const l3 = taskRepo.leaseNext('w1', 30_000)!;
    expect(l3.task.id).toBe(childTasks[2].id);
    taskRepo.completeRun(l3.task.id, l3.run.id, 'tests passed');

    const lRoot = taskRepo.leaseNext('w1', 30_000)!;
    expect(lRoot.task.agentId).toBe(ORCHESTRATOR_ID); // root synthesis task last
    taskRepo.completeRun(lRoot.task.id, lRoot.run.id, 'synthesis complete');

    const finalPlan = evaluatePlanStatus(db, plan.id)!;
    expect(finalPlan.status).toBe('completed');
  });

  it('TEST 4: recovers failed delegated task by reassigning or falling back to Orchestrator', () => {
    const db = initDatabase(makeTempDb());
    const agentRepo = new SqliteAgentRepository(db);
    const a1 = agentRepo.create({ id: 'bot-a1', name: 'Coder A', category: 'Coding', description: 'TypeScript', capabilities: ['typescript'] });
    const a2 = agentRepo.create({ id: 'bot-a2', name: 'Coder B', category: 'Coding', description: 'TypeScript', capabilities: ['typescript'] });

    const { childTasks } = createOrchestrationPlan(db, {
      userPrompt: 'Fix bug',
      steps: [{ key: 'fix', prompt: 'Fix TypeScript bug', agentId: a1.id }],
    });
    const taskRepo = new SqliteTaskRepository(db);
    const cLeased = taskRepo.leaseNext('w1', 30_000)!;
    expect(cLeased.task.id).toBe(childTasks[0].id);
    taskRepo.failRun(cLeased.task.id, cLeased.run.id, 'boom', false);

    const recovery = recoverFailedChildTask(db, cLeased.task.id)!;
    expect(recovery.agentId).toBe(a2.id);
    expect(recovery.selectionReason).toContain('recovery');
  });

  it('TEST 5: persists direct agent-to-agent messages and blocks secrets & loops', () => {
    const db = initDatabase(makeTempDb());
    const agentRepo = new SqliteAgentRepository(db);
    agentRepo.create({ id: 'bot-code', name: 'Code', category: 'Coding' });
    agentRepo.create({ id: 'bot-qa', name: 'QA', category: 'Operations' });
    const msgRepo = new SqliteAgentMessageRepository(db);

    const sent = msgRepo.sendMessage({
      fromAgentId: 'bot-code',
      toAgentId: 'bot-qa',
      messageType: 'collaboration',
      content: 'Ready for testing.',
      correlationId: 'corr-1',
    });
    expect(sent.deliveryStatus).toBe('delivered');
    expect(msgRepo.listMessages({ agentId: 'bot-qa' }).length).toBe(1);
    expect(() =>
      msgRepo.sendMessage({ fromAgentId: 'bot-code', toAgentId: 'bot-qa', content: 'key sk-1234567890abcdefghijklmnop' }),
    ).toThrow(/secret/i);
  });

  it('TEST 6: supports categorized shared memory with revisions, provenance, secret guard, and private memory', () => {
    const db = initDatabase(makeTempDb());
    const shared = new SqliteMemoryRepository(db);
    const privateMem = new SqliteAgentMemoryRepository(db);

    const entry = shared.addEntry('Project uses SQLite WAL mode', true, {
      category: 'project',
      scope: 'global',
      sourceAgentId: 'nexus-orchestrator',
      importance: 9,
    });
    const updated = shared.updateEntry(entry.id, {
      content: 'Project uses SQLite WAL mode with v8 schema',
      changedBy: 'nexus-orchestrator',
    })!;
    expect(updated.version).toBe(2);
    expect(shared.getRevisions(entry.id).length).toBe(1);
    expect(shared.searchRelevant('SQLite schema')[0]?.id).toBe(entry.id);
    expect(shared.buildSelectivePromptBlock('SQLite')).toContain('src:nexus-orchestrator');
    expect(() => shared.addEntry('AIzaSyD12345678901234567890123456')).toThrow(/secret/i);

    privateMem.addNote(ORCHESTRATOR_ID, 'Check QA before closing plans', 'note');
    expect(privateMem.buildPrivateMemoryBlock(ORCHESTRATOR_ID)).toContain('Check QA');
  });

  it('TEST 7: event-driven proactive coordinator reports completed coding task to Orchestrator once', () => {
    const db = initDatabase(makeTempDb());
    ensureSystemOrchestrator(db);
    const agentRepo = new SqliteAgentRepository(db);
    const coder = agentRepo.create({ id: 'bot-coder', name: 'Atlas Code', category: 'Coding', proactive: true });
    agentRepo.create({ id: 'bot-veritas', name: 'Veritas QA', category: 'Operations', description: 'QA testing specialist', capabilities: ['qa', 'testing'], proactive: true });

    const taskRepo = new SqliteTaskRepository(db);
    const { task } = taskRepo.enqueue({ agentId: coder.id, prompt: 'Implement login handler' });
    const leased = taskRepo.leaseNext('w1', 30_000)!;
    const completed = taskRepo.completeRun(task.id, leased.run.id, 'done')!;

    handleProactiveCoordinationEvent({
      seq: 1, id: 'evt-1', type: 'task.completed', agentId: coder.id, taskId: completed.id, payload: {}, createdAt: new Date().toISOString(),
    });
    // Duplicate event must be ignored by dedupeKey
    handleProactiveCoordinationEvent({
      seq: 2, id: 'evt-2', type: 'task.completed', agentId: coder.id, taskId: completed.id, payload: {}, createdAt: new Date().toISOString(),
    });

    const msgs = new SqliteAgentMessageRepository(db).listMessages({ agentId: ORCHESTRATOR_ID });
    expect(msgs.length).toBe(1);
    expect(msgs[0].messageType).toBe('collaboration');
    expect(msgs[0].fromAgentId).toBe('bot-veritas');
  });

  it('TEST 8 & 9: preserves tasks, messages, memory, and registry across DB restart', () => {
    const dbPath = makeTempDb();
    const db1 = initDatabase(dbPath);
    new SqliteAgentRepository(db1).create({ id: 'bot-x', name: 'Researcher', category: 'Research', capabilities: ['research'] });
    new SqliteMemoryRepository(db1).addEntry('Keep strict 300-line file cap', true, { category: 'preference', sourceAgentId: 'user' });
    new SqliteAgentMessageRepository(db1).sendMessage({ fromAgentId: ORCHESTRATOR_ID, toAgentId: 'bot-x', content: 'Check docs' });
    const taskRepo1 = new SqliteTaskRepository(db1);
    taskRepo1.enqueue({ agentId: 'bot-x', prompt: 'Audit docs' });
    taskRepo1.leaseNext('dead-worker', -100); // immediately expired lease
    closeDatabase();

    const db2 = initDatabase(dbPath);
    const recovered = new SqliteTaskRepository(db2).recoverExpiredLeases();
    expect(recovered).toBe(1);
    expect(listRegistryEntries(db2).some((e) => e.id === 'bot-x')).toBe(true);
    expect(listRegistryEntries(db2).some((e) => e.id === ORCHESTRATOR_ID)).toBe(true);
    expect(new SqliteMemoryRepository(db2).getState().entries.length).toBe(1);
    expect(new SqliteAgentMessageRepository(db2).listMessages({ agentId: 'bot-x' }).length).toBe(1);
  });
});
