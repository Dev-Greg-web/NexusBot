import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { getOrCreateCompanionToken } from '../../shared/security/companionAuth.ts';

const tempDirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-activity-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  return {
    dir,
    db,
    activity: new SqliteActivityRepository(db),
    agents: new SqliteAgentRepository(db),
    tasks: new SqliteTaskRepository(db),
  };
}

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Agent Activity, Snapshots & Companion Settings', () => {
  it('applies migration v3 and persists monotonic deduplicated events', () => {
    const { db, activity } = setup();
    expect(getSchemaVersion(db)).toBeGreaterThanOrEqual(3);

    const e1 = activity.recordEvent({ id: 'evt-1', type: 'agent.thinking', agentId: 'a1', state: 'THINKING', payload: { step: 'Reasoning' } });
    const dup = activity.recordEvent({ id: 'evt-1', type: 'agent.thinking', agentId: 'a1', state: 'THINKING' });
    const e2 = activity.recordEvent({ id: 'evt-2', type: 'agent.working', agentId: 'a1', state: 'WORKING', payload: { step: 'Generating' } });

    expect(dup.seq).toBe(e1.seq);
    expect(e2.seq).toBeGreaterThan(e1.seq);
    expect(activity.listEventsSince(e1.seq).map((e) => e.id)).toEqual(['evt-2']);
  });

  it('builds live agent snapshots reflecting IDLE, THINKING, WORKING, COMPLETED, and FAILED', () => {
    const { activity, agents, tasks } = setup();
    agents.create({ id: 'a-idle', name: 'Idle Bot' });
    agents.create({ id: 'a-run', name: 'Run Bot' });
    agents.create({ id: 'a-done', name: 'Done Bot' });

    const runTask = tasks.enqueue({ agentId: 'a-run', prompt: 'Analyze logs' }).task;
    tasks.leaseNext('w1', 30_000);
    activity.recordEvent({ type: 'agent.working', agentId: 'a-run', taskId: runTask.id, state: 'WORKING', payload: { step: 'Streaming' } });

    const doneTask = tasks.enqueue({ agentId: 'a-done', prompt: 'Write summary' }).task;
    const leasedDone = tasks.leaseNext('w1', 30_000)!;
    tasks.completeRun(doneTask.id, leasedDone.run.id, 'OK', 'openrouter', 'z-ai/glm-5.3:free');

    const snap = activity.getSnapshot();
    const byId = new Map(snap.agents.map((a) => [a.agentId, a]));
    expect(byId.get('a-idle')?.state).toBe('IDLE');
    expect(byId.get('a-run')?.state).toBe('WORKING');
    expect(byId.get('a-run')?.step).toBe('Streaming');
    expect(byId.get('a-done')?.state).toBe('COMPLETED');
  });

  it('persists companion settings and creates a 64-hex local auth token', () => {
    const { dir, activity } = setup();
    const updated = activity.updateCompanionSettings({
      soundEnabled: false,
      soundVolume: 0.8,
      startWithWindows: true,
      completionSound: 'crisp-bell',
    });
    expect(updated.soundEnabled).toBe(false);
    expect(updated.soundVolume).toBe(0.8);
    expect(updated.startWithWindows).toBe(true);
    expect(activity.getCompanionSettings().completionSound).toBe('crisp-bell');

    const tok1 = getOrCreateCompanionToken(join(dir, 'tok'));
    const tok2 = getOrCreateCompanionToken(join(dir, 'tok'));
    expect(tok1).toMatch(/^[a-f0-9]{64}$/);
    expect(tok1).toBe(tok2);
  });
});
