import type { IncomingMessage, ServerResponse } from 'node:http';
import { getDatabase } from '../../shared/database/db/connection.ts';
import {
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  updateWorkspace,
} from './workspaceRepo.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleWorkspaceRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/workspaces')) return false;
  const db = getDatabase();

  if (method === 'GET' && pathname === '/api/workspaces') {
    sendJson(res, 200, { workspaces: listWorkspaces(db) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/workspaces') {
    const b = await readJsonBody(req);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name) {
      sendJson(res, 400, { error: 'Pole "name" jest wymagane.' });
      return true;
    }
    const workspace = createWorkspace(db, {
      name,
      icon: typeof b.icon === 'string' ? b.icon : undefined,
      color: typeof b.color === 'string' ? b.color : undefined,
      defaultDir: typeof b.defaultDir === 'string' ? b.defaultDir : null,
      defaultNotebookId: typeof b.defaultNotebookId === 'string' ? b.defaultNotebookId : null,
      favoriteBotIds: Array.isArray(b.favoriteBotIds) ? b.favoriteBotIds.map(String) : [],
      memoryTag: typeof b.memoryTag === 'string' ? b.memoryTag : null,
    });
    sendJson(res, 201, { workspace });
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/workspaces\/([^/]+)$/);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]);
    if (method === 'PUT') {
      const b = await readJsonBody(req);
      const updated = updateWorkspace(db, id, {
        name: typeof b.name === 'string' ? b.name : undefined,
        icon: typeof b.icon === 'string' ? b.icon : undefined,
        color: typeof b.color === 'string' ? b.color : undefined,
        defaultDir: b.defaultDir === undefined ? undefined : (typeof b.defaultDir === 'string' ? b.defaultDir : null),
        defaultNotebookId: b.defaultNotebookId === undefined ? undefined : (typeof b.defaultNotebookId === 'string' ? b.defaultNotebookId : null),
        favoriteBotIds: Array.isArray(b.favoriteBotIds) ? b.favoriteBotIds.map(String) : undefined,
        memoryTag: b.memoryTag === undefined ? undefined : (typeof b.memoryTag === 'string' ? b.memoryTag : null),
      });
      if (!updated) {
        sendJson(res, 404, { error: 'Przestrzeń nie istnieje.' });
        return true;
      }
      sendJson(res, 200, { workspace: updated });
      return true;
    }
    if (method === 'DELETE') {
      const result = deleteWorkspace(db, id);
      if (!result.ok) {
        sendJson(res, result.status ?? 400, { error: result.error });
        return true;
      }
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}
