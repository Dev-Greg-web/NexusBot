import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleWorkflowScheduleRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  const db = getDatabase();

  if (method === 'GET' && pathname === '/api/workflows/schedules/enriched') {
    try {
      const rows = db
        .prepare(
          `SELECT s.id, s.trigger_id, s.cron_expr, s.timezone, s.enabled, s.next_run_at, s.last_run_at, s.created_at,
                  t.name AS trigger_name, t.target_agent_id, t.prompt_template, t.event_type
           FROM schedules s
           LEFT JOIN triggers t ON t.id = s.trigger_id
           ORDER BY s.created_at DESC`,
        )
        .all() as unknown as Array<Record<string, unknown>>;
      sendJson(res, 200, {
        schedules: rows.map((r) => ({
          id: String(r.id ?? ''),
          triggerId: r.trigger_id ? String(r.trigger_id) : undefined,
          name: String(r.trigger_name || r.cron_expr || 'Harmonogram'),
          cronExpr: String(r.cron_expr ?? ''),
          timezone: String(r.timezone || 'Europe/Warsaw'),
          enabled: Number(r.enabled ?? 0) === 1,
          nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
          lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
          targetAgentId: r.target_agent_id ? String(r.target_agent_id) : null,
          promptTemplate: r.prompt_template ? String(r.prompt_template) : '',
          eventType: r.event_type ? String(r.event_type) : 'agent.scheduled',
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table:\s*(schedules|triggers)/i.test(msg)) {
        sendJson(res, 200, { schedules: [], warning: 'Schemat harmonogramów jest jeszcze pusty.' });
      } else {
        console.error('[schedules/enriched]', err);
        sendJson(res, 500, { error: `Błąd odczytu harmonogramów: ${msg}` });
      }
    }
    return true;
  }

  const runNowMatch = pathname.match(/^\/api\/workflows\/schedule\/([^/]+)\/run-now$/);
  if (method === 'POST' && runNowMatch) {
    const id = decodeURIComponent(runNowMatch[1]);
    const row = db
      .prepare(
        `SELECT s.id, t.name AS trigger_name, t.target_agent_id, t.prompt_template
         FROM schedules s LEFT JOIN triggers t ON t.id = s.trigger_id WHERE s.id = ?`,
      )
      .get(id) as unknown as Record<string, unknown> | undefined;
    if (!row) {
      sendJson(res, 404, { error: 'Harmonogram nie istnieje.' });
      return true;
    }
    const agentId = String(row.target_agent_id ?? 'nexus-orchestrator');
    const prompt = String(row.prompt_template ?? row.trigger_name ?? 'Zaplanowane zadanie');
    const taskRepo = new SqliteTaskRepository(db);
    const { task } = taskRepo.enqueue({ agentId, prompt });
    const now = new Date().toISOString();
    db.prepare('UPDATE schedules SET last_run_at = ? WHERE id = ?').run(now, id);
    sendJson(res, 200, { ok: true, taskId: task.id, lastRunAt: now });
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/workflows\/schedule\/([^/]+)$/);
  if (!itemMatch) return false;
  const id = decodeURIComponent(itemMatch[1]);

  if (method === 'PUT') {
    const b = await readJsonBody(req);
    const existing = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as unknown as Record<string, unknown> | undefined;
    if (!existing) {
      sendJson(res, 404, { error: 'Harmonogram nie istnieje.' });
      return true;
    }
    const nextCron = typeof b.cronExpr === 'string' && b.cronExpr.trim() ? b.cronExpr.trim() : typeof b.cron === 'string' && b.cron.trim() ? b.cron.trim() : String(existing.cron_expr);
    const nextTz = typeof b.timezone === 'string' && b.timezone.trim() ? b.timezone.trim() : String(existing.timezone ?? 'Europe/Warsaw');
    const nextEnabled = typeof b.enabled === 'boolean' ? (b.enabled ? 1 : 0) : Number(existing.enabled ?? 1);
    db.prepare('UPDATE schedules SET cron_expr = ?, timezone = ?, enabled = ? WHERE id = ?').run(nextCron, nextTz, nextEnabled, id);
    if (typeof b.name === 'string' && b.name.trim() && existing.trigger_id) {
      db.prepare('UPDATE triggers SET name = ? WHERE id = ?').run(b.name.trim(), String(existing.trigger_id));
    }
    sendJson(res, 200, {
      ok: true,
      schedule: { id, cronExpr: nextCron, timezone: nextTz, enabled: nextEnabled === 1 },
    });
    return true;
  }

  if (method === 'DELETE') {
    const existing = db.prepare('SELECT trigger_id FROM schedules WHERE id = ?').get(id) as unknown as { trigger_id?: string } | undefined;
    if (!existing) {
      sendJson(res, 404, { error: 'Harmonogram nie istnieje.' });
      return true;
    }
    db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
    if (existing.trigger_id) {
      db.prepare('DELETE FROM triggers WHERE id = ?').run(existing.trigger_id);
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
