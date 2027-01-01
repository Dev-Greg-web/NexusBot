import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { CustomSkillRepository, parseSkillMarkdown } from '../../../modules/skills/customSkillRepo.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleSkillRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/skills')) return false;
  if (getRuntimeConfig().isCloud || isCloudPostgresActive()) {
    sendJson(res, 503, unavailableInCloudPayload('skills', 'Custom skills require local SQLite and are unavailable in cloud mode.'));
    return true;
  }
  const repo = new CustomSkillRepository(getDatabase());

  if (method === 'GET' && pathname === '/api/skills') {
    sendJson(res, 200, { skills: repo.list() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/skills/import-md') {
    const b = await readJsonBody(req);
    const md = String(b.markdown ?? b.content ?? '');
    if (!md.trim()) { sendJson(res, 400, { error: 'markdown content is required.' }); return true; }
    const parsed = parseSkillMarkdown(md);
    const skill = repo.create(parsed);
    sendJson(res, 201, { skill });
    return true;
  }

  if (method === 'POST' && pathname === '/api/skills') {
    const b = await readJsonBody(req);
    const name = String(b.name ?? '').trim();
    const command = String(b.command ?? '').trim();
    const instructions = String(b.instructions ?? '').trim();
    if (!name || !command || !instructions) {
      sendJson(res, 400, { error: 'name, command, and instructions are required.' });
      return true;
    }
    const skill = repo.create({
      name,
      command,
      description: typeof b.description === 'string' ? b.description : undefined,
      tools: Array.isArray(b.tools) ? b.tools.map(String) : undefined,
      instructions,
    });
    sendJson(res, 201, { skill });
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
  if (itemMatch && method === 'DELETE') {
    sendJson(res, 200, { ok: repo.delete(itemMatch[1]) });
    return true;
  }

  return false;
}
