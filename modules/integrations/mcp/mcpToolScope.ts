export interface McpToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

/**
 * Fail-closed allowlist filter for scoped MCP tools.
 */
export function filterToolsByScope(
  tools: McpToolDescriptor[],
  allowlist: readonly string[],
): McpToolDescriptor[] {
  const allowed = new Set(allowlist);
  return tools.filter((tool) => allowed.has(tool.name));
}

export function isToolAllowedInScope(
  toolName: string,
  allowlist: readonly string[],
): boolean {
  return allowlist.includes(toolName);
}

export function assertToolAllowedInScope(
  toolName: string,
  allowlist: readonly string[],
  scopeName: string,
): void {
  if (!isToolAllowedInScope(toolName, allowlist)) {
    throw new Error(`Tool "${toolName}" is not permitted in scope "${scopeName}".`);
  }
}
