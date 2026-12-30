import { resolveNotebookLmMcpConfig } from '../mcp/mcpConfig.ts';
import { McpStdioSession } from '../mcp/mcpStdioSession.ts';
import { assertToolAllowedInScope, filterToolsByScope, type McpToolDescriptor } from '../mcp/mcpToolScope.ts';
import { getNotebookLmAllowlist, type NotebookLmScopeId } from './notebooklmMcpScopes.ts';

export class NotebookLmMcpClient {
  private session: McpStdioSession | null = null;

  private getSession(): McpStdioSession {
    if (!this.session) {
      this.session = new McpStdioSession(resolveNotebookLmMcpConfig());
    }
    return this.session;
  }

  getConfigStatus() {
    const cfg = resolveNotebookLmMcpConfig();
    return {
      configured: cfg.enabled,
      command: cfg.command,
      source: cfg.source,
      connected: this.session?.isConnected ?? false,
    };
  }

  async listScopedTools(scope: NotebookLmScopeId, signal?: AbortSignal): Promise<McpToolDescriptor[]> {
    const all = await this.getSession().listTools(signal);
    return filterToolsByScope(all, getNotebookLmAllowlist(scope));
  }

  async callScopedTool(
    scope: NotebookLmScopeId,
    toolName: string,
    args: Record<string, unknown>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ) {
    assertToolAllowedInScope(toolName, getNotebookLmAllowlist(scope), scope);
    return this.getSession().callTool(toolName, args, opts);
  }

  async close(): Promise<void> {
    await this.session?.close();
    this.session = null;
  }
}

export const notebookLmMcpClient = new NotebookLmMcpClient();
