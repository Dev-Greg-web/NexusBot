import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPgRepos } from '../../../shared/database/cloud/cloudDatabase.ts';
import { unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleProactiveCloudRoutes(
  method: string,
  path: string,
  _req: IncomingMessage,
  res: ServerResponse,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  const pgEv = getPgRepos().proactiveEvents;
  if (method === 'GET' && path === '/api/events') {
    const limit = searchParams?.get('limit');
    sendJson(res, 200, { events: await pgEv.listEvents({ type: searchParams?.get('type') || undefined, limit: limit ? Number(limit) : undefined }) });
    return true;
  }
  if (method === 'GET' && path === '/api/triggers') {
    sendJson(res, 200, { triggers: await pgEv.listTriggers(searchParams?.get('eventType') || undefined) });
    return true;
  }
  if (method === 'GET' && path === '/api/schedules') {
    sendJson(res, 200, { schedules: await pgEv.listSchedules() });
    return true;
  }
  if (method === 'GET' && path === '/api/notifications') {
    const limit = searchParams?.get('limit');
    sendJson(res, 200, { notifications: await pgEv.listNotifications(limit ? Number(limit) : undefined) });
    return true;
  }
  const readMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (method === 'POST' && readMatch) {
    const ok = await pgEv.markNotificationRead(decodeURIComponent(readMatch[1]));
    sendJson(res, ok ? 200 : 404, { ok });
    return true;
  }
  sendJson(res, 503, unavailableInCloudPayload('proactive', 'Proactive write action requires local SQLite engine.'));
  return true;
}
