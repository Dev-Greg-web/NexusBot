import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPgRepos, isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { ProactivePulseRepository } from '../../../modules/proactive/proactivePulseRepo.ts';
import { runChatSignalAnalyzer } from '../../../modules/proactive/chatSignalAnalyzer.ts';
import { runProactiveHeartbeat } from '../../../modules/proactive/proactiveHeartbeat.ts';
import { acceptProposal, dismissProposal } from '../../../modules/proactive/proactiveProposalExecutor.ts';
import { handleProactiveWatcherRoutes } from './proactiveWatcherRoutes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export function verifyCronSecret(req: IncomingMessage): boolean {
  const expected = process.env.NEXUS_CRON_SECRET?.trim();
  if (!expected) return false;
  const header = req.headers['x-nexus-cron-secret'];
  const actual = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function handleProactivePulseRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method === 'POST' && pathname === '/api/cron/tick') {
    if (!verifyCronSecret(req)) {
      sendJson(res, 403, { error: 'Invalid or missing X-Nexus-Cron-Secret.' });
      return true;
    }
    if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
      sendJson(res, 503, unavailableInCloudPayload('proactive_pulse', 'Proactive Pulse cron requires local SQLite and is unavailable in cloud mode.'));
      return true;
    }
    const db = getDatabase();
    const analyzer = await runChatSignalAnalyzer({ db });
    const heartbeat = runProactiveHeartbeat({ db });
    sendJson(res, 200, {
      ok: true,
      analyzedAgents: analyzer.analyzedAgents,
      createdSignals: analyzer.createdSignals.length,
      createdProposals: heartbeat.createdProposals.length,
      skippedReason: heartbeat.skippedReason,
    });
    return true;
  }

  if (!pathname.startsWith('/api/proactive/')) return false;
  if (pathname.startsWith('/api/proactive/watchers')) {
    return handleProactiveWatcherRoutes(method, pathname, req, res, readJsonBody, sendJson);
  }
  if (isCloudPostgresActive()) {
    const pgRepo = getPgRepos().proactivePulse;
    if (pathname === '/api/proactive/settings') {
      if (method === 'GET') { sendJson(res, 200, { settings: await pgRepo.getSettings() }); return true; }
      if (method === 'PUT') { sendJson(res, 200, { settings: await pgRepo.updateSettings(await readJsonBody(req)) }); return true; }
    }
    if (method === 'GET' && pathname === '/api/proactive/signals') {
      sendJson(res, 200, { signals: await pgRepo.listSignals() }); return true;
    }
    if (method === 'GET' && pathname === '/api/proactive/proposals') {
      sendJson(res, 200, { proposals: await pgRepo.listProposals() }); return true;
    }
    const pgAccept = pathname.match(/^\/api\/proactive\/proposals\/([^/]+)\/accept$/);
    if (method === 'POST' && pgAccept) {
      const result = await pgRepo.acceptProposal(decodeURIComponent(pgAccept[1]));
      sendJson(res, result.status ?? (result.ok ? 200 : 404), result);
      return true;
    }
    const pgDismiss = pathname.match(/^\/api\/proactive\/proposals\/([^/]+)\/dismiss$/);
    if (method === 'POST' && pgDismiss) {
      const b = await readJsonBody(req);
      const result = await pgRepo.dismissProposal(decodeURIComponent(pgDismiss[1]), typeof b.note === 'string' ? b.note : undefined);
      sendJson(res, result.ok ? 200 : 404, result);
      return true;
    }
    sendJson(res, 503, unavailableInCloudPayload('proactive_pulse', 'This Proactive Pulse action requires local SQLite analyzer.'));
    return true;
  }
  if (getRuntimeConfig().isCloud) {
    sendJson(res, 503, unavailableInCloudPayload('proactive_pulse', 'Proactive Pulse in cloud requires Postgres DATABASE_URL.'));
    return true;
  }
  const db = getDatabase();
  const repo = new ProactivePulseRepository(db);

  if (pathname === '/api/proactive/settings') {
    if (method === 'GET') {
      sendJson(res, 200, { settings: repo.getSettings() });
      return true;
    }
    if (method === 'PUT') {
      const b = await readJsonBody(req);
      sendJson(res, 200, { settings: repo.updateSettings(b) });
      return true;
    }
  }
  if (method === 'GET' && pathname === '/api/proactive/signals') {
    sendJson(res, 200, { signals: repo.listSignals() });
    return true;
  }
  if (method === 'GET' && pathname === '/api/proactive/proposals') {
    sendJson(res, 200, { proposals: repo.listProposals() });
    return true;
  }
  if (method === 'POST' && pathname === '/api/proactive/analyze-now') {
    const result = await runChatSignalAnalyzer({ db, ignoreMinMessages: true });
    sendJson(res, 200, result);
    return true;
  }
  if (method === 'POST' && pathname === '/api/proactive/heartbeat-now') {
    const b = await readJsonBody(req);
    const result = runProactiveHeartbeat({ db, ignoreQuietHours: Boolean(b.ignoreQuietHours) });
    sendJson(res, 200, result);
    return true;
  }

  const acceptMatch = pathname.match(/^\/api\/proactive\/proposals\/([^/]+)\/accept$/);
  if (method === 'POST' && acceptMatch) {
    const result = acceptProposal(db, decodeURIComponent(acceptMatch[1]));
    sendJson(res, result.ok ? 200 : 404, result);
    return true;
  }
  const dismissMatch = pathname.match(/^\/api\/proactive\/proposals\/([^/]+)\/dismiss$/);
  if (method === 'POST' && dismissMatch) {
    const b = await readJsonBody(req);
    const result = dismissProposal(db, decodeURIComponent(dismissMatch[1]), typeof b.note === 'string' ? b.note : undefined);
    sendJson(res, result.ok ? 200 : 404, result);
    return true;
  }

  return false;
}
