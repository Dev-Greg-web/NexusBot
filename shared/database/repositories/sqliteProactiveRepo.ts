import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateNotificationInput,
  CreateScheduleInput,
  CreateTriggerInput,
  EventStatus,
  NotificationRecord,
  ProactiveEventRecord,
  ScheduleRecord,
  TriggerKind,
  TriggerRecord,
} from './proactiveInterfaces.ts';

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

interface EventRow {
  id: string; dedupe_key: string; type: string; source: string; correlation_id: string | null;
  payload_json: string; status: EventStatus; processed_at: string | null; created_at: string;
}
const mapEvent = (r: EventRow): ProactiveEventRecord => ({
  id: r.id, dedupeKey: r.dedupe_key, type: r.type, source: r.source,
  correlationId: r.correlation_id ?? undefined, payload: parseJsonObject(r.payload_json),
  status: r.status, processedAt: r.processed_at ?? undefined, createdAt: r.created_at,
});

interface TriggerRow {
  id: string; name: string; kind: TriggerKind; event_type: string; target_agent_id: string;
  prompt_template: string; enabled: number; rate_limit_per_min: number; priority: number;
  created_at: string; updated_at: string;
}
const mapTrigger = (r: TriggerRow): TriggerRecord => ({
  id: r.id, name: r.name, kind: r.kind, eventType: r.event_type, targetAgentId: r.target_agent_id,
  promptTemplate: r.prompt_template, enabled: r.enabled === 1, rateLimitPerMin: r.rate_limit_per_min,
  priority: r.priority, createdAt: r.created_at, updatedAt: r.updated_at,
});

