import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildSanitizedProcessEnv } from '../../shared/security/processEnv.ts';
import { getConnectorSecret } from '../../shared/security/secrets.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import type { ConnectorRecord, DiscoveredConnectorTool } from './connectorTypes.ts';

export class McpConnectorClient {
  private readonly connector: ConnectorRecord;
  private client: Client | null = null;

  constructor(connector: ConnectorRecord) {
    this.connector = connector;
  }

  async connect(): Promise<DiscoveredConnectorTool[]> {
    if (this.client) await this.disconnect();
    const { config, kind, id, secretKeys } = this.connector;
    const client = new Client({ name: `nexus-${id}`, version: '1.0.0' });

    if (kind === 'mcp_stdio') {
      if (!config.command) throw new Error('MCP stdio connector requires config.command.');
      const rawEnv = buildSanitizedProcessEnv();
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawEnv)) {
        if (typeof v === 'string') env[k] = v;
      }
      for (const key of secretKeys) {
        const val = getConnectorSecret(id, key);
        if (val !== null) env[key] = val;
      }
      const transport = new StdioClientTransport({
        command: config.command,
        args: config.args ?? [],
        env,
      });
      await client.connect(transport);
    } else if (kind === 'mcp_http') {
      if (!config.url) throw new Error('MCP HTTP connector requires config.url.');
      if (!config.allowLocalhost) await assertPublicHttpUrl(config.url);
      const headers: Record<string, string> = {};
      const token = getConnectorSecret(id, 'AUTH_TOKEN') ?? getConnectorSecret(id, 'API_KEY');
      if (token) headers.Authorization = `Bearer ${token}`;
      if (Array.isArray(config.headerNames)) {
        for (const headerName of config.headerNames) {
          const val = getConnectorSecret(id, headerName) ?? getConnectorSecret(id, headerName.toUpperCase().replace(/-/g, '_'));
          if (val) headers[headerName] = val;
        }
      }
      const transport = new StreamableHTTPClientTransport(new URL(config.url), {
        requestInit: { headers },
      });
      try {
        await client.connect(transport);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (config.url.includes('notebook.googleapis.com/mcp') && /401|403|unauth|forbidden/i.test(msg)) {
          throw new Error(
            'Token OAuth dla Google Official NotebookLM MCP wygasł lub brak uprawnień (HTTP 401/403). Odśwież token poleceniem: gcloud auth application-default print-access-token',
          );
        }
        throw err;
      }
    } else {
      throw new Error(`Unsupported MCP transport kind: ${kind}`);
    }

    this.client = client;
    return this.listTools();
  }

  async listTools(): Promise<DiscoveredConnectorTool[]> {
    if (!this.client) return [];
    const res = await this.client.listTools();
    return (res.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: (t.inputSchema as Record<string, unknown>) ?? undefined,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.client) throw new Error(`Connector "${this.connector.name}" is not connected.`);
    try {
      return await this.client.callTool({ name, arguments: args });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (this.connector.id === 'gemini-notebook-mcp' && /cookie|auth|login|401|403|expired|session/i.test(msg)) {
        throw new Error(`Wymagane odświeżenie sesji: nlm login (${msg})`);
      }
      if (
        this.connector.config.url?.includes('notebook.googleapis.com/mcp') &&
        /401|403|unauth|forbidden/i.test(msg)
      ) {
        throw new Error(
          `Token OAuth dla Google Official NotebookLM MCP wygasł (HTTP 401/403). Odśwież: gcloud auth application-default print-access-token`,
        );
      }
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    if (!this.client) return;
    const active = this.client;
    this.client = null;
    try {
      await active.close();
    } catch {
      // ignore close errors
    }
  }
}
