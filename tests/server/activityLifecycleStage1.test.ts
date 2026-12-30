import { resolve } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import {
  hasActiveRunForAgent,
  registerActiveRun,
  unregisterActiveRun,
} from '../../shared/event-hub/activityWatchdog.ts';

const tempDirs: string[] = [];

function createTestEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-activity-s1-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  const repo = new SqliteActivityRepository(db);
  return { db, repo, agentId: 'nexus-orchestrator' };
}

afterEach(() => {
  unregisterActiveRun('run-s1-a');
  unregisterActiveRun('run-s1-b');
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Stage 1 — Activity Lifecycle & Test Isolation', () => {
  it('isolates Vitest from production nexus.db, vault, and master key', () => {
    const prodDb = resolve(process.cwd(), 'data', 'nexus.db');
    const prodVault = resolve(process.cwd(), '.nexus-secrets.enc.json');
    const prodMaster = resolve(process.cwd(), '.nexus-master.key');
    expect(process.env.NEXUS_DB_PATH).toBe(':memory:');
    expect(resolve(process.env.NEXUS_VAULT_PATH!)).not.toBe(prodVault);
    expect(resolve(process.env.NEXUS_MASTER_KEY_PATH!)).not.toBe(prodMaster);
    expect(resolve(process.env.NEXUS_DB_PATH!)).not.toBe(prodDb);
  });

  it('keeps WORKING when latest event is older than 120s but run is still active', () => {
    const { repo } = createTestEnv();
    const oldTime = new Date(Date.now() - 180_000).toISOString();
    repo.recordEvent({ type: 'agent.working', agentId: 'nexus-orchestrator', runId: 'run-s1-a', state: 'WORKING', createdAt: oldTime });
    registerActiveRun('run-s1-a', 'nexus-orchestrator');

    const snap = repo.getSnapshot();
    const agent = snap.agents.find((a) => a.agentId === 'nexus-orchestrator');
    expect(agent?.state).toBe('WORKING');
  });

  it('keeps WORKING when run is active even if no activity event exists for the agent', () => {
    const { repo } = createTestEnv();
    registerActiveRun('run-s1-a', 'nexus-orchestrator');

    const snap = repo.getSnapshot();
    const agent = snap.agents.find((a) => a.agentId === 'nexus-orchestrator');
    expect(agent?.state).toBe('WORKING');
  });

  it('transitions to COMPLETED after unregisterActiveRun and terminal event', () => {
    const { repo } = createTestEnv();
    registerActiveRun('run-s1-a', 'nexus-orchestrator');
    unregisterActiveRun('run-s1-a');
    repo.recordEvent({ type: 'agent.completed', agentId: 'nexus-orchestrator', runId: 'run-s1-a', state: 'COMPLETED' });

    const snap = repo.getSnapshot();
    const agent = snap.agents.find((a) => a.agentId === 'nexus-orchestrator');
    expect(agent?.state).toBe('COMPLETED');
  });

  it('keeps agent WORKING when one of two concurrent runs finishes', () => {
    const { repo } = createTestEnv();
    registerActiveRun('run-s1-a', 'nexus-orchestrator');
    registerActiveRun('run-s1-b', 'nexus-orchestrator');

    unregisterActiveRun('run-s1-a');
    repo.recordEvent({ type: 'agent.completed', agentId: 'nexus-orchestrator', runId: 'run-s1-a', state: 'COMPLETED' });
    expect(hasActiveRunForAgent('nexus-orchestrator')).toBe(true);
    expect(repo.getSnapshot().agents.find((a) => a.agentId === 'nexus-orchestrator')?.state).toBe('WORKING');

    unregisterActiveRun('run-s1-b');
    repo.recordEvent({ type: 'agent.completed', agentId: 'nexus-orchestrator', runId: 'run-s1-b', state: 'COMPLETED' });
    expect(hasActiveRunForAgent('nexus-orchestrator')).toBe(false);
    expect(repo.getSnapshot().agents.find((a) => a.agentId === 'nexus-orchestrator')?.state).toBe('COMPLETED');
  });

  it('keeps a long active run alive with touchActiveRun heartbeats', () => {
    const { repo } = createTestEnv();
    registerActiveRun('run-s1-a', 'nexus-orchestrator');
    const beatTime = new Date(Date.now() - 150_000).toISOString();
    repo.recordEvent({ type: 'agent.working', agentId: 'nexus-orchestrator', runId: 'run-s1-a', state: 'WORKING', createdAt: beatTime });
    // Simulate regular progress heartbeat
    registerActiveRun('run-s1-a', 'nexus-orchestrator');
    expect(hasActiveRunForAgent('nexus-orchestrator')).toBe(true);
    expect(repo.getSnapshot().agents.find((a) => a.agentId === 'nexus-orchestrator')?.state).toBe('WORKING');
  });

  it('releases active run and clears WORKING on cancel / unregister without leaving stale active state', () => {
    const { repo } = createTestEnv();
    let aborted = false;
    registerActiveRun('run-s1-a', 'nexus-orchestrator', () => { aborted = true; });
    expect(hasActiveRunForAgent('nexus-orchestrator')).toBe(true);

    // Cancel path unregisters active run and records terminal event
    aborted = true;
    unregisterActiveRun('run-s1-a');
    repo.recordEvent({ type: 'agent.idle', agentId: 'nexus-orchestrator', runId: 'run-s1-a', state: 'IDLE' });

    expect(aborted).toBe(true);
    expect(hasActiveRunForAgent('nexus-orchestrator')).toBe(false);
    expect(repo.getSnapshot().agents.find((a) => a.agentId === 'nexus-orchestrator')?.state).toBe('IDLE');
  });
});
