import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  addCustomMcpServer,
  disconnectOAuthProvider,
  handleMcpOAuthCallback,
  listOAuthConnections,
  removeCustomMcpServer,
  saveOAuthClientConfig,
  startMcpOAuthFlow,
} from '../../../modules/mcp/mcpOAuthManager.ts';
import {
  disconnectGitHubDevice,
  getGitHubDeviceStatus,
  pollGitHubDeviceFlow,
  saveGitHubClientId,
  startGitHubDeviceFlow,
} from '../../../modules/mcp/githubDeviceAuth.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

function readJsonSafe(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}') as unknown;
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendHtml(res: ServerResponse, status: number, title: string, detail: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="pl"><body style="background:#0B1120;color:#e5e7eb;font-family:system-ui;padding:32px;text-align:center"><h2>${title}</h2><p>${detail}</p><p style="opacity:.7">Możesz zamknąć tę kartę i wrócić do NEXUS.</p></body></html>`);
}

export async function handleIntegrationsRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  sendJson: SendJson,
  readJsonBody: ReadJsonBody = readJsonSafe,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/integrations/oauth/status') {
    sendJson(res, 200, {
      github: getGitHubDeviceStatus(),
      providers: listOAuthConnections(),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/oauth/config') {
    const body = await readJsonBody(req);
    const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
    const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
    const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : undefined;
    if (!providerId || !clientId) {
      sendJson(res, 400, { error: 'Wymagane providerId oraz clientId.' });
      return true;
    }
    if (providerId === 'github') saveGitHubClientId(clientId);
    else saveOAuthClientConfig(providerId, clientId, clientSecret);
    sendJson(res, 200, { ok: true, github: getGitHubDeviceStatus(), providers: listOAuthConnections() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/oauth/start') {
    const body = await readJsonBody(req);
    const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
    const host = req.headers.host || '127.0.0.1:8787';
    const proto = String(req.headers['x-forwarded-proto'] || 'http');
    const redirectUri = `${proto}://${host}/api/integrations/oauth/callback`;
    const result = startMcpOAuthFlow({
      providerId,
      redirectUri,
      clientIdOverride: typeof body.clientId === 'string' ? body.clientId : undefined,
    });
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  if (method === 'GET' && pathname === '/api/integrations/oauth/callback') {
    const url = new URL(req.url || '/', 'http://127.0.0.1:8787');
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    const errParam = url.searchParams.get('error');
    if (errParam) {
      sendHtml(res, 400, 'Autoryzacja anulowana', errParam);
      return true;
    }
    const result = await handleMcpOAuthCallback(state, code);
    if (result.ok) sendHtml(res, 200, 'Połączono pomyślnie!', `Integracja ${result.providerId} została zapisana w szyfrowanym sejfie.`);
    else sendHtml(res, 400, 'Błąd autoryzacji OAuth', result.error || 'Nie udało się wymienić kodu.');
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/oauth/disconnect') {
    const body = await readJsonBody(req);
    const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
    if (!providerId) { sendJson(res, 400, { error: 'Brak providerId.' }); return true; }
    disconnectOAuthProvider(providerId);
    sendJson(res, 200, { ok: true, providers: listOAuthConnections() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/mcp/custom') {
    const body = await readJsonBody(req);
    const mcpServerUrl = typeof body.mcpServerUrl === 'string' ? body.mcpServerUrl : '';
    const name = typeof body.name === 'string' ? body.name : '';
    try {
      const server = addCustomMcpServer({
        name,
        mcpServerUrl,
        authorizationEndpoint: typeof body.authorizationEndpoint === 'string' ? body.authorizationEndpoint : undefined,
        tokenEndpoint: typeof body.tokenEndpoint === 'string' ? body.tokenEndpoint : undefined,
      });
      sendJson(res, 201, { ok: true, server, providers: listOAuthConnections() });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Nieprawidłowy URL serwera MCP.' });
    }
    return true;
  }

  const customDel = /^\/api\/integrations\/mcp\/custom\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && customDel) {
    removeCustomMcpServer(decodeURIComponent(customDel[1]));
    sendJson(res, 200, { ok: true, providers: listOAuthConnections() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/github/device/start') {
    const body = await readJsonBody(req);
    const result = await startGitHubDeviceFlow(typeof body.clientId === 'string' ? body.clientId : undefined);
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/integrations/github/device/poll') {
    const body = await readJsonBody(req);
    const deviceFlowId = typeof body.deviceFlowId === 'string' ? body.deviceFlowId : '';
    sendJson(res, 200, await pollGitHubDeviceFlow(deviceFlowId));
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/integrations/github/device') {
    disconnectGitHubDevice();
    sendJson(res, 200, { ok: true, github: getGitHubDeviceStatus() });
    return true;
  }

  return false;
}
