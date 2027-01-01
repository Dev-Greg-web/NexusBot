import type { IncomingMessage, ServerResponse } from 'node:http';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import {
  deleteConnectorSecrets,
  listConnectorSecretNames,
  setConnectorSecret,
  withVaultLock,
} from '../../shared/security/secrets.ts';
import { wrapUntrustedScreenContent } from '../computer-use/screenContentGuard.ts';
import { assertPublicHttpUrl, fetchPublicPageResponse } from '../browser/ssrfGuard.ts';
import { routeChatStream } from '../router/router.ts';
import { ConnectorRepository } from './connectorRepo.ts';
import { connectorManager } from './connectorManager.ts';
import type { ConnectorConfig, ConnectorKind } from './connectorTypes.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

async function isLocalUrlBlocked(urlStr: string, allowLocalhost?: boolean): Promise<boolean> {
  if (allowLocalhost) return false;
  try {
    await assertPublicHttpUrl(urlStr);
    return false;
  } catch {
    return true;
  }
}

export async function handleConnectorRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/connectors')) return false;
  const isCloud = getRuntimeConfig().isCloud || isCloudPostgresActive();
  if (isCloud) {
    sendJson(res, 503, unavailableInCloudPayload('connectors', 'Local connectors and mcp_stdio processes (npx/uvx/python) are unavailable in cloud mode.'));
    return true;
  }
  const repo = new ConnectorRepository(getDatabase());

  if (method === 'GET' && pathname === '/api/connectors') {
    const connectors = repo.list().map((c) => {
      const vaultKeys = listConnectorSecretNames(c.id);
      const requiredSecretKeys = Array.from(new Set([...(c.secretKeys ?? []), ...(c.config.envKeys ?? [])]));
      return {
        ...c,
        secretKeys: vaultKeys,
        requiredSecretKeys,
      };
    });
    sendJson(res, 200, { connectors });
    return true;
  }

  if (method === 'POST' && pathname === '/api/connectors/ai-prepare') {
    const b = await readJsonBody(req);
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt) { sendJson(res, 400, { error: 'prompt is required.' }); return true; }

    const urlMatch = prompt.match(/https:\/\/[^\s"'<>]+/i);
    if (urlMatch) {
      try {
        const fetched = await fetchPublicPageResponse(urlMatch[0], { timeoutMs: 8000, module: 'connector-installer' });
        const pageSnippet = wrapUntrustedScreenContent('connector_ai_prepare', (await fetched.response.text()).slice(0, 6000));
        let raw = '';
        await routeChatStream(
          {
            botId: 'connector-installer',
            botName: 'Connector Installer',
            mode: 'auto_fallback',
            primary: null,
            fallbacks: [],
            freePoolIds: [],
            useOpenRouterFreeAuto: true,
            params: { temperature: 0.2, maxTokens: 1024 },
            messages: [
              {
                role: 'system',
                content: 'Return ONLY a valid JSON object (no markdown fences) with shape: { "name": string, "description": string, "kind": "mcp_stdio" | "mcp_http" | "rest_api", "config": object, "requiredSecrets": string[] }. Extract the real MCP command/args or HTTP URL and env var names from the page.',
              },
              {
                role: 'user',
                content: `User request: ${prompt}\nSource URL: ${urlMatch[0]}\nPage excerpt:\n${pageSnippet}`,
              },
            ],
          },
          (ev) => {
            if (ev.type === 'delta') raw = ev.replace ? ev.text : raw + ev.text;
          },
        );
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as {
            name?: string;
            description?: string;
            kind?: ConnectorKind;
            config?: Record<string, unknown>;
            requiredSecrets?: string[];
          };
          if (parsed.name && parsed.kind) {
            sendJson(res, 200, {
              draft: {
                name: String(parsed.name),
                description: typeof parsed.description === 'string' ? parsed.description : '',
                kind: parsed.kind,
                config: parsed.config && typeof parsed.config === 'object' ? parsed.config : {},
                requiredSecrets: Array.isArray(parsed.requiredSecrets) ? parsed.requiredSecrets.map(String) : [],
              },
            });
            return true;
          }
        }
      } catch {
        // Fall back to preset heuristic below
      }
    }

    const lower = prompt.toLowerCase();
    const draft = lower.includes('github')
      ? { name: 'GitHub MCP', kind: 'mcp_stdio', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] }, requiredSecrets: ['GITHUB_PERSONAL_ACCESS_TOKEN'] }
      : lower.includes('notion')
        ? { name: 'Notion MCP', kind: 'mcp_stdio', config: { command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'] }, requiredSecrets: ['NOTION_API_KEY'] }
        : lower.includes('slack')
          ? { name: 'Slack MCP', kind: 'mcp_stdio', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-slack'] }, requiredSecrets: ['SLACK_BOT_TOKEN'] }
          : lower.includes('notebook')
            ? { name: 'NotebookLM MCP', kind: 'mcp_stdio', config: { command: 'npx', args: ['-y', 'notebooklm-mcp-server', 'start'] }, requiredSecrets: [] }
            : { name: 'Custom MCP', kind: 'mcp_http', config: { url: urlMatch?.[0] ?? '' }, requiredSecrets: ['API_KEY'] };
    sendJson(res, 200, { draft });
    return true;
  }

  if (method === 'POST' && pathname === '/api/connectors/import-json') {
    const b = await readJsonBody(req);
    const rawServers = (b.mcpServers ?? b) as Record<string, unknown>;
    const serversObj = rawServers && typeof rawServers === 'object' ? rawServers : {};
    const imported = [];

    for (const [name, entry] of Object.entries(serversObj)) {
      if (!entry || typeof entry !== 'object') continue;
      const cfg = entry as { command?: string; args?: unknown[]; env?: Record<string, string> };
      if (!cfg.command) continue;
      const envEntries = Object.entries(cfg.env ?? {}).filter(([, v]) => typeof v === 'string' && v.trim());
      const conn = repo.create({
        name,
        kind: 'mcp_stdio',
        config: {
          command: String(cfg.command),
          args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
          envKeys: envEntries.map(([k]) => k),
        },
        secretKeys: envEntries.map(([k]) => k),
      });
      await withVaultLock(() => {
        for (const [k, v] of envEntries) {
          setConnectorSecret(conn.id, k, v);
        }
      });
      imported.push({ ...conn, secretKeys: listConnectorSecretNames(conn.id) });
    }
    sendJson(res, 201, { connectors: imported });
    return true;
  }

  if (method === 'POST' && pathname === '/api/connectors') {
    const b = await readJsonBody(req);
    const name = String(b.name ?? '').trim();
    const kind = (b.kind as ConnectorKind) ?? 'mcp_http';
    const config = (b.config && typeof b.config === 'object' ? b.config : {}) as ConnectorConfig;
    if (!name) { sendJson(res, 400, { error: 'Connector name is required.' }); return true; }
    if ((kind === 'mcp_http' || kind === 'rest_api') && (config.url || config.baseUrl)) {
      const targetUrl = String(config.url ?? config.baseUrl);
      if (await isLocalUrlBlocked(targetUrl, config.allowLocalhost)) {
        sendJson(res, 400, { error: 'Blocked non-public URL. Enable allowLocalhost explicitly if needed.' });
        return true;
      }
    }
    const secrets = (b.secrets && typeof b.secrets === 'object' ? b.secrets : {}) as Record<string, string>;
    const secretKeys = Object.keys(secrets).filter((k) => typeof secrets[k] === 'string' && secrets[k].trim());
    const created = repo.create({
      name,
      description: typeof b.description === 'string' ? b.description : undefined,
      kind,
      enabled: b.enabled !== false,
      config,
      secretKeys,
      requireApproval: b.requireApproval !== false,
      allowedAgents: Array.isArray(b.allowedAgents) ? b.allowedAgents.map(String) : undefined,
    });
    if (secretKeys.length > 0) {
      await withVaultLock(() => {
        for (const k of secretKeys) setConnectorSecret(created.id, k, secrets[k]);
      });
    }
    sendJson(res, 201, { connector: { ...created, secretKeys: listConnectorSecretNames(created.id) } });
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/connectors\/([^/]+)$/);
  if (itemMatch) {
    if (method === 'PUT') {
      const b = await readJsonBody(req);
      const secrets = (b.secrets && typeof b.secrets === 'object' ? b.secrets : null) as Record<string, string> | null;
      if (secrets) {
        const entries = Object.entries(secrets).filter(([, v]) => typeof v === 'string' && v.trim());
        if (entries.length > 0) {
          await withVaultLock(() => {
            for (const [k, v] of entries) setConnectorSecret(itemMatch[1], k, v.trim());
          });
        }
      }
      const existing = repo.getById(itemMatch[1]);
      if (!existing) { sendJson(res, 404, { error: 'Connector not found.' }); return true; }
      const mergedSecretKeys = secrets
        ? Array.from(new Set([...existing.secretKeys, ...Object.keys(secrets)]))
        : undefined;
      const updated = repo.update(itemMatch[1], {
        name: typeof b.name === 'string' ? b.name : undefined,
        description: typeof b.description === 'string' ? b.description : undefined,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
        requireApproval: typeof b.requireApproval === 'boolean' ? b.requireApproval : undefined,
        allowedAgents: Array.isArray(b.allowedAgents) ? b.allowedAgents.map(String) : undefined,
        secretKeys: mergedSecretKeys,
      });
      if (!updated) { sendJson(res, 404, { error: 'Connector not found.' }); return true; }
      const vaultKeys = listConnectorSecretNames(updated.id);
      const requiredSecretKeys = Array.from(new Set([...(updated.secretKeys ?? []), ...(updated.config.envKeys ?? [])]));
      sendJson(res, 200, { connector: { ...updated, secretKeys: vaultKeys, requiredSecretKeys } });
      return true;
    }
    if (method === 'DELETE') {
      await connectorManager.disconnect(itemMatch[1]);
      const ok = repo.delete(itemMatch[1]);
      await withVaultLock(() => { deleteConnectorSecrets(itemMatch[1]); });
      sendJson(res, 200, { ok });
      return true;
    }
  }

  const actionMatch = pathname.match(/^\/api\/connectors\/([^/]+)\/(test|reconnect)$/);
  if (method === 'POST' && actionMatch) {
    const [, id] = actionMatch;
    await connectorManager.disconnect(id);
    const result = await connectorManager.connectAndDiscover(getDatabase(), id);
    if (!result.ok) {
      sendJson(res, 502, { ok: false, error: result.error });
      return true;
    }
    sendJson(res, 200, { ok: true, tools: result.tools });
    return true;
  }

  return false;
}
