import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { chromeAuthBarrier } from '../../../modules/browser/chromeAuthBarrier.ts';
import { chromeSessionManager } from '../../../modules/browser/chromeSessionManager.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';

type ReadBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleComputerUseBrowserRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadBody,
  sendJson: SendJson,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/computer-use/browser/session') {
    if (!getRuntimeConfig().capabilities.chromeCdpEnabled) {
      sendJson(res, 200, {
        ...unavailableInCloudPayload(
          'chrome_cdp',
          'Lokalna przeglądarka Chrome (CDP) jest niedostępna w trybie chmurowym.',
        ),
        session: null,
      });
      return true;
    }
    const refresh = searchParams.get('probe') !== '0';
    if (refresh) {
      await chromeSessionManager.probe();
    }
    sendJson(res, 200, { ok: true, session: chromeSessionManager.getStatus() });
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/browser/session/start') {
    if (!getRuntimeConfig().capabilities.chromeCdpEnabled) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'chrome_cdp',
          'Lokalna przeglądarka Chrome (CDP) jest niedostępna w trybie chmurowym.',
        ),
      );
      return true;
    }
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', session: chromeSessionManager.getStatus() });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const port = typeof body.port === 'number' && Number.isInteger(body.port) ? body.port : undefined;
      const profileDir = typeof body.profileDir === 'string' && body.profileDir.trim() ? body.profileDir.trim() : undefined;
      const session = await chromeSessionManager.ensureConnected({ port, profileDir, startIfMissing: true });
      sendJson(res, 200, { ok: true, session });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        session: chromeSessionManager.getStatus(),
      });
    }
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/browser/session/reconnect') {
    if (!getRuntimeConfig().capabilities.chromeCdpEnabled) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'chrome_cdp',
          'Lokalna przeglądarka Chrome (CDP) jest niedostępna w trybie chmurowym.',
        ),
      );
      return true;
    }
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, error: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.', session: chromeSessionManager.getStatus() });
      return true;
    }
    try {
      const session = await chromeSessionManager.reconnect();
      sendJson(res, 200, { ok: true, session });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        session: chromeSessionManager.getStatus(),
      });
    }
    return true;
  }

  if (method === 'POST' && path === '/api/computer-use/browser/session/auth-resume') {
    const body = await readJsonBody(req);
    const taskId = typeof body.taskId === 'string' && body.taskId.trim() ? body.taskId.trim() : '';
    if (!taskId) {
      sendJson(res, 400, { ok: false, error: 'taskId is required.' });
      return true;
    }
    const awaiting = chromeAuthBarrier.getAwaiting(taskId);
    if (!awaiting) {
      sendJson(res, 200, { ok: true, resumed: true, awaiting: null });
      return true;
    }
    const detection = await chromeAuthBarrier.inspectTarget(chromeSessionManager, awaiting.targetId, { taskId });
    sendJson(res, 200, { ok: true, resumed: !detection.blocked, barrier: detection.blocked ? detection : null });
    return true;
  }

  return false;
}

