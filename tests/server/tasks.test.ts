import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-tasks-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const agents = new SqliteAgentRepository(db);
  agents.create({ id: 'a1', name: 'Worker Bot' });
  return { db, repo: new SqliteTaskRepository(db) };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 2 — SqliteTaskRepository', () => {
  it('applies task migrations and enqueues tasks idempotently', () => {
    const { db, repo } = setup();
    expect(getSchemaVersion(db)).toBeGreaterThanOrEqual(2);

    const first = repo.enqueue({ agentId: 'a1', prompt: 'Summarize notes', idempotencyKey: 'key-1', priority: 5 });
    const dup = repo.enqueue({ agentId: 'a1', prompt: 'Summarize notes', idempotencyKey: 'key-1', priority: 5 });
    expect(first.created).toBe(true);
    expect(dup.created).toBe(false);
    expect(dup.task.id).toBe(first.task.id);
    expect(repo.list()).toHaveLength(1);
  });

  it('leases highest-priority task atomically and prevents double-lease', () => {
    const { repo } = setup();
    repo.enqueue({ agentId: 'a1', prompt: 'Low', priority: 1 });
    repo.enqueue({ agentId: 'a1', prompt: 'High', priority: 10 });

    const lease1 = repo.leaseNext('w1', 30_000);
    expect(lease1?.task.prompt).toBe('High');
    expect(lease1?.task.status).toBe('running');
    expect(lease1?.task.attempt).toBe(1);

    const lease2 = repo.leaseNext('w2', 30_000);
    expect(lease2?.task.prompt).toBe('Low');
    expect(repo.leaseNext('w3', 30_000)).toBeNull();
  });

  it('recovers expired leases back to queued after simulated crash', () => {
    const { repo } = setup();
    const t0 = Date.now();
    const { task } = repo.enqueue({ agentId: 'a1', prompt: 'Crash test', availableAt: t0 });
    const leased = repo.leaseNext('w-dead', 1000, t0);
    expect(leased?.task.status).toBe('running');

    const recovered = repo.recoverExpiredLeases(t0 + 2_500);
    expect(recovered).toBe(1);
    const after = repo.getById(task.id);
    expect(after?.status).toBe('queued');
    expect(after?.lockedBy).toBeUndefined();
    expect(repo.listRuns(task.id)[0].status).toBe('failed');
  });

  it('handles retry backoff, maxAttempts failure, completion, and cancellation', () => {
    const { repo } = setup();
    const t0 = Date.now();
    const { task } = repo.enqueue({ agentId: 'a1', prompt: 'Flaky', maxAttempts: 2, availableAt: t0 });

    const l1 = repo.leaseNext('w1', 30_000, t0)!;
    const f1 = repo.failRun(task.id, l1.run.id, '429', true, 500)!;
    expect(f1.status).toBe('retry_wait');

    const l2 = repo.leaseNext('w1', 30_000, Date.now() + 1_000)!;
    const f2 = repo.failRun(task.id, l2.run.id, '429', true, 500)!;
    expect(f2.status).toBe('failed');

    const ok = repo.enqueue({ agentId: 'a1', prompt: 'OK', availableAt: t0 });
    const lok = repo.leaseNext('w1', 30_000, t0 + 2_000)!;
    const done = repo.completeRun(ok.task.id, lok.run.id, 'Finished!', 'openrouter', 'z-ai/glm-5.3:free');
    expect(done?.status).toBe('completed');
    expect(repo.listRuns(ok.task.id)[0].outputText).toBe('Finished!');

    const c = repo.enqueue({ agentId: 'a1', prompt: 'Cancel me' });
    expect(repo.cancel(c.task.id)?.status).toBe('cancelled');
  });
});
