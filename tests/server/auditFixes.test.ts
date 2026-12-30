import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { getDefaultApprovedDirs, validateApprovedPath } from '../../modules/computer-use/localFileService.ts';
import { executeLocalShellTool } from '../../modules/computer-use/localShellService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../../modules/memory/sqliteMemoryRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { ingestAndEvaluateEvent } from '../../modules/proactive/proactiveEngine.ts';
import { isAuthorizedCompanionRequest } from '../../shared/security/companionAuth.ts';

function makeTempDb(): { dir: string; dbPath: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-audit-test-'));
  return { dir, dbPath: path.join(dir, 'test.db') };
}

function fakeReq(headers: Record<string, string>, remoteAddress = '127.0.0.1'): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

describe('NEXUS Audit Fixes — Security, Emergency Stop & DAG Reliability', () => {
  let tmpDir = '';
  let dbPath = '';
  let baseUrl = '';
  let server: ReturnType<typeof createAppServer> | null = null;

  beforeAll(async () => {
    const tmp = makeTempDb();
    tmpDir = tmp.dir;
    dbPath = tmp.dbPath;
    server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    computerUseService.resetEmergencyStop();
  });

  afterAll(async () => {
    computerUseService.resetEmergencyStop();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    closeDatabase();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks cross-origin and cross-site state-changing HTTP requests while allowing loopback', async () => {
    const crossOrigin = await fetch(`${baseUrl}/api/computer-use/emergency-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.example' },
      body: '{}',
    });
    expect(crossOrigin.status).toBe(403);

    const crossSite = await fetch(`${baseUrl}/api/computer-use/emergency-reset`, {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: '{}',
    });
    expect(crossSite.status).toBe(403);

    const localOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(localOrigin.status).toBe(200);
  });

  it('rejects non-loopback Origin on companionAuth without falling through to remoteAddress', () => {
    const tokenPath = path.join(tmpDir, `tok-${randomBytes(4).toString('hex')}.token`);
    expect(isAuthorizedCompanionRequest(fakeReq({ origin: 'https://evil.example' }), tokenPath)).toBe(false);
    expect(isAuthorizedCompanionRequest(fakeReq({ origin: 'http://127.0.0.1:5173' }), tokenPath)).toBe(false);
    expect(isAuthorizedCompanionRequest(fakeReq({}), tokenPath)).toBe(true);
  });

  it('protects /api/dock/settings from cross-origin requests', async () => {
    const res = await fetch(`${baseUrl}/api/dock/settings`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
  });

  it('returns HTTP 423 for screenshots and tool execution while Emergency Stop is active', async () => {
    killSwitch.activate('Audit test lock');
    const shotRes = await fetch(`${baseUrl}/api/computer-use/screenshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(shotRes.status).toBe(423);

    const execRes = await fetch(`${baseUrl}/api/computer-use/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: 'nexus-orchestrator',
        toolName: 'fs_list_dir',
        args: { path: process.cwd() },
        userApproved: true,
      }),
    });
    expect(execRes.status).toBe(423);
  });

  it('blocks access to nexus.db, .env, and NTFS Alternate Data Streams in localFileService', () => {
    const approved = getDefaultApprovedDirs();
    expect(() =>
      validateApprovedPath(path.join(process.cwd(), 'data', 'nexus.db'), approved),
    ).toThrow(/protected/i);
    expect(() =>
      validateApprovedPath(path.join(process.cwd(), '.env.local'), approved),
    ).toThrow(/protected/i);
    expect(() =>
      validateApprovedPath(`${path.join(process.cwd(), '.nexus-master.key')}::$DATA`, approved),
    ).toThrow(/Alternate Data Streams/i);
  });

  it('blocks encoded commands and direct secret file reads in localShellService', async () => {
    const approved = getDefaultApprovedDirs();
    const enc = await executeLocalShellTool(
      'shell_exec',
      { command: 'powershell -EncodedCommand ZQBjAGgAbwAgADEA' },
      { approvedDirs: approved },
    );
    expect(enc.ok).toBe(false);
    expect(enc.status).toBe('blocked');

    const secretRead = await executeLocalShellTool(
      'shell_exec',
      { command: 'Get-Content .nexus-master.key' },
      { approvedDirs: approved },
    );
    expect(secretRead.ok).toBe(false);
    expect(secretRead.status).toBe('blocked');
  });

  it('cascades DAG failures/cancellations, preserves partial output, and stops expired-lease loops', () => {
    const db = initDatabase(dbPath);
    const agentRepo = new SqliteAgentRepository(db);
    const taskRepo = new SqliteTaskRepository(db);
    const agent = agentRepo.create({
      id: 'dag-test-agent',
      name: 'DAG Tester',
      description: 'Test agent',
      category: 'Testing',
      icon: 'star',
      color: 'emerald',
      instructions: '',
      status: 'Ready',
    });

    // 1. Upstream failure cascades to downstream queued task
    const parent = taskRepo.enqueue({ agentId: agent.id, prompt: 'Parent step', maxAttempts: 1 }).task;
    const child = taskRepo.enqueue({ agentId: agent.id, prompt: 'Child step', dependsOn: [parent.id] }).task;
    const leased = taskRepo.leaseNext('worker-test', 60_000)!;
    expect(leased.task.id).toBe(parent.id);
    taskRepo.failRun(parent.id, leased.run.id, 'Truncated output', false, 0, 'PARTIAL_OUTPUT_ABC');

    const runs = taskRepo.listRuns(parent.id);
    expect(runs[0]?.outputText).toBe('PARTIAL_OUTPUT_ABC');
    const updatedChild = taskRepo.getById(child.id)!;
    expect(updatedChild.status).toBe('failed');
    expect(updatedChild.lastError).toContain(parent.id);

    // 2. Upstream cancel cascades to downstream queued task
    const p2 = taskRepo.enqueue({ agentId: agent.id, prompt: 'Parent cancel' }).task;
    const c2 = taskRepo.enqueue({ agentId: agent.id, prompt: 'Child of cancel', dependsOn: [p2.id] }).task;
    taskRepo.cancel(p2.id);
    expect(taskRepo.getById(c2.id)?.status).toBe('failed');

    // 3. Expired lease at maxAttempts marks task failed instead of re-queueing forever
    const nowMs = Date.now();
    const p3 = taskRepo.enqueue({ agentId: agent.id, prompt: 'Poison task', maxAttempts: 1, availableAt: nowMs }).task;
    const leased3 = taskRepo.leaseNext('worker-test', 1000, nowMs)!;
    expect(leased3.task.id).toBe(p3.id);
    const recovered = taskRepo.recoverExpiredLeases(nowMs + 5000);
    expect(recovered).toBe(1);
    expect(taskRepo.getById(p3.id)?.status).toBe('failed');
  });

  it('supports cross-agent shared memory retrieval and deduplicated proactive event triggers', () => {
    const db = initDatabase(dbPath);
    const agentRepo = new SqliteAgentRepository(db);
    const memRepo = new SqliteMemoryRepository(db);
    const proactiveRepo = new SqliteProactiveRepository(db);
    const taskRepo = new SqliteTaskRepository(db);

    const a1 = agentRepo.create({ id: 'mem-a1', name: 'Agent One', description: '', category: 'Research', icon: 'star', color: 'emerald', instructions: '', status: 'Ready' });
    agentRepo.create({ id: 'mem-a2', name: 'Agent Two', description: '', category: 'QA', icon: 'star', color: 'cobalt', instructions: '', status: 'Ready' });

    memRepo.addEntry('The staging database uses SQLite WAL mode with port 8787.', true, {
      sourceAgentId: a1.id,
      category: 'project',
      scope: 'global',
      importance: 5,
    });
    const relevant = memRepo.searchRelevant('SQLite WAL staging', { limit: 5 });
    expect(relevant.length).toBeGreaterThan(0);
    expect(relevant[0]?.sourceAgentId).toBe(a1.id);

    proactiveRepo.createTrigger({
      name: 'Audit Event Trigger',
      eventType: 'audit.test.event',
      targetAgentId: 'mem-a2',
      promptTemplate: 'Investigate event {{event.type}}: {{payload}}',
      enabled: true,
    });

    const first = ingestAndEvaluateEvent({
      type: 'audit.test.event',
      dedupeKey: 'audit-dedupe-1',
      payload: { issue: 'check-wal' },
    });
    expect(first.duplicate).toBe(false);
    expect(first.enqueuedTasks.length).toBe(1);

    const second = ingestAndEvaluateEvent({
      type: 'audit.test.event',
      dedupeKey: 'audit-dedupe-1',
      payload: { issue: 'check-wal' },
    });
    expect(second.duplicate).toBe(true);
    expect(second.enqueuedTasks.length).toBe(0);
    expect(taskRepo.list({ agentId: 'mem-a2' }).length).toBe(1);
  });

  it('keeps resetEmergencyStop fast and avoids stalling shared HTTP keep-alive sockets', async () => {
    // Prime capability probe cache, then verify subsequent resets do not block the event loop
    computerUseService.resetEmergencyStop();
    const start = Date.now();
    for (let i = 0; i < 4; i++) {
      computerUseService.resetEmergencyStop();
      const health = await fetch(`${baseUrl}/api/health`);
      expect(health.status).toBe(200);
    }
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
