import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { PgAgentRepository, PgMessageRepository } from '../../../shared/database/cloud/pgCoreRepos.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import type { AgentRecord, ImportLocalStoragePayload } from '../../../shared/database/repositories/interfaces.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMessageRepository } from '../../../shared/database/repositories/sqliteMessageRepo.ts';
import { delegateToBot } from '../../../modules/agents/botDelegation.ts';
import { isProtectedSystemAgent } from '../../../modules/orchestrator/systemOrchestrator.ts';
import { markMessageDeleted, markThreadDeleted } from './chatRouteHelpers.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleDurableRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  searchParams?: URLSearchParams,
): Promise<boolean> {
  if (!path.startsWith('/api/agents')) return false;
  const usePg = isCloudPostgresActive();
  const db = usePg ? null : getDatabase();
  const agentRepo = db ? new SqliteAgentRepository(db) : null;
  const messageRepo = db ? new SqliteMessageRepository(db) : null;
  const pgAgents = usePg ? new PgAgentRepository() : null;
  const pgMessages = usePg ? new PgMessageRepository() : null;

  const getAgent = async (id: string): Promise<AgentRecord | null> =>
    pgAgents ? pgAgents.getById(id) : agentRepo!.getById(id);

  if (method === 'GET' && path === '/api/agents') {
    const agents = pgAgents ? await pgAgents.list() : agentRepo!.list();
    sendJson(res, 200, { agents });
    return true;
  }

  if (method === 'POST' && path === '/api/agents') {
    const body = await readJsonBody(req);
    try {
      const agent = pgAgents
        ? await pgAgents.create(body as Partial<AgentRecord>)
        : agentRepo!.create(body as Partial<AgentRecord>);
      sendJson(res, 201, { agent });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid agent payload.' });
    }
    return true;
  }

  if (method === 'POST' && path === '/api/agents/delegate') {
    if (!db || !agentRepo) {
      sendJson(res, 503, { error: 'Direct SQLite delegation is unavailable while Postgres cloud adapter is active.' });
      return true;
    }
    const body = await readJsonBody(req);
    const fromBotId = typeof body.fromBotId === 'string' ? body.fromBotId.trim() : '';
    const targetBotId = typeof body.targetBotId === 'string' ? body.targetBotId.trim() : '';
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    const fromBot = agentRepo.getById(fromBotId);
    if (!fromBot || !targetBotId || !task) {
      sendJson(res, 400, { error: 'fromBotId, targetBotId, and task are required.' });
      return true;
    }
    const delegation = await delegateToBot({ db, fromBot, targetIdentifier: targetBotId, task });
    sendJson(res, 200, { ok: delegation.status === 'done', delegation });
    return true;
  }

  if (method === 'POST' && path === '/api/agents/import-localstorage') {
    if (!agentRepo) {
      const agents = pgAgents ? await pgAgents.list() : [];
      sendJson(res, 200, {
        ok: true,
        skipped: true,
        report: { importedAgents: 0, skippedAgents: 0, importedMessages: 0, skippedMessages: 0, errors: [] },
        agents,
      });
      return true;
    }
    const body = await readJsonBody(req);
    if (!Array.isArray(body.bots)) {
      sendJson(res, 400, { error: 'Expected "bots" array in import payload.' });
      return true;
    }
    const payload: ImportLocalStoragePayload = {
      bots: body.bots,
      messagesByBot:
        body.messagesByBot && typeof body.messagesByBot === 'object' && !Array.isArray(body.messagesByBot)
          ? (body.messagesByBot as Record<string, unknown[]>)
          : undefined,
    };
    const report = agentRepo.importBatch(payload);
    sendJson(res, 200, { ok: true, report, agents: agentRepo.list() });
    return true;
  }

  const threadsMatch = path.match(/^\/api\/agents\/([^/]+)\/threads$/);
  if (threadsMatch && method === 'GET') {
    const agentId = decodeURIComponent(threadsMatch[1]);
    if (!(await getAgent(agentId))) { sendJson(res, 404, { error: 'Agent not found.' }); return true; }
    const threads = pgMessages
      ? await pgMessages.listThreadsByAgent(agentId)
      : messageRepo!.listThreadsByAgent(agentId);
    sendJson(res, 200, { threads });
    return true;
  }

  const singleMessageMatch = path.match(/^\/api\/agents\/([^/]+)\/messages\/([^/]+)$/);
  if (singleMessageMatch && method === 'PUT') {
    const agentId = decodeURIComponent(singleMessageMatch[1]);
    const messageId = decodeURIComponent(singleMessageMatch[2]);
    if (!(await getAgent(agentId))) { sendJson(res, 404, { error: 'Agent not found.' }); return true; }
    const body = await readJsonBody(req);
    const content = typeof body.content === 'string' ? body.content : '';
    if (!content.trim()) { sendJson(res, 400, { error: 'Message content is required.' }); return true; }
    const updated = pgMessages
      ? await pgMessages.updateContentById(agentId, messageId, content)
      : messageRepo!.updateById(messageId, { content });
    if (!updated) { sendJson(res, 404, { error: 'Message not found.' }); return true; }
    sendJson(res, 200, { ok: true, message: updated });
    return true;
  }
  if (singleMessageMatch && method === 'DELETE') {
    const agentId = decodeURIComponent(singleMessageMatch[1]);
    const messageId = decodeURIComponent(singleMessageMatch[2]);
    if (!(await getAgent(agentId))) { sendJson(res, 404, { error: 'Agent not found.' }); return true; }
    const deleted = pgMessages
      ? await pgMessages.deleteById(agentId, messageId)
      : messageRepo!.deleteById(agentId, messageId);
    markMessageDeleted(messageId);
    sendJson(res, 200, { ok: true, deleted });
    return true;
  }

  const messagesMatch = path.match(/^\/api\/agents\/([^/]+)\/messages$/);
  if (messagesMatch) {
    const agentId = decodeURIComponent(messagesMatch[1]);
    if (!(await getAgent(agentId))) {
      if (usePg && method === 'GET') { sendJson(res, 200, { messages: [] }); return true; }
      sendJson(res, 404, { error: 'Agent not found.' });
      return true;
    }
    if (method === 'GET') {
      const rawLimit = searchParams?.get('limit');
      const limit = rawLimit ? Number(rawLimit) : undefined;
      const safeLimit = limit && Number.isFinite(limit) && limit > 0 ? limit : undefined;
      const chatKey = searchParams?.get('chatKey')?.trim() || undefined;
      const messages = pgMessages
        ? await pgMessages.listByAgent(agentId, safeLimit, chatKey)
        : messageRepo!.listByAgent(agentId, safeLimit, chatKey);
      sendJson(res, 200, { messages });
      return true;
    }
    if (method === 'DELETE') {
      const chatKey = searchParams?.get('chatKey')?.trim() || undefined;
      const deleted = pgMessages
        ? await pgMessages.clearByAgent(agentId, chatKey)
        : messageRepo!.clearByAgent(agentId, chatKey);
      markThreadDeleted(agentId, chatKey);
      sendJson(res, 200, { ok: true, deleted });
      return true;
    }
  }

  const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
  if (agentMatch) {
    const agentId = decodeURIComponent(agentMatch[1]);
    if (method === 'GET') {
      const agent = await getAgent(agentId);
      if (!agent) sendJson(res, 404, { error: 'Agent not found.' });
      else sendJson(res, 200, { agent });
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = pgAgents
        ? await pgAgents.update(agentId, body as Partial<AgentRecord>)
        : agentRepo!.update(agentId, body as Partial<AgentRecord>);
      if (!updated) sendJson(res, 404, { error: 'Agent not found.' });
      else sendJson(res, 200, { agent: updated });
      return true;
    }
    if (method === 'DELETE') {
      const existing = await getAgent(agentId);
      if (!existing) { sendJson(res, 404, { error: 'Agent not found.' }); return true; }
      if (isProtectedSystemAgent(agentId, existing)) {
        sendJson(res, 403, { error: 'System Orchestrator cannot be deleted.' });
        return true;
      }
      const ok = pgAgents ? await pgAgents.delete(agentId) : agentRepo!.delete(agentId);
      if (!ok) sendJson(res, 404, { error: 'Agent not found.' });
      else sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}
