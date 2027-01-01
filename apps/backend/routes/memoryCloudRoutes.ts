import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPgRepos } from '../../../shared/database/cloud/cloudDatabase.ts';
import type { MemoryCategory } from '../../../modules/memory/sqliteMemoryRepo.ts';
import { canAgentWriteMemory } from '../../../shared/security/memoryPermissions.ts';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleMemoryCloudRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  const { memory, agents } = getPgRepos();

  if (method === 'GET' && path === '/api/memory') {
    const state = await memory.getState();
    sendJson(res, 200, state);
    return true;
  }

  if (method === 'GET' && path === '/api/memory/search') {
    const u = new URL(req.url || '/', 'http://localhost');
    const q = u.searchParams.get('q') ?? '';
    const entries = await memory.search(q, Number(u.searchParams.get('limit') ?? 15));
    sendJson(res, 200, { entries });
    return true;
  }

  if (method === 'PUT' && path === '/api/memory/settings') {
    const body = await readJsonBody(req);
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : await memory.isEnabled();
    const state = await memory.setEnabled(enabled);
    try { emitTaskEvent({ type: 'memory.updated', totalChars: state.totalChars, count: state.entries.length }); } catch { /* ignore */ }
    sendJson(res, 200, state);
    return true;
  }

  if (method === 'POST' && path === '/api/memory/upgrade') {
    sendJson(res, 503, unavailableInCloudPayload('memory_upgrade', 'Automatic memory upgrade currently requires local SQLite.'));
    return true;
  }

  if (method === 'POST' && path === '/api/memory/entries') {
    const body = await readJsonBody(req);
    const content = typeof body.content === 'string' ? body.content : '';
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : true;
    const sourceAgentId = typeof body.sourceAgentId === 'string' ? body.sourceAgentId.trim() : undefined;
    if (sourceAgentId && sourceAgentId !== 'user') {
      const agent = await agents.getById(sourceAgentId);
      if (agent && !canAgentWriteMemory(agent)) {
        sendJson(res, 403, { error: `Agent "${agent.name}" does not have writeMemory permission.` });
        return true;
      }
    }
    try {
      const entry = await memory.addEntry(content, enabled, {
        category: typeof body.category === 'string' ? (body.category as MemoryCategory) : undefined,
        scope: typeof body.scope === 'string' ? body.scope : undefined,
        sourceAgentId,
        relatedTaskId: typeof body.relatedTaskId === 'string' ? body.relatedTaskId : undefined,
        importance: typeof body.importance === 'number' ? body.importance : undefined,
      });
      const state = await memory.getState();
      try { emitTaskEvent({ type: 'memory.updated', totalChars: state.totalChars, count: state.entries.length }); } catch { /* ignore */ }
      sendJson(res, 201, { entry, ...state });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid memory entry.' });
    }
    return true;
  }

  const revisionsMatch = path.match(/^\/api\/memory\/entries\/([^/]+)\/revisions$/);
  if (method === 'GET' && revisionsMatch) {
    const id = decodeURIComponent(revisionsMatch[1]);
    const state = await memory.getState();
    if (!state.entries.some((e) => e.id === id)) {
      sendJson(res, 404, { error: 'Memory entry not found.' });
      return true;
    }
    sendJson(res, 200, { revisions: await memory.getRevisions(id) });
    return true;
  }

  if (method === 'DELETE' && path === '/api/memory/entries') {
    const deleted = await memory.clearAll();
    const state = await memory.getState();
    sendJson(res, 200, { ok: true, deleted, ...state });
    return true;
  }

  const entryMatch = path.match(/^\/api\/memory\/entries\/([^/]+)$/);
  if (entryMatch) {
    const id = decodeURIComponent(entryMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      try {
        const entry = await memory.updateEntry(id, {
          content: typeof body.content === 'string' ? body.content : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          category: typeof body.category === 'string' ? (body.category as MemoryCategory) : undefined,
          importance: typeof body.importance === 'number' ? body.importance : undefined,
          changedBy: typeof body.changedBy === 'string' ? body.changedBy.trim() : undefined,
        });
        if (!entry) sendJson(res, 404, { error: 'Memory entry not found.' });
        else sendJson(res, 200, { entry, ...(await memory.getState()) });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid memory entry.' });
      }
      return true;
    }
    if (method === 'DELETE') {
      const deleted = await memory.deleteEntry(id);
      if (!deleted) sendJson(res, 404, { error: 'Memory entry not found.' });
      else sendJson(res, 200, { ok: true, deleted: true, ...(await memory.getState()) });
      return true;
    }
  }

  return false;
}
