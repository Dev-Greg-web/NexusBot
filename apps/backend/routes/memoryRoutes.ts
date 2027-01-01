import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { handleMemoryCloudRoutes } from './memoryCloudRoutes.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { SqliteAgentRepository } from '../../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository, type MemoryCategory } from '../../../modules/memory/sqliteMemoryRepo.ts';
import { canAgentWriteMemory } from '../../../shared/security/memoryPermissions.ts';
import type { RouteRequest } from '../../../modules/router/router.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { runUpgradeMemory } from '../../../modules/skills/upgradeMemory.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

function notifyMemoryUpdated(repo: SqliteMemoryRepository): void {
  const s = repo.getState();
  try {
    emitTaskEvent({ type: 'memory.updated', totalChars: s.totalChars, count: s.entries.length });
  } catch {
    // Ignore broadcast failure
  }
}

export async function handleMemoryRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!path.startsWith('/api/memory')) return false;
  if (isCloudPostgresActive()) {
    return handleMemoryCloudRoutes(method, path, req, res, readJsonBody, sendJson);
  }
  if (getRuntimeConfig().isCloud) {
    sendJson(res, 503, unavailableInCloudPayload('memory', 'Cloud memory requires Postgres DATABASE_URL.'));
    return true;
  }
  const db = getDatabase();
  const repo = new SqliteMemoryRepository(db);

  if (method === 'GET' && path === '/api/memory') {
    const state = repo.getState();
    sendJson(res, 200, { ...state, entries: repo.annotateSignals(state.entries) });
    return true;
  }

  if (method === 'PUT' && path === '/api/memory/settings') {
    const body = await readJsonBody(req);
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : repo.isEnabled();
    const state = repo.setEnabled(enabled);
    notifyMemoryUpdated(repo);
    sendJson(res, 200, state);
    return true;
  }

  if (method === 'POST' && path === '/api/memory/upgrade') {
    const body = await readJsonBody(req);
    const botId = typeof body.botId === 'string' ? body.botId : 'unknown';
    const agent = botId !== 'unknown' ? new SqliteAgentRepository(db).getById(botId) : null;
    if (agent && !canAgentWriteMemory(agent)) {
      sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
      return true;
    }
    const botName = typeof body.botName === 'string' ? body.botName : 'NEXUS';
    const result = await runUpgradeMemory({
      db,
      botId,
      botName,
      chatKey: typeof body.chatKey === 'string' ? body.chatKey : undefined,
      hint: typeof body.hint === 'string' ? body.hint : undefined,
      routeConfig: {
        botId,
        botName,
        mode: body.mode === 'auto_fallback' || body.mode === 'free_pool' ? body.mode : 'manual',
        primary: (body.primary as RouteRequest['primary']) ?? null,
        fallbacks: Array.isArray(body.fallbacks) ? (body.fallbacks as RouteRequest['fallbacks']) : [],
        freePoolIds: Array.isArray(body.freePoolIds) ? (body.freePoolIds as string[]) : [],
        useOpenRouterFreeAuto: Boolean(body.useOpenRouterFreeAuto),
        params: { temperature: 0.2, maxTokens: 1024 },
      },
    });
    sendJson(res, 200, { ok: true, ...result, ...repo.getState() });
    return true;
  }

  if (method === 'POST' && path === '/api/memory/entries') {
    const body = await readJsonBody(req);
    const content = typeof body.content === 'string' ? body.content : '';
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : true;
    const sourceAgentId = typeof body.sourceAgentId === 'string' ? body.sourceAgentId.trim() : undefined;
    if (sourceAgentId && sourceAgentId !== 'user') {
      const agent = new SqliteAgentRepository(db).getById(sourceAgentId);
      if (agent && !canAgentWriteMemory(agent)) {
        sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
        return true;
      }
    }
    try {
      const entry = repo.addEntry(content, enabled, {
        category: typeof body.category === 'string' ? (body.category as MemoryCategory) : undefined,
        scope: typeof body.scope === 'string' ? body.scope : undefined,
        sourceAgentId,
        relatedTaskId: typeof body.relatedTaskId === 'string' ? body.relatedTaskId : undefined,
        importance: typeof body.importance === 'number' ? body.importance : undefined,
      });
      notifyMemoryUpdated(repo);
      const state = repo.getState();
      sendJson(res, 201, { entry, ...state, entries: repo.annotateSignals(state.entries) });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid memory entry.' });
    }
    return true;
  }

  const revisionsMatch = path.match(/^\/api\/memory\/entries\/([^/]+)\/revisions$/);
  if (method === 'GET' && revisionsMatch) {
    const id = decodeURIComponent(revisionsMatch[1]);
    if (!repo.getState().entries.some((e) => e.id === id)) {
      sendJson(res, 404, { error: 'Memory entry not found.' });
      return true;
    }
    sendJson(res, 200, { revisions: repo.getRevisions(id) });
    return true;
  }

  if (method === 'DELETE' && path === '/api/memory/entries') {
    const deleted = repo.clearAll();
    notifyMemoryUpdated(repo);
    sendJson(res, 200, { ok: true, deleted, ...repo.getState() });
    return true;
  }

  const entryMatch = path.match(/^\/api\/memory\/entries\/([^/]+)$/);
  if (entryMatch) {
    const id = decodeURIComponent(entryMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      try {
        const changedBy = typeof body.changedBy === 'string' ? body.changedBy.trim() : undefined;
        if (changedBy && changedBy !== 'user') {
          const agent = new SqliteAgentRepository(db).getById(changedBy);
          if (agent && !canAgentWriteMemory(agent)) {
            sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
            return true;
          }
        }
        const entry = repo.updateEntry(id, {
          content: typeof body.content === 'string' ? body.content : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          category: typeof body.category === 'string' ? (body.category as MemoryCategory) : undefined,
          importance: typeof body.importance === 'number' ? body.importance : undefined,
          changedBy,
        });
        if (!entry) sendJson(res, 404, { error: 'Memory entry not found.' });
        else {
          notifyMemoryUpdated(repo);
          const state = repo.getState();
          sendJson(res, 200, { entry, ...state, entries: repo.annotateSignals(state.entries) });
        }
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid memory entry.' });
      }
      return true;
    }
    if (method === 'DELETE') {
      const deleted = repo.deleteEntry(id);
      if (!deleted) sendJson(res, 404, { error: 'Memory entry not found.' });
      else { notifyMemoryUpdated(repo); sendJson(res, 200, { ok: true, deleted: true, ...repo.getState() }); }
      return true;
    }
  }

  return false;
}

