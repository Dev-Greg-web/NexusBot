import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { EMERGENCY_STOP_MESSAGE_PL, killSwitch } from '../../../shared/security/killSwitch.ts';
import {
  deleteCustomInstantCommand,
  executeCustomInstantCommand,
  loadCustomInstantCommands,
  upsertCustomInstantCommand,
  type InstantCommandStep,
} from '../../../modules/desktop/customInstantCommands.ts';
import { setAppAliases, setAppDisabled } from '../../../modules/desktop/appCatalogConsent.ts';
import {
  clearCatalogMemoryAndConsent,
  getCatalogStats,
  launchAppFast,
  listIndexedApps,
  refreshStartupAppIndex,
} from '../../../modules/desktop/startupAppIndex.ts';
import { listVisibleWindowsFast } from '../../../modules/desktop/windowsDirectControl.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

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
        if (typeof s.appQueryOrPath === 'string' && s.appQueryOrPath.trim()) valid.push({ type: 'open_app', appQueryOrPath: s.appQueryOrPath.trim() });
        break;
      case 'close_app':
        if (typeof s.appQuery === 'string' && s.appQuery.trim()) valid.push({ type: 'close_app', appQuery: s.appQuery.trim() });
        break;
      case 'focus_window':
        if (typeof s.windowQuery === 'string' && s.windowQuery.trim()) valid.push({ type: 'focus_window', windowQuery: s.windowQuery.trim() });
        break;
      case 'open_url':
        if (typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim())) valid.push({ type: 'open_url', url: s.url.trim() });
        break;
      case 'open_folder':
        if (typeof s.path === 'string' && s.path.trim()) valid.push({ type: 'open_folder', path: s.path.trim() });
        break;
      case 'run_workflow':
        if (typeof s.workflowId === 'string' && s.workflowId.trim()) valid.push({ type: 'run_workflow', workflowId: s.workflowId.trim() });
        break;
      default:
        break;
    }
  }
  return valid;
}

function serializeApps() {
  return listIndexedApps().map((a) => ({
    id: a.id,
    name: a.name,
    target: a.target,
    source: a.source,
    enabled: a.enabled,
    customAliases: a.customAliases,
  }));
}