interface ScheduleRow {
  id: string; trigger_id: string; cron_expr: string; timezone: string; enabled: number;
  next_run_at: string; last_run_at: string | null; created_at: string; updated_at: string;
}
const mapSchedule = (r: ScheduleRow): ScheduleRecord => ({
  id: r.id, triggerId: r.trigger_id, cronExpr: r.cron_expr, timezone: r.timezone,
  enabled: r.enabled === 1, nextRunAt: r.next_run_at, lastRunAt: r.last_run_at ?? undefined,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

interface NotificationRow {
  id: string; dedupe_key: string | null; severity: NotificationRecord['severity']; title: string;
  body: string; agent_id: string | null; task_id: string | null; event_id: string | null;
  read_at: string | null; created_at: string;
}
const mapNotification = (r: NotificationRow): NotificationRecord => ({
  id: r.id, dedupeKey: r.dedupe_key ?? undefined, severity: r.severity, title: r.title,
  body: r.body, agentId: r.agent_id ?? undefined, taskId: r.task_id ?? undefined,
  eventId: r.event_id ?? undefined, readAt: r.read_at ?? undefined, createdAt: r.created_at,
});

export class SqliteProactiveRepository {
  constructor(private readonly db: DatabaseSync) {}

  // --- Events ---
  ingestEvent(input: {
    id?: string; dedupeKey: string; type: string; source?: string;
    correlationId?: string; payload?: Record<string, unknown>;
  }): { event: ProactiveEventRecord; duplicate: boolean } {
    const existing = this.db.prepare('SELECT * FROM events WHERE dedupe_key = ?').get(input.dedupeKey) as EventRow | undefined;
    if (existing) return { event: mapEvent(existing), duplicate: true };
    const id = input.id ?? `evt_${randomUUID()}`;
    const now = new Date().toISOString();
    const res = this.db.prepare(`
      INSERT OR IGNORE INTO events (id, dedupe_key, type, source, correlation_id, payload_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'ingested', ?)
    `).run(id, input.dedupeKey, input.type, input.source ?? 'api', input.correlationId ?? null, JSON.stringify(input.payload ?? {}), now);
    const row = this.db.prepare('SELECT * FROM events WHERE dedupe_key = ?').get(input.dedupeKey) as unknown as EventRow;
    return { event: mapEvent(row), duplicate: Number(res.changes) === 0 };
  }

  markEventStatus(id: string, status: EventStatus): void {
    this.db.prepare('UPDATE events SET status = ?, processed_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
  }

  countEventsByCorrelation(correlationId: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM events WHERE correlation_id = ?').get(correlationId) as { cnt: number };
    return Number(row.cnt);
  }

  listEvents(filter?: { type?: string; limit?: number }): ProactiveEventRecord[] {
    const limit = Math.min(Math.max(filter?.limit ?? 50, 1), 200);
    if (filter?.type) {
      return (this.db.prepare('SELECT * FROM events WHERE type = ? ORDER BY created_at DESC LIMIT ?').all(filter.type, limit) as unknown as EventRow[]).map(mapEvent);
    }
    return (this.db.prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as EventRow[]).map(mapEvent);
  }

  // --- Triggers ---
  createTrigger(input: CreateTriggerInput): TriggerRecord {
    const id = input.id ?? `trg_${randomUUID()}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO triggers (id, name, kind, event_type, target_agent_id, prompt_template, enabled, rate_limit_per_min, priority, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.name, input.kind ?? 'event', input.eventType, input.targetAgentId, input.promptTemplate, input.enabled === false ? 0 : 1, Math.max(1, input.rateLimitPerMin ?? 10), input.priority ?? 0, now, now);
    return this.getTrigger(id)!;
  }

  getTrigger(id: string): TriggerRecord | null {
    const row = this.db.prepare('SELECT * FROM triggers WHERE id = ?').get(id) as TriggerRow | undefined;
    return row ? mapTrigger(row) : null;
  }

  listTriggers(filter?: { eventType?: string; enabledOnly?: boolean }): TriggerRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.eventType) { clauses.push('event_type = ?'); params.push(filter.eventType); }
    if (filter?.enabledOnly) { clauses.push('enabled = 1'); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return (this.db.prepare(`SELECT * FROM triggers ${where} ORDER BY priority DESC, created_at DESC`).all(...params) as unknown as TriggerRow[]).map(mapTrigger);
  }

  updateTrigger(id: string, patch: Partial<Pick<CreateTriggerInput, 'name' | 'eventType' | 'promptTemplate' | 'enabled' | 'rateLimitPerMin' | 'priority'>>): TriggerRecord | null {
    const current = this.getTrigger(id);
    if (!current) return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE triggers SET name = ?, event_type = ?, prompt_template = ?, enabled = ?, rate_limit_per_min = ?, priority = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.name ?? current.name,
      patch.eventType ?? current.eventType,
      patch.promptTemplate ?? current.promptTemplate,
      patch.enabled === undefined ? (current.enabled ? 1 : 0) : (patch.enabled ? 1 : 0),
      patch.rateLimitPerMin === undefined ? current.rateLimitPerMin : Math.max(1, patch.rateLimitPerMin),
      patch.priority ?? current.priority,
      now,
      id,
    );
    return this.getTrigger(id);
  }

  deleteTrigger(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM triggers WHERE id = ?').run(id).changes) > 0;
  }

  // --- Schedules ---
  createSchedule(input: CreateScheduleInput): ScheduleRecord {
    const id = input.id ?? `sch_${randomUUID()}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO schedules (id, trigger_id, cron_expr, timezone, enabled, next_run_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.triggerId, input.cronExpr, input.timezone ?? 'UTC', input.enabled === false ? 0 : 1, input.nextRunAt, now, now);
    return this.getSchedule(id)!;
  }

  getSchedule(id: string): ScheduleRecord | null {
    const row = this.db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as ScheduleRow | undefined;
    return row ? mapSchedule(row) : null;
  }

  listSchedules(): ScheduleRecord[] {
    return (this.db.prepare('SELECT * FROM schedules ORDER BY next_run_at ASC').all() as unknown as ScheduleRow[]).map(mapSchedule);
  }

  listDueSchedules(nowIso: string): ScheduleRecord[] {
    return (this.db.prepare('SELECT * FROM schedules WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at ASC').all(nowIso) as unknown as ScheduleRow[]).map(mapSchedule);
  }

  updateSchedule(id: string, patch: { cronExpr?: string; timezone?: string; enabled?: boolean; nextRunAt?: string; lastRunAt?: string }): ScheduleRecord | null {
    const current = this.getSchedule(id);
    if (!current) return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE schedules SET cron_expr = ?, timezone = ?, enabled = ?, next_run_at = ?, last_run_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.cronExpr ?? current.cronExpr,
      patch.timezone ?? current.timezone,
      patch.enabled === undefined ? (current.enabled ? 1 : 0) : (patch.enabled ? 1 : 0),
      patch.nextRunAt ?? current.nextRunAt,
      patch.lastRunAt ?? current.lastRunAt ?? null,
      now,
      id,
    );
    return this.getSchedule(id);
  }

  deleteSchedule(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM schedules WHERE id = ?').run(id).changes) > 0;
  }

  // --- Notifications ---
  createNotification(input: CreateNotificationInput): { notification: NotificationRecord; created: boolean } {
    if (input.dedupeKey) {
      const existing = this.db.prepare('SELECT * FROM notifications WHERE dedupe_key = ?').get(input.dedupeKey) as NotificationRow | undefined;
      if (existing) return { notification: mapNotification(existing), created: false };
    }
    const id = input.id ?? `ntf_${randomUUID()}`;
    const now = new Date().toISOString();
    const res = this.db.prepare(`
      INSERT OR IGNORE INTO notifications (id, dedupe_key, severity, title, body, agent_id, task_id, event_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.dedupeKey ?? null, input.severity ?? 'info', input.title, input.body ?? '', input.agentId ?? null, input.taskId ?? null, input.eventId ?? null, now);
    const row = input.dedupeKey
      ? (this.db.prepare('SELECT * FROM notifications WHERE dedupe_key = ?').get(input.dedupeKey) as unknown as NotificationRow)
      : (this.db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as unknown as NotificationRow);
    return { notification: mapNotification(row), created: Number(res.changes) > 0 };
  }

  listNotifications(filter?: { unreadOnly?: boolean; limit?: number }): NotificationRecord[] {
    const limit = Math.min(Math.max(filter?.limit ?? 50, 1), 200);
    if (filter?.unreadOnly) {
      return (this.db.prepare('SELECT * FROM notifications WHERE read_at IS NULL ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as NotificationRow[]).map(mapNotification);
    }
    return (this.db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?').all(limit) as unknown as NotificationRow[]).map(mapNotification);
  }

  getUnreadCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE read_at IS NULL').get() as { cnt: number };
    return Number(row.cnt);
  }

  markNotificationRead(id: string): NotificationRecord | null {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?').run(now, id);
    const row = this.db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as NotificationRow | undefined;
    return row ? mapNotification(row) : null;
  }

  markAllNotificationsRead(): number {
    const res = this.db.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(new Date().toISOString());
    return Number(res.changes);
  }

  deleteNotification(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM notifications WHERE id = ?').run(id).changes) > 0;
  }
}


