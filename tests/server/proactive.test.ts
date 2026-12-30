import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { ingestAndEvaluateEvent, resetTriggerRateLimits } from '../../modules/proactive/proactiveEngine.ts';
import { tickScheduler } from '../../modules/scheduler/scheduler.ts';

const tempDirs: string[] = [];
function setup() {
  resetTriggerRateLimits();
  const dir = mkdtempSync(join(tmpdir(), 'nexus-proactive-test-'));
  tempDirs.push(dir);
  const db = initDatabase(join(dir, 'nexus.db'));
  killSwitch.release();
  new SqliteAgentRepository(db).create({ id: 'a1', name: 'Proactive Bot' });
  return {
    db,
    proactive: new SqliteProactiveRepository(db),
    tasks: new SqliteTaskRepository(db),
  };
}

afterEach(() => {
  closeDatabase();
  resetTriggerRateLimits();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Phase 3 — Proactive Engine, Scheduler & Notification Center', () => {
  it('applies migration 4 and deduplicates identical events', () => {
    const { db, proactive, tasks } = setup();
    expect(getSchemaVersion(db)).toBeGreaterThanOrEqual(4);

    proactive.createTrigger({
      name: 'Email alert',
      eventType: 'email.received',
      targetAgentId: 'a1',
      promptTemplate: 'Handle {{event.type}} from {{event.source}}: {{payload}}',
    });

    const first = ingestAndEvaluateEvent({
      dedupeKey: 'email-123',
      type: 'email.received',
      source: 'gmail',
      payload: { subject: 'Invoice' },
    });
    const dup = ingestAndEvaluateEvent({
      dedupeKey: 'email-123',
      type: 'email.received',
      source: 'gmail',
      payload: { subject: 'Invoice' },
    });

    expect(first.duplicate).toBe(false);
    expect(first.enqueuedTasks).toHaveLength(1);
    expect(first.enqueuedTasks[0].prompt).toContain('Invoice');
    expect(dup.duplicate).toBe(true);
    expect(dup.enqueuedTasks).toHaveLength(0);
    expect(tasks.list()).toHaveLength(1);
  });

  it('enforces per-trigger rate limit and notifies user', () => {
    const { proactive } = setup();
    proactive.createTrigger({
      name: 'Limited',
      eventType: 'webhook.ping',
      targetAgentId: 'a1',
      promptTemplate: 'Ping',
      rateLimitPerMin: 2,
    });

    const t0 = 1_700_000_000_000;
    const r1 = ingestAndEvaluateEvent({ dedupeKey: 'p1', type: 'webhook.ping' }, t0);
    const r2 = ingestAndEvaluateEvent({ dedupeKey: 'p2', type: 'webhook.ping' }, t0 + 100);
    const r3 = ingestAndEvaluateEvent({ dedupeKey: 'p3', type: 'webhook.ping' }, t0 + 200);

    expect(r1.enqueuedTasks).toHaveLength(1);
    expect(r2.enqueuedTasks).toHaveLength(1);
    expect(r3.enqueuedTasks).toHaveLength(0);
    expect(r3.droppedReason).toBe('rate_limited');
    expect(proactive.getUnreadCount()).toBe(1);
    expect(proactive.listNotifications()[0].severity).toBe('warning');
  });

  it('prevents infinite autonomous loops via depth cap', () => {
    const { proactive } = setup();
    proactive.createTrigger({
      name: 'Chain',
      eventType: 'agent.chain',
      targetAgentId: 'a1',
      promptTemplate: 'Next step',
    });

    const res = ingestAndEvaluateEvent({
      dedupeKey: 'deep-1',
      type: 'agent.chain',
      depth: 5,
    });

    expect(res.droppedReason).toBe('loop_depth');
    expect(res.enqueuedTasks).toHaveLength(0);
    expect(proactive.getUnreadCount()).toBe(1);
  });

  it('fires due schedules idempotently and advances nextRunAt', () => {
    const { proactive, tasks } = setup();
    const trigger = proactive.createTrigger({
      name: 'Morning brief',
      kind: 'schedule',
      eventType: 'schedule.fired',
      targetAgentId: 'a1',
      promptTemplate: 'Give morning summary',
    });
    const dueTime = new Date('2026-12-23T08:00:00.000Z');
    const schedule = proactive.createSchedule({
      triggerId: trigger.id,
      cronExpr: '0 8 * * *',
      nextRunAt: dueTime.toISOString(),
    });

    const tick1 = tickScheduler(new Date('2026-12-23T08:00:10.000Z'));
    expect(tick1.checked).toBe(1);
    expect(tick1.fired).toBe(1);
    expect(tick1.errors).toHaveLength(0);
    expect(tasks.list()).toHaveLength(1);

    const updated = proactive.getSchedule(schedule.id)!;
    expect(updated.nextRunAt).toBe('2026-12-24T08:00:00.000Z');

    // Second tick at same time does not double-fire
    const tick2 = tickScheduler(new Date('2026-12-23T08:00:20.000Z'));
    expect(tick2.checked).toBe(0);
    expect(tick2.fired).toBe(0);
    expect(tasks.list()).toHaveLength(1);
  });

  it('manages notification read/unread state and deletion', () => {
    const { proactive } = setup();
    const n1 = proactive.createNotification({ title: 'First', severity: 'info', dedupeKey: 'n1' });
    const n1Dup = proactive.createNotification({ title: 'First dup', severity: 'info', dedupeKey: 'n1' });
    const n2 = proactive.createNotification({ title: 'Second', severity: 'success' });

    expect(n1.created).toBe(true);
    expect(n1Dup.created).toBe(false);
    expect(proactive.getUnreadCount()).toBe(2);

    proactive.markNotificationRead(n1.notification.id);
    expect(proactive.getUnreadCount()).toBe(1);

    proactive.markAllNotificationsRead();
    expect(proactive.getUnreadCount()).toBe(0);

    expect(proactive.deleteNotification(n2.notification.id)).toBe(true);
    expect(proactive.listNotifications()).toHaveLength(1);
  });
});
