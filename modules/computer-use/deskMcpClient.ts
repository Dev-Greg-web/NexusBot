import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { ComputerImagePayload } from '../../shared/contracts/computerUseTypes.ts';
import type { OperationState } from './operationLifecycle.ts';
import { buildSanitizedShellEnv } from './localShellService.ts';

const require = createRequire(import.meta.url);

export function resolveDeskMcpServerPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'node_modules', 'desk-mcp', 'server.mjs'),
  ];
  try {
    const pkgPath = require.resolve('desk-mcp/package.json');
    candidates.unshift(path.join(path.dirname(pkgPath), 'server.mjs'));
  } catch {
    // Fallback to cwd resolution
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export interface DiscoveredMcpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallOutput {
  isError: boolean;
  text: string;
  images: ComputerImagePayload[];
  raw: unknown;
  operationId?: string;
  operationState?: OperationState;
}

export class DeskMcpClient {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private connected = false;
  private onCloseCb?: () => void;

  setOnClose(cb: () => void): void {
    this.onCloseCb = cb;
  }

  isConnected(): boolean {
    return this.connected && this.client !== null;
  }

  async connect(timeoutMs = 30_000): Promise<void> {
    if (this.connected && this.client) return;
    const serverPath = resolveDeskMcpServerPath();
    if (!serverPath) {
      throw new Error('desk-mcp is not installed. Run `npm install github:DigitalDog1/desk-mcp`.');
    }

    const sanitized = buildSanitizedShellEnv();
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(sanitized)) {
      if (typeof v === 'string') env[k] = v;
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      env,
      stderr: 'pipe',
    });

    const client = new Client(
      { name: 'nexus-computer-use', version: '1.0.0' },
      { capabilities: {} },
    );

    transport.onclose = () => {
      if (this.connected) {
        this.connected = false;
        this.client = null;
        this.transport = null;
        this.onCloseCb?.();
      }
    };

    transport.onerror = () => {
      // Handled via onclose / call rejection
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client.connect(transport),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`desk-mcp connection timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
      this.transport = transport;
      this.client = client;
      this.connected = true;
    } catch (err) {
      try {
        await transport.close();
      } catch {
        // Ignore cleanup failure
      }
      this.client = null;
      this.transport = null;
      this.connected = false;
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async disconnect(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.connected = false;
    this.client = null;
    this.transport = null;
    if (client) {
      try {
        await client.close();
      } catch {
        // Ignore close error
      }
    }
    if (transport) {
      try {
        await transport.close();
      } catch {
        // Ignore close error
      }
    }
  }

  async listTools(): Promise<DiscoveredMcpTool[]> {
    if (!this.client || !this.connected) {
      throw new Error('desk-mcp client is not connected.');
    }
    const res = await this.client.listTools();
    const rawTools = Array.isArray(res?.tools) ? res.tools : [];
    return rawTools.map((t) => ({
      name: t.name,
      title: typeof (t as { title?: unknown }).title === 'string' ? (t as { title?: string }).title : undefined,
      description: typeof t.description === 'string' ? t.description : '',
      inputSchema: (t.inputSchema && typeof t.inputSchema === 'object'
        ? t.inputSchema
        : { type: 'object', properties: {} }) as Record<string, unknown>,
    }));
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 30_000,
    signal?: AbortSignal,
    onUnderlyingStarted?: () => void,
    onUnderlyingSettled?: () => void,
  ): Promise<McpToolCallOutput> {
    if (!this.client || !this.connected) {
      throw new Error('desk-mcp client is not connected.');
    }
    if (signal?.aborted) {
      throw new Error('Operation cancelled.');
    }

    const callPromise = this.client.callTool({ name, arguments: args });
    try { onUnderlyingStarted?.(); } catch { /* Lifecycle telemetry cannot block MCP dispatch. */ }
    if (onUnderlyingSettled) void callPromise.then(onUnderlyingSettled, onUnderlyingSettled);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abortHandler: (() => void) | undefined;

    try {
      const result = await Promise.race([
        callPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`desk-mcp tool "${name}" timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
          if (signal) {
            abortHandler = () => reject(new Error('Operation cancelled.'));
            signal.addEventListener('abort', abortHandler, { once: true });
          }
        }),
      ]);

      const content = Array.isArray((result as { content?: unknown }).content)
        ? ((result as { content: Array<Record<string, unknown>> }).content)
        : [];
      const textParts: string[] = [];
      const images: ComputerImagePayload[] = [];

      for (const item of content) {
        if (item.type === 'text' && typeof item.text === 'string') {
          textParts.push(item.text);
        } else if (
          item.type === 'image' &&
          typeof item.data === 'string' &&
          typeof item.mimeType === 'string'
        ) {
          images.push({ mimeType: item.mimeType, data: item.data });
        } else if (item.type === 'resource') {
          textParts.push(JSON.stringify(item.resource ?? item));
        }
      }

      return {
        isError: Boolean((result as { isError?: unknown }).isError),
        text: textParts.join('\n').trim(),
        images,
        raw: result,
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
    }
  }
}
