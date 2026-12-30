import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { initDatabase, closeDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

describe('Etap 3: DesktopControlArbiter fixes', () => {
  let arbiter: DesktopControlArbiter;

  beforeEach(() => {
    killSwitch.release();
    arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: 'cooperative', desktopIdleThresholdMs: 500 }),
      { leaseMs: 500, heartbeatMs: 100, taskMaxDurationMs: 2000 },
    );
    arbiter.handleDeskMcpConnected();
  });

  it('clears acceptedOperations in resetAfterEmergencyStop()', () => {
    arbiter.markAcceptedOperationStarted('op-1');
    const auth = arbiter.authorizeTask('t-1', 'e-1');
    expect(() => arbiter.acquireTaskLease('t-1', auth)).toThrow(/GUI_OPERATION_UNCERTAIN/);

    arbiter.emergencyStop();
    arbiter.resetAfterEmergencyStop();

    const auth2 = arbiter.authorizeTask('t-2', 'e-2');
    expect(() => arbiter.acquireTaskLease('t-2', auth2)).not.toThrow();
    arbiter.releaseTaskLease('t-2');
  });

  it('allows OBSERVE_TOOLS without blocking on cooperative wait', async () => {
    arbiter.recordHumanInput(Date.now());
    const start = Date.now();
    const res = await arbiter.run('t-obs', 'computer_screenshot', undefined, async () => 'ok');
    expect(res).toBe('ok');
    expect(Date.now() - start).toBeLessThan(200);
  });
});

describe('Etap 4: EventHub circular protection & ActivityRepo', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  afterEach(() => {
    closeDatabase();
  });

  it('handles circular references in emitTaskEvent without throwing', () => {
    const circular: Record<string, unknown> = { step: 'loop', api_key: 'secret123' };
    circular.self = circular;
    expect(() =>
      emitTaskEvent({
        type: 'agent.working',
        agentId: 'a-1',
        runId: 'r-circ',
        state: 'WORKING',
        step: 'testing',
        ...(circular as { step: string }),
      }),
    ).not.toThrow();
  });

  it('returns snapshot cleanly with batch queries', () => {
    const db = getDatabase();
    db.prepare(`
      INSERT INTO agents (id, name, icon, color, status, created_at, updated_at)
      VALUES ('a-1', 'Alpha', 'Bot', '#fff', 'Active', datetime('now'), datetime('now'))
    `).run();
    const repo = new SqliteActivityRepository(db);
    const snap = repo.getSnapshot();
    expect(snap.agents.some((a) => a.agentId === 'a-1')).toBe(true);
  });
});
