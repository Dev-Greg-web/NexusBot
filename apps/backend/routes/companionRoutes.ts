import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import {
  DEFAULT_COMPANION_SETTINGS,
  SqliteActivityRepository,
  type CompanionSettings,
} from '../../../shared/database/repositories/activityRepo.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { isAuthorizedCompanionRequest } from '../../../shared/security/companionAuth.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleCompanionRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  const isDockPath = path === '/api/dock/settings' || path === '/api/dock/settings/reset';
  const isCompanionPath =
    isDockPath ||
    path === '/api/activity/snapshot' ||
    path === '/api/activity/events' ||
    path === '/api/companion/settings';
  if (!isCompanionPath) return false;

  if (!isAuthorizedCompanionRequest(req)) {
    sendJson(res, 401, { error: 'Unauthorized companion request.' });
    return true;
  }

  if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('companion', 'Companion dock and activity snapshot require local SQLite and are unavailable in cloud mode.'));
    return true;
  }

  const repo = new SqliteActivityRepository(getDatabase());

  if (isDockPath) {
    if (method === 'GET' && path === '/api/dock/settings') {
      sendJson(res, 200, { settings: repo.getCompanionSettings() });
      return true;
    }
    if (method === 'PUT' && path === '/api/dock/settings') {
      const body = await readJsonBody(req);
      const settings = repo.updateCompanionSettings(body as Partial<CompanionSettings>);
      emitTaskEvent({ type: 'companion.settings.updated', settings });
      sendJson(res, 200, { settings });
      return true;
    }
    if (method === 'POST' && path === '/api/dock/settings/reset') {
      const settings = repo.updateCompanionSettings({ ...DEFAULT_COMPANION_SETTINGS });
      emitTaskEvent({ type: 'companion.settings.updated', settings });
      sendJson(res, 200, { settings });
      return true;
    }
    return false;
  }

  if (method === 'GET' && path === '/api/activity/snapshot') {
    sendJson(res, 200, repo.getSnapshot());
    return true;
  }

  if (method === 'GET' && path === '/api/activity/events') {
    const rawSince = searchParams?.get('sinceSeq') ?? '0';
    const sinceSeq = Number(rawSince);
    const rawLimit = searchParams?.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 100;
    const events = repo.listEventsSince(Number.isFinite(sinceSeq) ? sinceSeq : 0, limit);
    sendJson(res, 200, { events, latestSeq: repo.getLatestSeq() });
    return true;
  }

  if (method === 'GET' && path === '/api/companion/settings') {
    sendJson(res, 200, { settings: repo.getCompanionSettings() });
    return true;
  }

  if (method === 'PUT' && path === '/api/companion/settings') {
    const body = await readJsonBody(req);
    const settings = repo.updateCompanionSettings(body as Partial<CompanionSettings>);
    emitTaskEvent({ type: 'companion.settings.updated', settings });
    sendJson(res, 200, { settings });
    return true;
  }

  return false;
}

