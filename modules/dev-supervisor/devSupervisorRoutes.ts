import type { IncomingMessage, ServerResponse } from 'node:http';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { runDevSupervisorJob } from './devSupervisorService.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleDevSupervisorRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method !== 'POST' || pathname !== '/api/dev-supervisor/run') return false;
  const b = await readJsonBody(req);
  const repoDir = String(b.repoDir ?? '').trim();
  const taskPrompt = String(b.taskPrompt ?? '').trim();
  const branchSlug = String(b.branchSlug ?? '').trim();
  if (!repoDir || !taskPrompt || !branchSlug) {
    sendJson(res, 400, { error: 'repoDir, taskPrompt, and branchSlug are required.' });
    return true;
  }
  const settings = computerUseService.getSettings();
  try {
    const result = await runDevSupervisorJob(
      { repoDir, taskPrompt, branchSlug, cli: b.cli === 'codex' ? 'codex' : 'agy' },
      { approvedDirs: settings.approvedDirs, allowAllUserDirs: settings.allowAllUserDirs },
    );
    sendJson(res, 501, { ...result, status: 'not_implemented' });
  } catch (err) {
    sendJson(res, 403, { ok: false, error: err instanceof Error ? err.message : 'Path rejected.' });
  }
  return true;
}
