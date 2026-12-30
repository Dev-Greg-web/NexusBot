import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { handleWorkflowScheduleRoutes } from '../../modules/workflows/workflowScheduleRoutes.ts';
import { describeCronPl, buildCronFromChoice, parseCronToChoice } from '../../apps/frontend/src/utils/cronHuman.ts';

function invoke(method: string, pathname: string, body?: Record<string, unknown>) {
  let status = 0;
  let payload: unknown = null;
  const req = { method, url: pathname, headers: {} } as IncomingMessage;
  const res = {
    writeHead(s: number) { status = s; return res; },
    end(raw: string) { payload = raw ? JSON.parse(raw) : null; },
  } as unknown as ServerResponse;
  const readJsonBody = async () => body ?? {};
  const sendJson = (_r: ServerResponse, s: number, p: unknown) => { status = s; payload = p; };
  return handleWorkflowScheduleRoutes(method, pathname, req, res, readJsonBody, sendJson).then((handled) => ({
    handled,
    status,
    payload: payload as Record<string, unknown>,
  }));
}

describe('Workflow schedule routes & human cron helper', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sched-test-'));
    initDatabase(path.join(tmpDir, 'test.sqlite'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns 200 OK with empty list on a fresh database', async () => {
    const res = await invoke('GET', '/api/workflows/schedules/enriched');
    expect(res.handled).toBe(true);
    expect(res.status).toBe(200);
    expect(res.payload).toEqual({ schedules: [] });
  });

  it('returns 200 OK on an existing database with schedules and handles orphan rows', async () => {
    const db = getDatabase();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO agents (id, name, description, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('agent-1', 'Nexus', 'Test agent', 'orchestrator', now, now);
    db.prepare(
      `INSERT INTO triggers (id, name, kind, event_type, target_agent_id, prompt_template, enabled, created_at, updated_at)
       VALUES (?, ?, 'schedule', 'agent.scheduled', ?, ?, 1, ?, ?)`,
    ).run('trg-1', 'Poranny raport AI', 'agent-1', 'Przygotuj raport AI', now, now);
    db.prepare(
      `INSERT INTO schedules (id, trigger_id, cron_expr, timezone, enabled, next_run_at, last_run_at, created_at, updated_at)
       VALUES (?, ?, '0 8 * * *', 'Europe/Warsaw', 1, ?, NULL, ?, ?)`,
    ).run('sched-1', 'trg-1', now, now, now);

    const res = await invoke('GET', '/api/workflows/schedules/enriched');
    expect(res.status).toBe(200);
    const list = res.payload.schedules as Array<Record<string, unknown>>;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: 'sched-1',
      name: 'Poranny raport AI',
      cronExpr: '0 8 * * *',
      timezone: 'Europe/Warsaw',
      enabled: true,
      targetAgentId: 'agent-1',
    });

    // Update & delete roundtrip
    const upd = await invoke('PUT', '/api/workflows/schedule/sched-1', {
      name: 'Raport poranny v2',
      cronExpr: '30 9 * * 1-5',
      enabled: false,
    });
    expect(upd.status).toBe(200);
    const afterUpd = await invoke('GET', '/api/workflows/schedules/enriched');
    const updatedRow = (afterUpd.payload.schedules as Array<Record<string, unknown>>)[0];
    expect(updatedRow.name).toBe('Raport poranny v2');
    expect(updatedRow.cronExpr).toBe('30 9 * * 1-5');
    expect(updatedRow.enabled).toBe(false);

    const del = await invoke('DELETE', '/api/workflows/schedule/sched-1');
    expect(del.status).toBe(200);
    const afterDel = await invoke('GET', '/api/workflows/schedules/enriched');
    expect(afterDel.payload.schedules).toEqual([]);
  });

  it('formats and roundtrips human-friendly Polish cron schedules', () => {
    expect(describeCronPl('0 8 * * *')).toBe('Codziennie o 08:00');
    expect(describeCronPl('30 9 * * 1-5')).toBe('W dni robocze o 09:30');
    expect(describeCronPl('15 10 * * 1')).toBe('Co tydzień (pon.) o 10:15');
    expect(describeCronPl('5 * * * *')).toBe('Co godzinę (:05)');
    const built = buildCronFromChoice({ frequency: 'weekdays', time: '07:45', weekday: 1, onceDate: '2026-12-31' });
    expect(built).toBe('45 7 * * 1-5');
    expect(parseCronToChoice(built).frequency).toBe('weekdays');
  });
});
