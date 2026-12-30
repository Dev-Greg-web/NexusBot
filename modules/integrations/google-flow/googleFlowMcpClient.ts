import { resolveGoogleFlowMcpConfig } from '../mcp/mcpConfig.ts';
import { McpStdioSession } from '../mcp/mcpStdioSession.ts';

export class GoogleFlowMcpClient {
  private session: McpStdioSession | null = null;

  private getSession(): McpStdioSession {
    if (!this.session) {
      this.session = new McpStdioSession(resolveGoogleFlowMcpConfig());
    }
    return this.session;
  }

  getConfigStatus() {
    const cfg = resolveGoogleFlowMcpConfig();
    return {
      configured: cfg.enabled,
      command: cfg.command,
      args: cfg.args,
      source: cfg.source,
      connected: this.session?.isConnected ?? false,
    };
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ) {
    return this.getSession().callTool(toolName, args, opts);
  }

  async close(): Promise<void> {
    await this.session?.close();
    this.session = null;
  }
}

export const googleFlowMcpClient = new GoogleFlowMcpClient();
