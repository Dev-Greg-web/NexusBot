import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { runSingleTask } from '../../modules/tasks/taskWorkerExecution.ts';
import * as computerUseLoop from '../../modules/computer-use/computerUseLoop.ts';
import * as computerUseToolDiscovery from '../../modules/computer-use/computerUseToolDiscovery.ts';
import * as router from '../../modules/router/router.ts';

describe('AUDIT-004: read-only tools must not set toolDispatchStarted and block safe retry', () => {
  beforeEach(() => {
    initDatabase(':memory:');
    vi.spyOn(computerUseToolDiscovery, 'ensureDeskMcpReadyForGuiTask').mockResolvedValue({ ready: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
  });

  it('keeps toolDispatchStarted unset for read-only tool and sets it for mutating tool', async () => {
    const db = getDatabase();
    const agent = new SqliteAgentRepository(db).create({
      name: 'RetryBot',
      permissions: { 'computer.files.read': true, 'computer.files.write': true },
      aiConfig: {
        mode: 'manual',
        primary: { provider: 'openrouter', modelId: 'openrouter/free' },
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.3, maxTokens: 1024 },
      },
    });
    const taskRepo = new SqliteTaskRepository(db);

    // 1. Read-only tool -> transient error -> must remain retryable (toolDispatchStarted unset)
    const { task: readTask } = taskRepo.enqueue({
      agentId: agent.id,
      prompt: '@computer-use inspect file',
      maxAttempts: 3,
    });
    vi.spyOn(router, 'routeChatStream').mockImplementation(async (_req, emit) => {
      emit({ type: 'meta', provider: 'openrouter', modelId: 'openrouter/free', mode: 'manual' });
      emit({ type: 'delta', text: '<computer_tool name="fs_read_file">{"path":"C:\\\\tmp\\\\a.txt"}</computer_tool>' });
      emit({ type: 'done', provider: 'openrouter', modelId: 'openrouter/free' });
    });
    vi.spyOn(computerUseLoop, 'runComputerUseLoop').mockImplementationOnce(async (opts) => {
      opts.beforeToolDispatch?.('fs_read_file', { mutating: false });
      return {
        finalText: '',
        executedCount: 1,
        taskId: opts.taskId ?? readTask.id,
        outcome: 'FAILED',
        failureReason: 'Transient HTTP 503 timeout',
      };
    });

    const activeTasks = new Map<string, { agentId: string; controller: AbortController }>();
    const context = { activeTasks, workerId: 'w1', leaseMs: 30_000, heartbeatMs: 10_000 };
    const leased1 = taskRepo.leaseNext('w1', 30_000)!;
    await runSingleTask(leased1.task, leased1.run, context);
    const afterRead = taskRepo.getById(readTask.id)!;
    expect(afterRead.payload.toolDispatchStarted).toBeFalsy();
    expect(afterRead.status).toBe('retry_wait');

    // 2. Mutating tool -> failure -> toolDispatchStarted=true -> automatic replay blocked
    const { task: mutTask } = taskRepo.enqueue({
      agentId: agent.id,
      prompt: '@computer-use write file',
      maxAttempts: 3,
    });
    vi.spyOn(computerUseLoop, 'runComputerUseLoop').mockImplementationOnce(async (opts) => {
      opts.beforeToolDispatch?.('fs_write_file', { mutating: true });
      return {
        finalText: '',
        executedCount: 1,
        taskId: opts.taskId ?? mutTask.id,
        outcome: 'FAILED',
        failureReason: 'Transient HTTP 503 timeout',
      };
    });

    const leased2 = taskRepo.leaseNext('w2', 30_000)!;
    await runSingleTask(leased2.task, leased2.run, { ...context, workerId: 'w2' });
    const afterMut = taskRepo.getById(mutTask.id)!;
    expect(afterMut.payload.toolDispatchStarted).toBe(true);
    expect(afterMut.status).toBe('failed');
  });
});
