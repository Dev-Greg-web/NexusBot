import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { fetchPublicHttp } from '../browser/ssrfFetch.ts';
import { getConnectorSecret } from '../../shared/security/secrets.ts';
import type { ConnectorRecord, DiscoveredConnectorTool } from './connectorTypes.ts';

export function discoverOpenApiTools(spec: Record<string, unknown> | undefined): DiscoveredConnectorTool[] {
  if (!spec || typeof spec.paths !== 'object' || !spec.paths) return [];
  const tools: DiscoveredConnectorTool[] = [];
  const paths = spec.paths as Record<string, Record<string, unknown>>;

  for (const [routePath, methods] of Object.entries(paths)) {
    if (!methods || typeof methods !== 'object') continue;
    for (const [method, rawOp] of Object.entries(methods)) {
      const m = method.toLowerCase();
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue;
      const op = (rawOp ?? {}) as Record<string, unknown>;
      const opId = String(op.operationId ?? `${m}_${routePath.replace(/[^a-zA-Z0-9]+/g, '_')}`).replace(/^_+|_+$/g, '');
      tools.push({
        name: opId,
        description: String(op.summary ?? op.description ?? `${m.toUpperCase()} ${routePath}`),
        method: m.toUpperCase(),
        path: routePath,
      });
    }
  }
  return tools;
}

export async function runRestConnectorTool(
  connector: ConnectorRecord,
  tool: DiscoveredConnectorTool,
  args: Record<string, unknown>,
): Promise<unknown> {
  const baseUrl = String(connector.config.baseUrl ?? connector.config.url ?? '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error(`REST connector "${connector.name}" has no baseUrl.`);
  let targetPath = tool.path ?? '/';
  for (const [k, v] of Object.entries(args)) {
    targetPath = targetPath.replace(`{${k}}`, encodeURIComponent(String(v)));
  }
  const fullUrl = `${baseUrl}${targetPath.startsWith('/') ? '' : '/'}${targetPath}`;
  const allowLoopbackInLocal = !getRuntimeConfig().isCloud && Boolean(connector.config.allowLocalhost);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getConnectorSecret(connector.id, 'API_KEY') ?? getConnectorSecret(connector.id, 'AUTH_TOKEN');
  if (token) headers.Authorization = `Bearer ${token}`;

  const method = (tool.method ?? 'GET').toUpperCase();
  const res = await fetchPublicHttp(fullUrl, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(args.body ?? args),
    timeoutMs: 15_000,
    allowLoopbackInLocal,
  });
  const text = res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return { status: res.status, data: text.slice(0, 8000) };
  }
}
