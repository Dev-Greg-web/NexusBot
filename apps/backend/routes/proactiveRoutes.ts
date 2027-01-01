import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { handleProactiveCloudRoutes } from './proactiveCloudRoutes.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import type { TriggerKind } from '../../../shared/database/repositories/proactiveInterfaces.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteProactiveRepository } from '../../../shared/database/repositories/sqliteProactiveRepo.ts';
import { getNextRunAt, isValidTimezone, validateCron } from '../../../modules/scheduler/cron.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { ingestAndEvaluateEvent } from '../../../modules/proactive/proactiveEngine.ts';
import { tickScheduler } from '../../../modules/scheduler/scheduler.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

const VALID_TRIGGER_KINDS = new Set<string>(['event', 'schedule', 'webhook', 'manual']);

export async function handleProactiveRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  const isMatch =
    path.startsWith('/api/events') ||
    path.startsWith('/api/triggers') ||
    path.startsWith('/api/schedules') ||
    path.startsWith('/api/notifications');
  if (!isMatch) return false;
  if (isCloudPostgresActive()) return handleProactiveCloudRoutes(method, path, req, res, sendJson, searchParams);
  if (getRuntimeConfig().isCloud) {
    sendJson(res, 503, unavailableInCloudPayload('proactive', 'Proactive schedules and triggers require Postgres DATABASE_URL in cloud mode.'));
    return true;
  }
  const db = getDatabase();
  const repo = new SqliteProactiveRepository(db);
  const agentRepo = new SqliteAgentRepository(db);

  // --- Events ---
  if (method === 'POST' && path === '/api/events/ingest') {
    const body = await readJsonBody(req);
    const type = typeof body.type === 'string' ? body.type.trim() : '';
    if (!type) {
      sendJson(res, 400, { error: '"type" is required.' });
      return true;
    }
    const result = ingestAndEvaluateEvent({
      dedupeKey: typeof body.dedupeKey === 'string' ? body.dedupeKey : undefined,
      type,
      source: typeof body.source === 'string' ? body.source : 'api',
      correlationId: typeof body.correlationId === 'string' ? body.correlationId : undefined,
      depth: typeof body.depth === 'number' ? body.depth : 0,
      payload: body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : {},
    });
    sendJson(res, result.duplicate ? 200 : 202, result);
    return true;
  }

  if (method === 'GET' && path === '/api/events') {
    const type = searchParams?.get('type') || undefined;
    const rawLimit = searchParams?.get('limit');
    const limit = rawLimit ? Number(rawLimit) : undefined;
    sendJson(res, 200, { events: repo.listEvents({ type, limit: limit && Number.isFinite(limit) ? limit : undefined }) });
    return true;
  }

  // --- Triggers ---
  if (method === 'GET' && path === '/api/triggers') {
    const eventType = searchParams?.get('eventType') || undefined;
    sendJson(res, 200, { triggers: repo.listTriggers({ eventType }) });
    return true;
  }

  if (method === 'POST' && path === '/api/triggers') {
    const body = await readJsonBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const eventType = typeof body.eventType === 'string' ? body.eventType.trim() : '';
    const targetAgentId = typeof body.targetAgentId === 'string' ? body.targetAgentId.trim() : '';
    const promptTemplate = typeof body.promptTemplate === 'string' ? body.promptTemplate.trim() : '';
    if (!name || !eventType || !targetAgentId || !promptTemplate) {
      sendJson(res, 400, { error: '"name", "eventType", "targetAgentId", and "promptTemplate" are required.' });
      return true;
    }
    if (!agentRepo.getById(targetAgentId)) {
      sendJson(res, 404, { error: 'Target agent not found.' });
      return true;
    }
    const kind = typeof body.kind === 'string' && VALID_TRIGGER_KINDS.has(body.kind)
      ? (body.kind as TriggerKind)
      : 'event';
    const trigger = repo.createTrigger({
      name,
      kind,
      eventType,
      targetAgentId,
      promptTemplate,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      rateLimitPerMin: typeof body.rateLimitPerMin === 'number' ? body.rateLimitPerMin : 10,
      priority: typeof body.priority === 'number' ? body.priority : 0,
    });
    sendJson(res, 201, { trigger });
    return true;
  }

  const triggerMatch = path.match(/^\/api\/triggers\/([^/]+)$/);
  if (triggerMatch) {
    const id = decodeURIComponent(triggerMatch[1]);
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = repo.updateTrigger(id, {
        name: typeof body.name === 'string' ? body.name.trim() : undefined,
        eventType: typeof body.eventType === 'string' ? body.eventType.trim() : undefined,
        promptTemplate: typeof body.promptTemplate === 'string' ? body.promptTemplate.trim() : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        rateLimitPerMin: typeof body.rateLimitPerMin === 'number' ? body.rateLimitPerMin : undefined,
        priority: typeof body.priority === 'number' ? body.priority : undefined,
      });
      if (!updated) sendJson(res, 404, { error: 'Trigger not found.' });
      else sendJson(res, 200, { trigger: updated });
      return true;
    }
    if (method === 'DELETE') {
      const deleted = repo.deleteTrigger(id);
      if (!deleted) sendJson(res, 404, { error: 'Trigger not found.' });
      else sendJson(res, 200, { ok: true });
      return true;
    }
  }

  // --- Schedules ---
  if (method === 'GET' && path === '/api/schedules') {
    const schedules = repo.listSchedules();
    const triggers = repo.listTriggers();
    const triggerMap = new Map(triggers.map((t) => [t.id, t]));
    sendJson(res, 200, {
      schedules: schedules.map((s) => ({ ...s, trigger: triggerMap.get(s.triggerId) ?? null })),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/schedules/tick') {
    sendJson(res, 200, tickScheduler());
    return true;
  }

  if (method === 'POST' && path === '/api/schedules') {
    const body = await readJsonBody(req);
    const cronExpr = typeof body.cronExpr === 'string' ? body.cronExpr.trim() : '';
    const check = validateCron(cronExpr);
    if (!check.ok) {
      sendJson(res, 400, { error: `Invalid cron expression: ${check.error}` });
      return true;
    }

    let triggerId = typeof body.triggerId === 'string' ? body.triggerId.trim() : '';
    if (!triggerId) {
      // Allow creating a schedule + inline trigger in a single request
      const targetAgentId = typeof body.targetAgentId === 'string' ? body.targetAgentId.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const promptTemplate = typeof body.promptTemplate === 'string' ? body.promptTemplate.trim() : '';
      if (!targetAgentId || !name || !promptTemplate) {
        sendJson(res, 400, { error: 'Provide either "triggerId" or ("name", "targetAgentId", "promptTemplate").' });
        return true;
      }
      if (!agentRepo.getById(targetAgentId)) {
        sendJson(res, 404, { error: 'Target agent not found.' });
        return true;
      }
      const trigger = repo.createTrigger({
        name,
        kind: 'schedule',
        eventType: typeof body.eventType === 'string' && body.eventType.trim() ? body.eventType.trim() : 'schedule.fired',
        targetAgentId,
        promptTemplate,
        enabled: true,
        rateLimitPerMin: typeof body.rateLimitPerMin === 'number' ? body.rateLimitPerMin : 5,
        priority: typeof body.priority === 'number' ? body.priority : 0,
      });
      triggerId = trigger.id;
    } else if (!repo.getTrigger(triggerId)) {
      sendJson(res, 404, { error: 'Trigger not found.' });
      return true;
    }

    const timezone = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC';
    if (!isValidTimezone(timezone)) {
      sendJson(res, 400, { error: `Invalid IANA timezone: "${timezone}".` });
      return true;
    }
    const nextRunAt = getNextRunAt(cronExpr, new Date(), timezone).toISOString();
    const schedule = repo.createSchedule({
      triggerId,
      cronExpr,
      timezone,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      nextRunAt,
    });
    sendJson(res, 201, { schedule, trigger: repo.getTrigger(triggerId) });
    return true;
  }

  const scheduleMatch = path.match(/^\/api\/schedules\/([^/]+)$/);
  if (scheduleMatch) {
    const id = decodeURIComponent(scheduleMatch[1]);
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const existing = repo.listSchedules().find((s) => s.id === id);
      if (!existing) { sendJson(res, 404, { error: 'Schedule not found.' }); return true; }
      const cronExpr = typeof body.cronExpr === 'string' ? body.cronExpr.trim() : undefined;
      if (cronExpr) {
        const check = validateCron(cronExpr);
        if (!check.ok) {
          sendJson(res, 400, { error: `Invalid cron expression: ${check.error}` });
          return true;
        }
      }
      const nextTimezone = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : existing.timezone;
      if (!isValidTimezone(nextTimezone)) {
        sendJson(res, 400, { error: `Invalid IANA timezone: "${nextTimezone}".` });
        return true;
      }
      const nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
      let nextRunAt: string | undefined;
      if (cronExpr || nextTimezone !== existing.timezone || (nextEnabled === true && !existing.enabled)) {
        nextRunAt = getNextRunAt(cronExpr ?? existing.cronExpr, new Date(), nextTimezone).toISOString();
      }
      const updated = repo.updateSchedule(id, {
        cronExpr,
        timezone: nextTimezone,
        enabled: nextEnabled,
        nextRunAt,
      });
      if (!updated) sendJson(res, 404, { error: 'Schedule not found.' });
      else sendJson(res, 200, { schedule: updated });
      return true;
    }
    if (method === 'DELETE') {
      const deleted = repo.deleteSchedule(id);
      if (!deleted) sendJson(res, 404, { error: 'Schedule not found.' });
      else sendJson(res, 200, { ok: true });
      return true;
    }
  }

  // --- Notifications ---
  if (method === 'GET' && path === '/api/notifications') {
    const unreadOnly = searchParams?.get('unreadOnly') === '1' || searchParams?.get('unreadOnly') === 'true';
    const rawLimit = searchParams?.get('limit');
    const limit = rawLimit ? Number(rawLimit) : undefined;
    sendJson(res, 200, {
      notifications: repo.listNotifications({ unreadOnly, limit: limit && Number.isFinite(limit) ? limit : undefined }),
      unreadCount: repo.getUnreadCount(),
    });
    return true;
  }

  if (method === 'POST' && path === '/api/notifications/read-all') {
    const updated = repo.markAllNotificationsRead();
    sendJson(res, 200, { ok: true, updated, unreadCount: repo.getUnreadCount() });
    return true;
  }

  const readMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (method === 'POST' && readMatch) {
    const id = decodeURIComponent(readMatch[1]);
    const notification = repo.markNotificationRead(id);
    if (!notification) sendJson(res, 404, { error: 'Notification not found.' });
    else {
      emitTaskEvent({ type: 'notification.read', id });
      sendJson(res, 200, { notification, unreadCount: repo.getUnreadCount() });
    }
    return true;
  }

  const deleteNotifMatch = path.match(/^\/api\/notifications\/([^/]+)$/);
  if (method === 'DELETE' && deleteNotifMatch) {
    const id = decodeURIComponent(deleteNotifMatch[1]);
    const deleted = repo.deleteNotification(id);
    if (!deleted) sendJson(res, 404, { error: 'Notification not found.' });
    else sendJson(res, 200, { ok: true, unreadCount: repo.getUnreadCount() });
    return true;
  }

  return false;
}

