import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import {
  deleteCustomInstantCommand,
  executeCustomInstantCommand,
  loadCustomInstantCommands,
  upsertCustomInstantCommand,
  type InstantCommandStep,
} from '../../../modules/desktop/customInstantCommands.ts';
import { listIndexedApps, refreshStartupAppIndex } from '../../../modules/desktop/startupAppIndex.ts';
import { listVisibleWindowsFast } from '../../../modules/desktop/windowsDirectControl.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function parseSteps(raw: unknown): InstantCommandStep[] {
  if (!Array.isArray(raw)) return [];
  const valid: InstantCommandStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    switch (s.type) {
      case 'create_folders':
        if (typeof s.baseDir === 'string' && Array.isArray(s.subfolders)) {
          valid.push({
            type: 'create_folders',
            baseDir: s.baseDir.trim(),
            folderNameTemplate: typeof s.folderNameTemplate === 'string' ? s.folderNameTemplate.trim() : undefined,
            subfolders: s.subfolders.map((v) => String(v).trim()).filter(Boolean),
          });
        }
        break;
      case 'open_app':
        if (typeof s.appQueryOrPath === 'string' && s.appQueryOrPath.trim()) {
          valid.push({ type: 'open_app', appQueryOrPath: s.appQueryOrPath.trim() });
        }
        break;
      case 'close_app':
        if (typeof s.appQuery === 'string' && s.appQuery.trim()) {
          valid.push({ type: 'close_app', appQuery: s.appQuery.trim() });
        }
        break;
      case 'focus_window':
        if (typeof s.windowQuery === 'string' && s.windowQuery.trim()) {
          valid.push({ type: 'focus_window', windowQuery: s.windowQuery.trim() });
        }
        break;
      case 'open_url':
        if (typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim())) {
          valid.push({ type: 'open_url', url: s.url.trim() });
        }
        break;
      case 'open_folder':
        if (typeof s.path === 'string' && s.path.trim()) {
          valid.push({ type: 'open_folder', path: s.path.trim() });
        }
        break;
      case 'run_workflow':
        if (typeof s.workflowId === 'string' && s.workflowId.trim()) {
          valid.push({ type: 'run_workflow', workflowId: s.workflowId.trim() });
        }
        break;
      default:
        break;
    }
  }
  return valid;
}

export async function handleInstantCommandsRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/instant-commands')) return false;

  if (method === 'GET' && pathname === '/api/instant-commands') {
    const isCloud = getRuntimeConfig().isCloud;
    sendJson(res, 200, {
      ok: true,
      supported: !isCloud && process.platform === 'win32',
      commands: loadCustomInstantCommands(),
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/instant-commands/apps') {
    if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
      sendJson(res, 503, unavailableInCloudPayload('startup_app_index', 'Indeks lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    const apps = listIndexedApps();
    sendJson(res, 200, { ok: true, apps: apps.map((a) => ({ name: a.name, target: a.target, source: a.source })) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands/apps/refresh') {
    if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
      sendJson(res, 503, unavailableInCloudPayload('startup_app_index', 'Indeks lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    const apps = await refreshStartupAppIndex();
    sendJson(res, 200, { ok: true, apps: apps.map((a) => ({ name: a.name, target: a.target, source: a.source })) });
    return true;
  }

  if (method === 'GET' && pathname === '/api/instant-commands/windows') {
    if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
      sendJson(res, 503, unavailableInCloudPayload('win32_windows', 'Listowanie okien Windows jest niedostępne w trybie chmurowym.'));
      return true;
    }
    const { windows, durationMs } = listVisibleWindowsFast();
    sendJson(res, 200, { ok: true, durationMs, windows: windows.map((w) => ({ title: w.title })) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands') {
    const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const triggers = Array.isArray(body.triggers)
      ? body.triggers.map((t) => String(t).trim()).filter(Boolean)
      : [];
    const steps = parseSteps(body.steps);
    if (!name || triggers.length === 0 || steps.length === 0) {
      sendJson(res, 400, { ok: false, error: 'Podaj nazwę, co najmniej jedną frazę-wyzwalacz i jeden krok.' });
      return true;
    }
    const record = upsertCustomInstantCommand({
      id: typeof body.id === 'string' ? body.id : undefined,
      name,
      enabled: body.enabled !== false,
      triggers,
      spokenReply: typeof body.spokenReply === 'string' ? body.spokenReply : 'Gotowe.',
      steps,
    });
    sendJson(res, 200, { ok: true, command: record });
    return true;
  }

  const runMatch = /^\/api\/instant-commands\/([^/]+)\/run$/.exec(pathname);
  if (method === 'POST' && runMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(res, 503, unavailableInCloudPayload('instant_commands', 'Uruchamianie lokalnych komend Windows jest niedostępne w trybie chmurowym.'));
      return true;
    }
    const id = decodeURIComponent(runMatch[1]);
    const cmd = loadCustomInstantCommands().find((c) => c.id === id);
    if (!cmd) {
      sendJson(res, 404, { ok: false, error: 'Nie znaleziono komendy.' });
      return true;
    }
    const result = await executeCustomInstantCommand(cmd);
    sendJson(res, 200, result);
    return true;
  }

  const delMatch = /^\/api\/instant-commands\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delMatch) {
    const id = decodeURIComponent(delMatch[1]);
    const removed = deleteCustomInstantCommand(id);
    if (!removed) {
      sendJson(res, 404, { ok: false, error: 'Nie znaleziono komendy.' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'Unknown instant-commands endpoint.' });
  return true;
}