export async function handleInstantCommandsRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/instant-commands')) return false;
  const isLocalWin = !getRuntimeConfig().isCloud && process.platform === 'win32';

  if (method === 'GET' && pathname === '/api/instant-commands') {
    sendJson(res, 200, { ok: true, supported: isLocalWin, commands: loadCustomInstantCommands() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/instant-commands/catalog') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('app_catalog', 'Katalog lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    sendJson(res, 200, { ok: true, stats: getCatalogStats(), apps: serializeApps() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands/catalog/scan') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('app_catalog', 'Skan lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    const body = await readJsonBody(req);
    try {
      await refreshStartupAppIndex({ grantConsent: body.grantConsent === true });
      sendJson(res, 200, { ok: true, stats: getCatalogStats(), apps: serializeApps() });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'CONSENT_REQUIRED') {
        sendJson(res, 403, { ok: false, errorCode: 'CONSENT_REQUIRED', error: 'Wymagana zgoda użytkownika na skanowanie aplikacji.' });
        return true;
      }
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands/catalog/revoke') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('app_catalog', 'Niedostępne w trybie chmurowym.'));
      return true;
    }
    clearCatalogMemoryAndConsent();
    sendJson(res, 200, { ok: true, stats: getCatalogStats(), apps: serializeApps() });
    return true;
  }

  if (method === 'PATCH' && pathname === '/api/instant-commands/catalog/app') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('app_catalog', 'Niedostępne w trybie chmurowym.'));
      return true;
    }
    const body = await readJsonBody(req);
    const appId = typeof body.id === 'string' ? body.id.trim() : '';
    if (!appId) {
      sendJson(res, 400, { ok: false, error: 'Brak identyfikatora aplikacji.' });
      return true;
    }
    if (typeof body.enabled === 'boolean') setAppDisabled(appId, !body.enabled);
    if (Array.isArray(body.aliases)) setAppAliases(appId, body.aliases.map((v) => String(v)));
    sendJson(res, 200, { ok: true, stats: getCatalogStats(), apps: serializeApps() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands/catalog/test-open') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('app_catalog', 'Niedostępne w trybie chmurowym.'));
      return true;
    }
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, errorCode: 'EMERGENCY_STOP_ACTIVE', error: EMERGENCY_STOP_MESSAGE_PL });
      return true;
    }
    const body = await readJsonBody(req);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      sendJson(res, 400, { ok: false, error: 'Brak nazwy aplikacji.' });
      return true;
    }
    sendJson(res, 200, launchAppFast(query));
    return true;
  }

  if (method === 'GET' && pathname === '/api/instant-commands/apps') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('startup_app_index', 'Indeks lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    sendJson(res, 200, { ok: true, apps: serializeApps() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands/apps/refresh') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('startup_app_index', 'Indeks lokalnych aplikacji Windows jest niedostępny w trybie chmurowym.'));
      return true;
    }
    try {
      await refreshStartupAppIndex();
      sendJson(res, 200, { ok: true, apps: serializeApps() });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === 'CONSENT_REQUIRED' ? 403 : 500, { ok: false, errorCode: code ?? 'ACTION_FAILED', error: code === 'CONSENT_REQUIRED' ? 'Wymagana zgoda użytkownika.' : String(err) });
    }
    return true;
  }

  if (method === 'GET' && pathname === '/api/instant-commands/windows') {
    if (!isLocalWin) {
      sendJson(res, 503, unavailableInCloudPayload('win32_windows', 'Listowanie okien Windows jest niedostępne w trybie chmurowym.'));
      return true;
    }
    const { windows, durationMs } = listVisibleWindowsFast();
    sendJson(res, 200, { ok: true, durationMs, windows: windows.map((w) => ({ title: w.title })) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/instant-commands') {
    const body = await readJsonBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const triggers = Array.isArray(body.triggers) ? body.triggers.map((t) => String(t).trim()).filter(Boolean) : [];
    const steps = parseSteps(body.steps);
    if (!name || triggers.length === 0 || steps.length === 0) {
      sendJson(res, 400, { ok: false, error: 'Podaj nazwę, co najmniej jedną frazę-wyzwalacz i jeden krok.' });
      return true;
    }
    sendJson(res, 200, { ok: true, command: upsertCustomInstantCommand({ id: typeof body.id === 'string' ? body.id : undefined, name, enabled: body.enabled !== false, triggers, spokenReply: typeof body.spokenReply === 'string' ? body.spokenReply : 'Gotowe.', steps }) });
    return true;
  }

  const runMatch = /^\/api\/instant-commands\/([^/]+)\/run$/.exec(pathname);
  if (method === 'POST' && runMatch) {
    if (getRuntimeConfig().isCloud) {
      sendJson(res, 503, unavailableInCloudPayload('instant_commands', 'Uruchamianie lokalnych komend Windows jest niedostępne w trybie chmurowym.'));
      return true;
    }
    if (killSwitch.isStopped()) {
      sendJson(res, 423, { ok: false, errorCode: 'EMERGENCY_STOP_ACTIVE', error: EMERGENCY_STOP_MESSAGE_PL });
      return true;
    }
    const cmd = loadCustomInstantCommands().find((c) => c.id === decodeURIComponent(runMatch[1]));
    if (!cmd) {
      sendJson(res, 404, { ok: false, error: 'Nie znaleziono komendy.' });
      return true;
    }
    sendJson(res, 200, await executeCustomInstantCommand(cmd));
    return true;
  }

  const delMatch = /^\/api\/instant-commands\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delMatch) {
    if (!deleteCustomInstantCommand(decodeURIComponent(delMatch[1]))) {
      sendJson(res, 404, { ok: false, error: 'Nie znaleziono komendy.' });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'Unknown instant-commands endpoint.' });
  return true;
}
