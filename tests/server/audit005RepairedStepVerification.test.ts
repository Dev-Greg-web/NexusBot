import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { evaluateComputerUseLogs } from '../../modules/tasks/taskVerifierExtras.ts';

function insertLog(db: ReturnType<typeof getDatabase>, row: { taskId: string; toolName: string; status: string; verified?: number; error?: string | null; createdAt: string }) {
  db.prepare(`
    INSERT INTO computer_use_logs (id, task_id, agent_id, agent_name, tool_name, source, action_summary, args_json, status, verified, error, created_at)
    VALUES (?, ?, 'a1', 'Bot', ?, 'local_fs', 'summary', '{}', ?, ?, ?, ?)
  `).run(
    `log-${Math.random().toString(36).slice(2)}`,
    row.taskId,
    row.toolName,
    row.status,
    row.verified ?? 0,
    row.error ?? null,
    row.createdAt,
  );
}

describe('AUDIT-005: historical repaired step error must not block final acceptance', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  afterEach(() => {
    closeDatabase();
  });

  it('passes when an earlier tool error was repaired by a later successful call to the same tool', () => {
    const db = getDatabase();
    insertLog(db, { taskId: 't1', toolName: 'presentation_create', status: 'error', error: 'Content QA failed', createdAt: '2026-12-25T10:00:01.000Z' });
    insertLog(db, { taskId: 't1', toolName: 'presentation_create', status: 'executed', verified: 0, createdAt: '2026-12-25T10:00:02.000Z' });
    insertLog(db, { taskId: 't1', toolName: 'presentation_inspect', status: 'verified', verified: 1, createdAt: '2026-12-25T10:00:03.000Z' });

    const ev = evaluateComputerUseLogs(db, 't1');
    expect(ev?.passed).toBe(true);
    expect(ev?.detail).toContain('repaired');
  });

  it('fails on unrepaired error, regression after success, or Emergency Stop block', () => {
    const db = getDatabase();
    // Regression after success
    insertLog(db, { taskId: 't2', toolName: 'fs_write_file', status: 'verified', verified: 1, createdAt: '2026-12-25T10:00:01.000Z' });
    insertLog(db, { taskId: 't2', toolName: 'fs_write_file', status: 'error', error: 'Disk full', createdAt: '2026-12-25T10:00:02.000Z' });
    expect(evaluateComputerUseLogs(db, 't2')?.passed).toBe(false);

    // Emergency Stop block is never auto-forgiven
    insertLog(db, { taskId: 't3', toolName: 'computer_click', status: 'blocked', error: 'Emergency Stop active', createdAt: '2026-12-25T10:00:01.000Z' });
    insertLog(db, { taskId: 't3', toolName: 'computer_click', status: 'verified', verified: 1, createdAt: '2026-12-25T10:00:02.000Z' });
    expect(evaluateComputerUseLogs(db, 't3')?.passed).toBe(false);
  });
});
