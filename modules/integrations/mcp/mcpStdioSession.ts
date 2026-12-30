import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import type { McpServerConfig } from './mcpConfig.ts';
import type { McpToolDescriptor } from './mcpToolScope.ts';

function buildSanitizedEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'PATHEXT']) {
    const val = process.env[key];
    if (typeof val === 'string') env[key] = val;
  }
  return { ...env, ...(extra ?? {}) };
}

export class McpStdioSession {
  private readonly config: McpServerConfig;
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(config: McpServerConfig) {
    this.config = config;
  }

  get serverId(): string {
    return this.config.id;
  }

  get isConnected(): boolean {
    return this.client !== null;
  }

  private async ensureConnected(): Promise<Client> {
    killSwitch.assertAuthorized();
    if (this.client) return this.client;
    if (!this.config.enabled) {
      throw new Error(`MCP server "${this.config.id}" is not configured or installed.`);
    }

    const transport = new StdioClientTransport({
      command: this.config.command,
      args: this.config.args,
      env: buildSanitizedEnv(this.config.env),
    });
    const client = new Client({ name: `nexus-${this.config.id}`, version: '1.0.0' });
    await client.connect(transport);
    this.transport = transport;
    this.client = client;
    return client;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async listTools(signal?: AbortSignal): Promise<McpToolDescriptor[]> {
    return this.runSerialized(async () => {
      if (signal?.aborted) throw new Error('Operation aborted.');
      const client = await this.ensureConnected();
      const res = await client.listTools();
      return (res.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as Record<string, unknown> | undefined,
      }));
    });
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ ok: boolean; content: unknown; error?: string }> {
    return this.runSerialized(async () => {
      killSwitch.assertAuthorized();
      if (opts?.signal?.aborted) {
        return { ok: false, content: null, error: 'Operation aborted.' };
      }
      try {
        const client = await this.ensureConnected();
        const result = await client.callTool(
          { name: toolName, arguments: args },
          undefined,
          opts?.timeoutMs ? { timeout: opts.timeoutMs } : undefined,
        );
        return { ok: !result.isError, content: result.content, error: result.isError ? String(result.content) : undefined };
      } catch (err) {
        await this.close();
        return { ok: false, content: null, error: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  async close(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    try { await client?.close(); } catch { /* ignore */ }
    try { await transport?.close(); } catch { /* ignore */ }
  }
}
