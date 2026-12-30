import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { handleTaskRoutes } from '../../apps/backend/routes/taskRoutes.ts';
import { prepareTaskMessages } from '../../modules/tasks/taskWorkerContext.ts';

const dirs: string[] = [];
afterEach(() => {
  closeDatabase();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('durable background chat task entry', () => {
  it('queues an idempotent task and persists its chat context without an SSE request', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-background-task-'));
    dirs.push(dir);
    const db = initDatabase(path.join(dir, 'test.sqlite'));
    const agents = new SqliteAgentRepository(db);
    const agent = agents.create({ id: 'bg-agent', name: 'Background Agent' });
    const messages = new SqliteMessageRepository(db);
    messages.append({ id: 'old-user', agentId: 'bg-agent', chatKey: 'bg-agent::model', role: 'user', content: 'Keep the earlier constraint: use a local test folder.', status: 'completed', createdAt: new Date().toISOString() });
    messages.append({ id: 'old-assistant', agentId: 'bg-agent', chatKey: 'bg-agent::model', role: 'assistant', content: 'Understood; I will use a local test folder.', status: 'completed', createdAt: new Date().toISOString() });
    const payload = {
      agentId: 'bg-agent', prompt: '@computer-use prepare a test artifact', idempotencyKey: 'assistant-msg-1',
      payload: { chatContext: { chatKey: 'bg-agent::model', userMessageId: 'user-msg-1', assistantMessageId: 'assistant-msg-1' } },
    };
    const call = async () => {
      let status = 0;
      let response = '';
      const req = { headers: {} } as IncomingMessage;
      const res = { writeHead: (n: number) => { status = n; return res; }, end: (s: string) => { response = s; } } as unknown as ServerResponse;
      const handled = await handleTaskRoutes('POST', '/api/tasks', req, res, async () => payload, (target, code, body) => {
        target.writeHead(code, { 'Content-Type': 'application/json' }); target.end(JSON.stringify(body));
      });
      return { handled, status, body: JSON.parse(response) as { task: { id: string; phase: string }; created: boolean } };
    };

    const first = await call();
    const duplicate = await call();
    expect(first).toMatchObject({ handled: true, status: 201, body: { created: true, task: { phase: 'QUEUED' } } });
    expect(duplicate).toMatchObject({ handled: true, status: 200, body: { created: false, task: { id: first.body.task.id } } });
    expect(new SqliteTaskRepository(db).list()).toHaveLength(1);
    expect(messages.listByAgent('bg-agent', undefined, 'bg-agent::model').map((m) => m.id))
      .toEqual(['old-user', 'old-assistant', 'user-msg-1', 'assistant-msg-1']);
    const taskRepo = new SqliteTaskRepository(db);
    const task = taskRepo.getById(first.body.task.id)!;
    const prepared = prepareTaskMessages({ db, agent, task, taskRepo, agentRepo: agents, msgRepo: new SqliteAgentMessageRepository(db) });
    expect(prepared.messages.map((message) => message.content)).toContain('Keep the earlier constraint: use a local test folder.');
    expect(prepared.messages.filter((message) => message.content === payload.prompt)).toHaveLength(1);
  });
});
