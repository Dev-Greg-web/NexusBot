import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  deleteCustomOpenAiEndpoint,
  discoverCustomModels,
  listCustomOpenAiEndpoints,
  scanLocalAiServers,
  upsertCustomOpenAiEndpoint,
} from '../../../modules/ai/customOpenAiEndpoints.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleCustomProviderRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method === 'GET' && pathname === '/api/providers/custom') {
    sendJson(res, 200, { endpoints: listCustomOpenAiEndpoints() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/providers/custom') {
    const body = await readJsonBody(req);
    try {
      const endpoint = upsertCustomOpenAiEndpoint({
        id: typeof body.id === 'string' ? body.id : undefined,
        name: typeof body.name === 'string' ? body.name : '',
        baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
        apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
        defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
        models: Array.isArray(body.models) ? body.models.map(String) : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      sendJson(res, 201, { ok: true, endpoint, endpoints: listCustomOpenAiEndpoints() });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Błąd zapisu endpointu.' });
    }
    return true;
  }

  const delMatch = /^\/api\/providers\/custom\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delMatch) {
    const ok = deleteCustomOpenAiEndpoint(decodeURIComponent(delMatch[1]));
    sendJson(res, ok ? 200 : 404, { ok, endpoints: listCustomOpenAiEndpoints() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/providers/custom/discover') {
    const body = await readJsonBody(req);
    const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl : '';
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey : undefined;
    const result = await discoverCustomModels(baseUrl, apiKey);
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  if (method === 'GET' && pathname === '/api/providers/local/scan') {
    const result = await scanLocalAiServers();
    sendJson(res, result.ok ? 200 : 503, result);
    return true;
  }

  return false;
}
